import { CONTACTO_EMAIL } from './contacto'
import type { ResultadoAplicar } from './pagos/transaccion'

// Que dice /suscripcion cuando /api/wompi/confirmar-pago responde estado 'error'.
// Puro y sin node:crypto (el import de transaccion es solo de tipos): lo importa
// el navegador.

/** Pago APROBADO que nada va a aplicar solo: lo resuelve un humano (ya se alerto). */
export function esPagoSinAplicar(tipo: ResultadoAplicar['tipo']): boolean {
  return tipo === 'monto_invalido' || tipo === 'restaurante_inexistente'
}

/** Con sinAplicar no se puede prometer que el plan se actualizara: el cliente
 *  esperaria en vano o pagaria dos veces. */
export function textoErrorConfirmacion(r: { sinAplicar?: boolean }): string {
  return r.sinAplicar === true
    ? `Recibimos tu pago, pero no pudimos activar tu plan. No pagues de nuevo: lo estamos revisando. Si necesitas ayuda, escríbenos a ${CONTACTO_EMAIL}.`
    : 'No pudimos confirmar tu pago todavía. Si ya pagaste, tu plan se actualizará en unos minutos.'
}
