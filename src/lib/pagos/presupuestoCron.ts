// Reparto del tiempo de /api/cron/suscripciones (CIERRE 6b). Puro: sin reloj.
//
// El orden del cron es conciliacion -> pagos manuales sin cerrar -> Nequi sin
// confirmar -> cambios agendados -> vencimientos -> cobros -> avisos de
// vencimiento. Lo que va antes de los vencimientos tiene tope propio para que los vencimientos siempre
// alcancen a correr, y un cobro solo empieza si cabe entero: el POST con su
// limite completo mas el cierre (marcas en la DB y la alerta al admin). Un
// proceso cortado a mitad de un cobro deja la fila sin tx id y en REVISION.

import { LIMITE_COBRO_MS } from '@/lib/wompiApi'

/** Duracion maxima con la que se hacen las cuentas. Igual al maxDuration de la
 *  ruta del cron (300 s, el maximo de Vercel Hobby con Fluid Compute): un test
 *  falla si uno cambia sin el otro. */
export const DURACION_CRON_MS = 300_000

/** La conciliacion no empieza filas nuevas pasado este tiempo. */
export const LIMITE_CONCILIACION_MS = 60_000

/** Lo mismo para los pagos manuales sin cerrar y para los Nequi sin confirmar
 *  (CIERRE 9). Los tres topes juntos dejan mas de la mitad de la corrida. */
export const LIMITE_INTENTOS_MS = 40_000
export const LIMITE_NEQUI_MS = 20_000

/** Los avisos de vencimiento van despues de los cobros y no empiezan pasado este
 *  punto de la corrida: lo que no salga hoy sale manana. */
export const LIMITE_AVISOS_MS = DURACION_CRON_MS - 20_000

/** Lo que se reserva despues del ultimo cobro. */
export const MARGEN_CIERRE_MS = 30_000

/** true si un cobro que empieza AHORA termina a tiempo aunque Wompi no conteste. */
export function alcanzaParaCobrar(transcurridoMs: number): boolean {
  return transcurridoMs + LIMITE_COBRO_MS + MARGEN_CIERRE_MS <= DURACION_CRON_MS
}
