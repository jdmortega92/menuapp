// Registro de los pagos MANUALES (CIERRE 9). SOLO SERVIDOR: recibe el cliente de
// service role; intentos_pago no tiene politicas y nadie mas la lee ni la escribe.
//
// Antes, un pago manual aprobado cuyo webhook se perdia (y cuyo dueno cerro la
// pestana) no dejaba ningun rastro: plata cobrada y plan sin activar. Ahora el
// checkout anota el intento ANTES de mandar al dueno a Wompi, y el cron
// (lib/pagos/barridoIntentos) pregunta por los que siguen abiertos.
//
// Estados:
//   ABIERTO      no se sabe como termino. Lo normal es un checkout abandonado.
//   APROBADO     aplicado (o ya estaba aplicado).
//   RECHAZADO    Wompi rechazo la transaccion.
//   SIN_APLICAR  Wompi lo aprobo y no se pudo aplicar; ya salio la alerta al admin.
//   VENCIDO      7 dias sin ninguna transaccion.

import type { createAdminClient } from '@/lib/supabase-admin'
import type { Periodo } from '@/lib/planes'
import type { Plan } from '@/types'
import { esIdTransaccionValido } from './transaccion'

type Admin = ReturnType<typeof createAdminClient>

export type CierreIntento = 'APROBADO' | 'RECHAZADO' | 'SIN_APLICAR' | 'VENCIDO'

/** Mas nuevo que esto: el dueno puede estar pagando ahora mismo. */
export const EDAD_MINIMA_INTENTO_MS = 60 * 60 * 1000
/** Un checkout sin ninguna transaccion se cierra a los 7 dias. */
export const PLAZO_INTENTO_MS = 7 * 24 * 60 * 60 * 1000
/** Los cerrados se borran a los 90 dias. */
export const RETENCION_INTENTO_MS = 90 * 24 * 60 * 60 * 1000

/** Checkouts por restaurante y hora. Cada uno deja una fila que el cron revisa. */
export const MAXIMO_INTENTOS_POR_HORA = 10

/** true si ya abrio demasiados. Lanza si no se puede leer. */
export async function demasiadosIntentos(admin: Admin, restauranteId: string): Promise<boolean> {
  const { data, error } = await admin
    .from('intentos_pago')
    .select('id')
    .eq('restaurante_id', restauranteId)
    .gt('creado_en', new Date(Date.now() - EDAD_MINIMA_INTENTO_MS).toISOString())
    .limit(MAXIMO_INTENTOS_POR_HORA)
  if (error) throw new Error(error.message)
  return (data ?? []).length >= MAXIMO_INTENTOS_POR_HORA
}

/** true si quedo anotado. Sin registro no se manda a nadie a pagar. */
export async function registrarIntento(
  admin: Admin,
  p: { referencia: string; restauranteId: string; plan: Plan; periodo: Periodo; montoCentavos: number; etiqueta: string }
): Promise<boolean> {
  const { error } = await admin.from('intentos_pago').insert({
    referencia: p.referencia,
    restaurante_id: p.restauranteId,
    plan: p.plan,
    periodo: p.periodo,
    monto_centavos: p.montoCentavos,
  })
  if (error) {
    console.error(`[${p.etiqueta}] el intento de pago no se pudo registrar restaurante=${p.restauranteId}:`, error.message)
    return false
  }
  return true
}

/** Cierra un intento. Best-effort y nunca lanza: el pago ya se resolvio y un
 *  intento que quede abierto lo vuelve a mirar el cron.
 *  APROBADO y SIN_APLICAR entran desde cualquier estado (en el checkout se puede
 *  reintentar: un rechazo puede ir seguido de un pago bueno); los demas, solo
 *  desde ABIERTO, para no tapar un aprobado. */
export async function cerrarIntento(
  admin: Admin,
  p: { referencia: string; estado: CierreIntento; txId?: string | null; etiqueta: string }
): Promise<void> {
  try {
    const ahora = new Date().toISOString()
    const q = admin
      .from('intentos_pago')
      .update({
        estado: p.estado,
        ...(esIdTransaccionValido(p.txId) ? { tx_id: p.txId } : {}),
        cerrado_en: ahora,
        updated_at: ahora,
      })
      .eq('referencia', p.referencia)
    const { error } = await (p.estado === 'APROBADO'
      ? q
      : p.estado === 'SIN_APLICAR'
        ? q.neq('estado', 'APROBADO')
        : q.eq('estado', 'ABIERTO'))
    if (error) console.error(`[${p.etiqueta}] el intento no se pudo cerrar reference=${p.referencia}:`, error.message)
  } catch {
    console.error(`[${p.etiqueta}] cerrar el intento lanzo reference=${p.referencia}`)
  }
}

/** Guarda el id de una transaccion: con el, el cron puede preguntar por id, que
 *  Wompi si documenta. Un RECHAZO se anota asi, sin cerrar el intento: en el mismo
 *  checkout se puede reintentar con la misma referencia, y si se cerrara nadie
 *  buscaria ese segundo pago. Lo cierra el cron, ya vencido el checkout. Y no pisa
 *  el id de otra transaccion, que puede ser la que sigue viva. */
export async function anotarTransaccion(
  admin: Admin,
  p: { referencia: string; txId: string | null | undefined; rechazada?: boolean; etiqueta: string }
): Promise<void> {
  if (!esIdTransaccionValido(p.txId)) return
  try {
    const q = admin
      .from('intentos_pago')
      .update({ tx_id: p.txId, updated_at: new Date().toISOString() })
      .eq('referencia', p.referencia)
      .eq('estado', 'ABIERTO')
    const { error } = await (p.rechazada ? q.is('tx_id', null) : q)
    if (error) console.error(`[${p.etiqueta}] el id de la transaccion no se pudo guardar reference=${p.referencia}:`, error.message)
  } catch {
    console.error(`[${p.etiqueta}] guardar el id de la transaccion lanzo reference=${p.referencia}`)
  }
}
