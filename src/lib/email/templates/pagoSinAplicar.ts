import { envolverHtml, escaparHtml } from './base'
import type { EmailRenderizado } from './bienvenida'
import { formatoPrecio } from '@/lib/precio'

// Alerta INTERNA (CIERRE 6b, D-HIGH-5 / C-6): Wompi aprobo un pago y no se pudo
// aplicar. Va a ALERTAS_EMAIL, nunca a un dueno. Sin datos personales. El
// contenido depende SOLO de la transaccion (sin hora ni origen): el webhook y el
// retorno la mandan con la misma clave de idempotencia y tiene que ser igual.

export type MotivoSinAplicar = 'monto' | 'moneda' | 'restaurante'

export interface PagoSinAplicar {
  motivo: MotivoSinAplicar
  txId: string | null
  referencia: string
  restauranteId: string
  centavosRecibidos: number | undefined
  monedaRecibida: string | null | undefined
  centavosEsperados: number
}

const MOTIVOS: Record<MotivoSinAplicar, string> = {
  monto: 'el monto no coincide con el precio del plan',
  moneda: 'la moneda no es COP',
  restaurante: 'el restaurante no existe',
}

/** '$15.000 COP', o 'desconocido' si Wompi no mando el monto. */
export function textoMonto(centavos: number | undefined, moneda?: string | null): string {
  if (typeof centavos !== 'number') return 'desconocido'
  return `$${formatoPrecio(centavos / 100)} ${moneda || 'COP'}`
}

export function pagoSinAplicar(p: PagoSinAplicar): EmailRenderizado {
  const encabezado = 'Wompi aprobó un pago y no pudimos aplicarlo. El cliente pagó y su plan no cambió.'
  const datos = [
    `Motivo: ${MOTIVOS[p.motivo]}`,
    `Transacción: ${p.txId ?? '-'}`,
    `Referencia: ${p.referencia}`,
    `Monto recibido: ${textoMonto(p.centavosRecibidos, p.monedaRecibida)}`,
    `Monto esperado: ${textoMonto(p.centavosEsperados)}`,
    `Restaurante: ${p.restauranteId}`,
  ]
  const indicacion =
    'No se le avisó al cliente. Revísalo en el panel de Wompi y devuelve el pago o ajusta el plan a mano.'

  const items = datos.map((d) => `<li style="margin-bottom:8px;">${escaparHtml(d)}</li>`).join('')
  return {
    subject: '[MenuApp] Pago aprobado sin aplicar',
    text: [encabezado, '', ...datos, '', indicacion].join('\n'),
    html: envolverHtml(
      `<p style="font-size:15px;color:#2A2523;">${escaparHtml(encabezado)}</p>` +
        `<ul style="font-family:monospace;font-size:12px;color:#2A2523;padding-left:18px;">${items}</ul>` +
        `<p style="font-size:14px;color:#2A2523;">${escaparHtml(indicacion)}</p>`
    ),
  }
}
