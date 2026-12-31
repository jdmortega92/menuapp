// Camino COMPARTIDO "el dueno aprobo su Nequi" (F4.c-4, compartido desde CIERRE
// 9). SOLO SERVIDOR. Lo usan:
//   - el webhook, cuando llega nequi_token.updated;
//   - el cron, para los Nequi cuyo webhook se perdio (revisarNequiPendientes).
//
// GUARDA UN METODO DE PAGO. No es un pago: aqui JAMAS se tocan plan,
// periodo_plan, fue_pago ni plan_expira, y no se inserta ninguna factura.
//
// AVAILABLE solo si Wompi devolvio AVAILABLE. Una fuente recien creada puede
// quedar PENDING del lado de Wompi: se guarda su id, la fila sigue PENDING y el
// cron vuelve a preguntar. Marcarla lista antes de tiempo seria prometer un
// cobro que no va a poder salir.

import type { createAdminClient } from '@/lib/supabase-admin'
import { enmascararTelefono } from '@/lib/wompi'
import {
  consultarFuente,
  consultarTokenNequi,
  crearFuenteNequi,
  credencialesListas,
  obtenerParAceptacion,
  type FuenteWompi,
} from '@/lib/wompiApi'
import { LIMITE_NEQUI_MS } from './presupuestoCron'

type Admin = ReturnType<typeof createAdminClient>

export interface FuentePendiente {
  id: string
  restaurante_id: string
  wompi_payment_source_id?: number | null
}

export type ResultadoNequi =
  | { tipo: 'disponible' }
  /** Wompi creo la fuente y todavia no la da por lista. */
  | { tipo: 'pendiente' }
  /** Otra entrega ya la resolvio. */
  | { tipo: 'idempotente' }
  /** Definitivo: la fila quedo en ERROR y el dueno puede intentar de nuevo. */
  | { tipo: 'error' }
  /** Transitorio: la fila sigue PENDING y se vuelve a intentar. */
  | { tipo: 'reintentar'; mensaje: string }

/** El token esta APPROVED: crea la fuente (o consulta la que ya se creo) y deja
 *  la fila como diga Wompi. */
export async function completarNequi(
  admin: Admin,
  fuente: FuentePendiente,
  token: { id: string; telefono?: string | null },
  etq: string
): Promise<ResultadoNequi> {
  // Una entrega anterior ya creo la fuente y quedo PENDING: se pregunta por ESA.
  // Crear otra gastaria el token y dejaria dos.
  if (typeof fuente.wompi_payment_source_id === 'number') {
    const actual = await consultarFuente(fuente.wompi_payment_source_id, etq)
    if (!actual.ok) {
      if (actual.status === 0 || actual.status >= 500) return { tipo: 'reintentar', mensaje: 'Pasarela no disponible' }
      return marcarErrorNequi(admin, fuente.id, `payment_sources ${actual.status}`, etq)
    }
    return guardarFuente(admin, fuente, actual.datos, token.telefono, etq)
  }

  // Hacen falta las dos: publica para releer /merchants (par de aceptacion
  // fresco) y PRIVADA para crear la fuente de pago.
  if (!credencialesListas(etq, ['publica', 'privada'])) {
    return { tipo: 'reintentar', mensaje: 'Pasarela no configurada' }
  }

  // customer_email SIEMPRE desde NUESTROS datos (restaurante -> usuario_id ->
  // auth.users), nunca de un payload: misma regla de identidad que el pago
  // aprobado.
  const { data: rest, error: errRest } = await admin
    .from('restaurantes')
    .select('usuario_id')
    .eq('id', fuente.restaurante_id)
    .maybeSingle()
  if (errRest) {
    // Transitorio (CIERRE 6b). ERROR seria definitivo.
    console.error(`[${etq}] lectura del restaurante fallo:`, errRest.message)
    return { tipo: 'reintentar', mensaje: 'DB' }
  }
  const usuarioId = rest?.usuario_id as string | undefined
  let email: string | undefined
  if (usuarioId) {
    try {
      const { data: authData, error: authErr } = await admin.auth.admin.getUserById(usuarioId)
      // Solo 'user_not_found' es definitivo (CIERRE 6b). Cualquier otro fallo es
      // transitorio, como errRest.
      if (authErr && authErr.code !== 'user_not_found') {
        console.error(`[${etq}] lookup del dueno fallo:`, authErr.message)
        return { tipo: 'reintentar', mensaje: 'DB' }
      }
      email = authData?.user?.email ?? undefined
    } catch {
      console.error(`[${etq}] lookup del dueno lanzo`)
      return { tipo: 'reintentar', mensaje: 'DB' }
    }
  }
  // Sin dueno resoluble no hay a nombre de quien crear la fuente, y reintentar no
  // lo va a arreglar.
  if (!email) return marcarErrorNequi(admin, fuente.id, 'sin email del dueno', etq)

  // Par de aceptacion FRESCO: el que se capturo al enrolar ya cumplio su papel
  // (evidencia) y reusarlo daria 422 "ya fue usado" — son de un solo uso.
  const par = await obtenerParAceptacion(etq)
  if (!par.ok) return { tipo: 'reintentar', mensaje: 'Consentimiento no disponible' }

  const creada = await crearFuenteNequi({ tokenId: token.id, email, par: par.datos }, etq)
  if (!creada.ok) {
    if (creada.status === 0 || creada.status >= 500) return { tipo: 'reintentar', mensaje: 'Pasarela no disponible' }
    // 4xx: no se arregla solo (token vencido, consentimiento gastado...).
    return marcarErrorNequi(admin, fuente.id, `payment_sources ${creada.status}`, etq)
  }
  return guardarFuente(admin, fuente, creada.datos, token.telefono, etq)
}

export async function marcarErrorNequi(
  admin: Admin,
  fuenteId: string,
  razon: string,
  etq: string
): Promise<{ tipo: 'error' }> {
  console.error(`[${etq}] nequi fuente=${fuenteId} -> ERROR (${razon})`)
  const { error } = await admin
    .from('fuentes_pago')
    .update({ estado: 'ERROR', updated_at: new Date().toISOString() })
    .eq('id', fuenteId)
    .eq('estado', 'PENDING')
  // Si no se pudo escribir sigue PENDING y el cron la vuelve a mirar.
  if (error) console.error(`[${etq}] marcar ERROR fallo fuente=${fuenteId}:`, error.message)
  return { tipo: 'error' }
}

/** Escribe lo que diga Wompi. COMPARE-AND-SWAP sobre estado='PENDING': si dos
 *  entregas corren a la vez, solo UNA escribe. */
async function guardarFuente(
  admin: Admin,
  fuente: FuentePendiente,
  datos: FuenteWompi,
  telefono: string | null | undefined,
  etq: string
): Promise<ResultadoNequi> {
  const status = datos?.status
  if (status === 'DECLINED' || status === 'ERROR' || status === 'VOIDED') {
    return marcarErrorNequi(admin, fuente.id, `fuente ${status}`, etq)
  }
  const lista = status === 'AVAILABLE'
  const { data: actualizada, error } = await admin
    .from('fuentes_pago')
    .update({
      ...(lista ? { estado: 'AVAILABLE', predeterminada: true } : {}),
      wompi_payment_source_id: datos.id,
      // public_data trae phone Y phone_number duplicados; se prefiere
      // phone_number y se cae al del evento. Enmascarado SIEMPRE.
      ...(datos.public_data?.phone_number || datos.public_data?.phone || telefono
        ? { telefono_enmascarado: enmascararTelefono(datos.public_data?.phone_number ?? datos.public_data?.phone ?? telefono) }
        : {}),
      updated_at: new Date().toISOString(),
    })
    .eq('id', fuente.id)
    .eq('estado', 'PENDING')
    .select('id')
  if (error) {
    // 23505 = violacion de unicidad (uq_fuentes_pago_wompi_id o la
    // predeterminada): otra entrega ya dejo la fila lista. Es la idempotencia
    // funcionando, no un fallo.
    if (error.code === '23505') return { tipo: 'idempotente' }
    console.error(`[${etq}] update de fuente nequi fallo:`, error.message)
    return { tipo: 'reintentar', mensaje: 'DB' }
  }
  if (!actualizada || actualizada.length === 0) return { tipo: 'idempotente' }
  if (!lista) {
    console.info(`[${etq}] fuente NEQUI creada y aun no disponible restaurante=${fuente.restaurante_id}`)
    return { tipo: 'pendiente' }
  }
  console.info(`[${etq}] fuente NEQUI disponible restaurante=${fuente.restaurante_id}`)
  return { tipo: 'disponible' }
}

// ── Los que quedaron PENDING (cron, CIERRE 9) ────────────────────────────

/** El webhook normal llega en segundos; pasada una hora se pregunta. */
export const ESPERA_NEQUI_MS = 60 * 60 * 1000
/** Pasado un dia sin aprobar se cierra, para que el dueno pueda empezar de nuevo. */
export const PLAZO_NEQUI_MS = 24 * 60 * 60 * 1000
const MAXIMO_NEQUI = 100

export interface ResumenNequi {
  revisadas: number
  listas: number
  cerradas: number
  pendientes: number
  errores: number
}

export async function revisarNequiPendientes(
  admin: Admin,
  deps: { ahora?: Date; reloj?: () => number } = {}
): Promise<ResumenNequi> {
  const ETQ = 'cron/nequi'
  const ahora = deps.ahora ?? new Date()
  const reloj = deps.reloj ?? Date.now
  const inicio = reloj()
  const resumen: ResumenNequi = { revisadas: 0, listas: 0, cerradas: 0, pendientes: 0, errores: 0 }

  const { data, error } = await admin
    .from('fuentes_pago')
    .select('id, restaurante_id, wompi_token_id, wompi_payment_source_id, created_at')
    .eq('estado', 'PENDING')
    .lt('created_at', new Date(ahora.getTime() - ESPERA_NEQUI_MS).toISOString())
    .order('created_at', { ascending: true })
    .limit(MAXIMO_NEQUI)
  if (error) {
    console.error(`[${ETQ}] lectura de fuentes PENDING fallo:`, error.message)
    resumen.errores++
    return resumen
  }

  for (const fila of data ?? []) {
    if (reloj() - inicio >= LIMITE_NEQUI_MS) {
      console.error(`[${ETQ}] limite de tiempo, el resto queda para la proxima corrida`)
      break
    }
    resumen.revisadas++
    try {
      const r = await revisar(fila as FuentePendiente & { wompi_token_id: string | null; created_at: string })
      if (r === 'disponible') resumen.listas++
      else if (r === 'error') resumen.cerradas++
      else if (r === 'reintentar') resumen.errores++
      else resumen.pendientes++
    } catch {
      console.error(`[${ETQ}] fuente lanzo id=${fila.id}`)
      resumen.errores++
    }
  }
  if (resumen.revisadas > 0) {
    console.info(
      `[${ETQ}] revisadas=${resumen.revisadas} listas=${resumen.listas} cerradas=${resumen.cerradas} ` +
        `pendientes=${resumen.pendientes} errores=${resumen.errores}`
    )
  }
  return resumen

  async function revisar(
    fila: FuentePendiente & { wompi_token_id: string | null; created_at: string }
  ): Promise<ResultadoNequi['tipo']> {
    const vencida = ahora.getTime() - Date.parse(fila.created_at) > PLAZO_NEQUI_MS
    const cerrarSiVencio = async (tipo: 'pendiente' | 'reintentar') =>
      vencida ? (await marcarErrorNequi(admin, fila.id, 'mas de 24 horas sin confirmar', ETQ)).tipo : tipo

    if (typeof fila.wompi_payment_source_id !== 'number') {
      const token = await consultarTokenNequi(fila.wompi_token_id ?? '', ETQ)
      if (!token.ok) return cerrarSiVencio('reintentar')
      const status = token.datos?.status
      if (status === 'DECLINED' || status === 'ERROR' || status === 'VOIDED') {
        return (await marcarErrorNequi(admin, fila.id, `token ${status}`, ETQ)).tipo
      }
      if (status !== 'APPROVED') return cerrarSiVencio('pendiente')
    }
    const r = await completarNequi(admin, fila, { id: fila.wompi_token_id ?? '' }, ETQ)
    return r.tipo === 'pendiente' || r.tipo === 'reintentar' ? cerrarSiVencio(r.tipo) : r.tipo
  }
}
