// Barrido de los pagos MANUALES que nadie cerro (CIERRE 9). SOLO SERVIDOR. Lo
// llama el cron despues de la conciliacion y antes de los vencimientos: un pago
// que se perdio se aplica ANTES de que el plan se baje.
//
// Por intento ABIERTO de hace mas de una hora:
//   con tx_id    -> GET /transactions/{id}, que Wompi si documenta;
//   sin tx_id, o con esa transaccion rechazada
//                -> GET /transactions?reference= (SIN CONFIRMAR, ver wompiApi).
//   alguna APPROVED -> se relee por id y se aplica por el camino compartido
//                      (idempotente: si ya se aplico, 'duplicado');
//   alguna PENDING  -> se guarda el id y se espera;
//   todas rechazadas-> RECHAZADO;
//   ninguna         -> checkout abandonado: VENCIDO a los 7 dias, sin alerta.
// Si la busqueda por referencia no sirve, se deja de usar en esta corrida, se
// loguea UNA vez y no se cierra nada: no sabemos si esos intentos se pagaron.
//
// Aqui JAMAS hay un POST a Wompi.

import type { createAdminClient } from '@/lib/supabase-admin'
import type { WompiTransaction } from '@/lib/wompi'
import { buscarTransaccionesPorReferencia, credencialesListas, obtenerTransaccion } from '@/lib/wompiApi'
import { entornoWompiActual } from '@/lib/wompiEntorno'
import { aplicarTransaccionAprobada } from './aplicarTransaccion'
import {
  anotarTransaccion,
  cerrarIntento,
  EDAD_MINIMA_INTENTO_MS,
  PLAZO_INTENTO_MS,
  RETENCION_INTENTO_MS,
} from './intentos'
import { LIMITE_INTENTOS_MS } from './presupuestoCron'

type Admin = ReturnType<typeof createAdminClient>

const ETQ = 'cron/intentos'
const MAXIMO_INTENTOS = 200

export interface ResumenIntentos {
  omitida: boolean
  revisados: number
  aplicados: number
  rechazados: number
  vencidos: number
  pendientes: number
  /** No se pudo saber como terminaron. */
  sinRespuesta: number
  errores: number
  sinRevisar?: number
}

export interface DepsIntentos {
  obtener?: typeof obtenerTransaccion
  buscar?: typeof buscarTransaccionesPorReferencia
  aplicar?: typeof aplicarTransaccionAprobada
  ahora?: Date
  reloj?: () => number
}

interface FilaIntento {
  id: string
  referencia: string
  restaurante_id: string
  tx_id: string | null
  creado_en: string
}

/** Devuelve tambien los intentos que HOY se comprobo que no tienen un pago vivo
 *  en Wompi. El cobro automatico solo sigue si todos los abiertos del
 *  restaurante estan ahi (ver bloqueoPorIntentos). */
export async function barrerIntentos(
  admin: Admin,
  deps: DepsIntentos = {}
): Promise<{ resumen: ResumenIntentos; sinPagoVivo: Set<string> }> {
  const obtener = deps.obtener ?? obtenerTransaccion
  const buscar = deps.buscar ?? buscarTransaccionesPorReferencia
  const aplicar = deps.aplicar ?? aplicarTransaccionAprobada
  const ahora = deps.ahora ?? new Date()
  const reloj = deps.reloj ?? Date.now
  const inicio = reloj()
  const hace = (ms: number) => new Date(ahora.getTime() - ms).toISOString()

  const sinPagoVivo = new Set<string>()
  const resumen: ResumenIntentos = {
    omitida: false, revisados: 0, aplicados: 0, rechazados: 0, vencidos: 0, pendientes: 0, sinRespuesta: 0, errores: 0,
  }

  const { error: errBorrar } = await admin
    .from('intentos_pago')
    .delete()
    .neq('estado', 'ABIERTO')
    .lt('cerrado_en', hace(RETENCION_INTENTO_MS))
  if (errBorrar) {
    console.error(`[${ETQ}] borrar intentos viejos fallo:`, errBorrar.message)
    resumen.errores++
  }

  if (!credencialesListas(ETQ, ['privada']) || !entornoWompiActual().ok) {
    console.error(`[${ETQ}] sin llave privada o entorno de Wompi; barrido omitido`)
    resumen.omitida = true
    return { resumen, sinPagoVivo }
  }

  // Los que llevan mas tiempo sin mirarse primero, y cada uno se marca al mirarlo:
  // aunque haya mas de los que caben, todos pasan por turnos.
  const { data, error } = await admin
    .from('intentos_pago')
    .select('id, referencia, restaurante_id, tx_id, creado_en')
    .eq('estado', 'ABIERTO')
    .lt('creado_en', hace(EDAD_MINIMA_INTENTO_MS))
    .order('updated_at', { ascending: true })
    .limit(MAXIMO_INTENTOS)
  if (error) {
    console.error(`[${ETQ}] lectura de intentos fallo:`, error.message)
    resumen.errores++
    return { resumen, sinPagoVivo }
  }

  let busquedaSirve = true
  const filas = (data ?? []) as FilaIntento[]
  for (const fila of filas) {
    if (reloj() - inicio >= LIMITE_INTENTOS_MS) {
      resumen.sinRevisar = filas.length - resumen.revisados
      console.error(`[${ETQ}] limite de tiempo, quedan sin revisar=${resumen.sinRevisar}`)
      break
    }
    resumen.revisados++
    try {
      const { error: errTurno } = await admin
        .from('intentos_pago').update({ updated_at: new Date().toISOString() }).eq('id', fila.id)
      if (errTurno) console.error(`[${ETQ}] no se pudo marcar el turno:`, errTurno.message)
      await revisar(fila)
    } catch {
      console.error(`[${ETQ}] intento lanzo restaurante=${fila.restaurante_id}`)
      resumen.errores++
    }
  }

  console.info(
    `[${ETQ}] revisados=${resumen.revisados} aplicados=${resumen.aplicados} rechazados=${resumen.rechazados} ` +
      `vencidos=${resumen.vencidos} pendientes=${resumen.pendientes} sinRespuesta=${resumen.sinRespuesta} errores=${resumen.errores}`
  )
  return { resumen, sinPagoVivo }

  async function revisar(fila: FilaIntento) {
    let transacciones: WompiTransaction[] | null = null

    if (fila.tx_id) {
      const r = await obtener(fila.tx_id, ETQ)
      if (r.ok && r.datos?.id === fila.tx_id && r.datos.reference === fila.referencia) transacciones = [r.datos]
    }
    // Una rechazada no cierra sola: en el checkout se puede reintentar y la
    // siguiente transaccion lleva la misma referencia.
    const hayQueBuscar = !transacciones || transacciones.every((t) => esRechazo(t.status))
    let respuestaVacia = false
    let buscado = false
    if (hayQueBuscar && busquedaSirve) {
      const b = await buscar(fila.referencia, ETQ)
      if (b.tipo === 'encontradas') {
        transacciones = b.transacciones
        buscado = true
      } else if (b.tipo === 'ninguna' && !transacciones) respuestaVacia = true
      else {
        // Tambien si dice "ninguna" de una referencia que SI tiene transaccion.
        busquedaSirve = false
        const motivo = b.tipo === 'ninguna' ? 'no encontro una que existe' : `status=${b.status}`
        console.error(`[${ETQ}] la busqueda por referencia no sirve (${motivo}); no se usa mas en esta corrida`)
      }
    }

    if (!transacciones) {
      if (!respuestaVacia || fila.tx_id) {
        resumen.sinRespuesta++
        return
      }
      // Wompi contesto que no hay nada, y el checkout ya vencio (30 minutos).
      sinPagoVivo.add(fila.id)
      if (ahora.getTime() - Date.parse(fila.creado_en) > PLAZO_INTENTO_MS) {
        await cerrarIntento(admin, { referencia: fila.referencia, estado: 'VENCIDO', etiqueta: ETQ })
        resumen.vencidos++
      }
      return
    }

    const aprobada = transacciones.find((t) => t.status === 'APPROVED')
    if (aprobada?.id) {
      // Se aplica lo que dice el GET por id, no una lista sin documentar.
      const r = aprobada.id === fila.tx_id ? { ok: true as const, datos: aprobada } : await obtener(aprobada.id, ETQ)
      if (!r.ok || r.datos?.status !== 'APPROVED' || r.datos.reference !== fila.referencia) {
        resumen.sinRespuesta++
        return
      }
      const resultado = await aplicar(r.datos, 'intentos')
      if (resultado.tipo === 'aplicado' || resultado.tipo === 'duplicado') {
        console.info(`[${ETQ}] pago manual recuperado restaurante=${fila.restaurante_id} resultado=${resultado.tipo}`)
        resumen.aplicados++
        sinPagoVivo.add(fila.id)
      } else {
        console.error(`[${ETQ}] pago manual aprobado sin aplicar restaurante=${fila.restaurante_id} resultado=${resultado.tipo}`)
        resumen.errores++
      }
      return
    }

    if (transacciones.every((t) => esRechazo(t.status))) {
      // Sin busqueda solo se conoce UNA rechazada; puede haber otra que se pago.
      if (!buscado) {
        resumen.sinRespuesta++
        return
      }
      await cerrarIntento(admin, {
        referencia: fila.referencia,
        estado: 'RECHAZADO',
        txId: transacciones[0]?.id,
        etiqueta: ETQ,
      })
      sinPagoVivo.add(fila.id)
      resumen.rechazados++
      return
    }

    // PENDING, o un estado que no conocemos: se espera.
    const viva = transacciones.find((t) => !esRechazo(t.status))
    await anotarTransaccion(admin, { referencia: fila.referencia, txId: viva?.id, etiqueta: ETQ })
    resumen.pendientes++
  }
}

function esRechazo(status: unknown): boolean {
  return status === 'DECLINED' || status === 'VOIDED' || status === 'ERROR'
}

export interface IntentoVigente {
  id: string
  estado: string
  creado_en: string
}

/** Por que hoy NO se le puede hacer el cobro automatico, o null si se puede. Un
 *  pago manual y uno automatico llevan referencias distintas: nada en Wompi evita
 *  que entren los dos. Ante la duda no se cobra y se vuelve a mirar manana.
 *  - 'reciente': un intento de menos de una hora, en cualquier estado.
 *  - 'abierto': uno sin cerrar que hoy no se comprobo sin pago vivo (sigue
 *    PENDING en Wompi, o Wompi no supo contestar). */
export function bloqueoPorIntentos(
  intentos: readonly IntentoVigente[],
  sinPagoVivo: ReadonlySet<string>,
  ahoraMs: number
): 'reciente' | 'abierto' | null {
  for (const i of intentos) {
    const creado = Date.parse(i.creado_en)
    if (Number.isNaN(creado) || ahoraMs - creado < EDAD_MINIMA_INTENTO_MS) return 'reciente'
    if (i.estado === 'ABIERTO' && !sinPagoVivo.has(i.id)) return 'abierto'
  }
  return null
}
