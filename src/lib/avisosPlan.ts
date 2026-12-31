// Que aviso le toca a un restaurante antes de que venza su periodo (CIERRE 9).
// PURO: sin red, sin DB y sin reloj ("hoy" entra por parametro, COT).

import {
  cobroIntentadoParaPeriodo,
  DIAS_ANTES_DE_COBRAR,
  fechaCalendario,
  restarDias,
} from './suscripciones'

/** Con cuanta anticipacion se empieza a avisar. */
export const DIAS_AVISO = 5

export type TipoAviso = 'vence' | 'renueva'

export interface FilaAviso {
  plan?: string | null
  plan_expira?: string | null
  plan_programado?: string | null
  /** periodo_plan, para no anunciar un cobro que el cron no sabria tarifar. */
  periodo_plan?: string | null
  cobro_automatico?: boolean | null
  /** Hay una fuente contra la que el cron podria cobrar. */
  hayFuenteCobrable: boolean
  /** ultimo_cobro_periodo de TODAS las filas del restaurante. */
  periodosReclamados: readonly (string | null | undefined)[]
}

/** null = no se manda nada hoy.
 *  - Solo basico y pro con fecha valida, y sin un cambio agendado: quien cancelo
 *    ya sabe que su plan termina.
 *  - Con el periodo ya reclamado tampoco: el cobro esta en curso, o fallo y ya
 *    recibio ese correo.
 *  - 'renueva' solo si el cobro de verdad va a salir, y solo en E-5 y E-4: desde
 *    E-3 ya se cobra y "a partir del" seria tarde.
 *  - 'vence' en la primera corrida entre E-5 y E-1. */
export function avisoQueToca(fila: FilaAviso, hoy: string, cobroHabilitado: boolean): TipoAviso | null {
  if (fila.plan !== 'basico' && fila.plan !== 'pro') return null
  if (fila.plan_programado) return null
  const expira = fechaCalendario(fila.plan_expira)
  if (!expira) return null
  if (hoy < restarDias(expira, DIAS_AVISO) || hoy >= expira) return null
  if (fila.periodosReclamados.some((p) => cobroIntentadoParaPeriodo(p, fila.plan_expira))) return null

  const seRenueva =
    cobroHabilitado &&
    fila.cobro_automatico === true &&
    fila.hayFuenteCobrable &&
    (fila.periodo_plan === 'mensual' || fila.periodo_plan === 'anual')
  if (!seRenueva) return 'vence'
  return hoy < fechaDeCobro(expira) ? 'renueva' : null
}

/** El primer dia en que el cron intenta el cobro de ese periodo. */
export function fechaDeCobro(planExpira: string | null | undefined): string {
  return restarDias(planExpira, DIAS_ANTES_DE_COBRAR)
}
