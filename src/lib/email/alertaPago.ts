import { enviarEmail } from './sender'
import { pagoSinAplicar, type PagoSinAplicar } from './templates/pagoSinAplicar'

// SOLO SERVIDOR (CIERRE 6b). Un correo a ALERTAS_EMAIL por pago APPROVED que no
// se pudo aplicar. El webhook y el retorno del checkout pueden ver el mismo pago:
// la clave de idempotencia de Resend (el id de la transaccion) deja pasar uno.

/** true si la alerta salio (o ya habia salido). Nunca lanza. */
export async function enviarAlertaPagoSinAplicar(p: PagoSinAplicar, etiqueta: string): Promise<boolean> {
  const destino = (process.env.ALERTAS_EMAIL ?? '').trim()
  if (!destino) {
    console.error(`[${etiqueta}] falta ALERTAS_EMAIL`)
    return false
  }
  try {
    const r = await enviarEmail({
      to: destino,
      ...pagoSinAplicar(p),
      idempotencyKey: `pago-sin-aplicar/${p.txId ?? p.referencia}`,
    })
    const error = (r as { error?: { name?: string } | null } | undefined)?.error
    if (!error) return true
    // Misma clave con otro contenido: la alerta de este pago YA salio.
    if (error.name === 'invalid_idempotent_request') return true
  } catch {
    // Se registra abajo.
  }
  console.error(`[${etiqueta}] alerta de pago sin aplicar no se envio reference=${p.referencia}`)
  return false
}
