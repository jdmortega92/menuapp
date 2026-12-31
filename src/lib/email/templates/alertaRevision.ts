import { DIAS_ESPERA_COBRO } from '@/lib/suscripciones'
import { envolverHtml, escaparHtml } from './base'
import type { EmailRenderizado } from './bienvenida'
import type { FilaRevision } from '@/lib/pagos/conciliacion'

// Alerta INTERNA (CIERRE 5b): cobros automaticos que entraron a REVISION en una
// corrida del cron. Va a ALERTAS_EMAIL, nunca a un dueno. Los logs de Vercel
// Hobby duran ~1 hora, asi que este correo es el registro que sobrevive.
//
// Solo ids y motivo: restaurante_id, motivo (nuestro vocabulario), referencia
// (la emitimos nosotros) y tx id de Wompi. Ni correos ni telefonos. El monto
// solo va cuando el pago se aprobo y no se pudo aplicar (CIERRE 6b).

// contexto (CIERRE 6a): 'pago' cuando la REVISION la dispara la guarda del
// camino compartido al llegar el APPROVED (webhook), no una corrida del cron.
export function alertaRevision(filas: FilaRevision[], contexto: 'cron' | 'pago' = 'cron'): EmailRenderizado {
  const n = filas.length
  const uno = n === 1
  const subject = uno ? '[MenuApp] Un cobro automático en revisión' : `[MenuApp] ${n} cobros automáticos en revisión`
  const linea = (f: FilaRevision) =>
    `restaurante=${f.restauranteId} motivo=${f.motivo} referencia=${f.referencia ?? '-'} tx=${f.txId ?? '-'}` +
    (f.monto ? ` monto=${f.monto}` : '')

  const donde = contexto === 'pago' ? 'al llegar su pago aprobado' : 'en esta corrida del cron'
  const encabezado = uno
    ? `Un cobro automático quedó en revisión ${donde}.`
    : `${n} cobros automáticos quedaron en revisión ${donde}.`
  const indicacion = 'No se le avisó al dueño. Revisa cada uno en el panel de Wompi antes de tocar la fila.'
  // CIERRE 6a: el checkout se niega a cobrar a mano mientras la fila del
  // periodo vigente este en REVISION (D-HIGH-3).
  // Desde CIERRE 9, y el plan se sostiene, hasta DIAS_ESPERA_COBRO despues.
  const bloqueo = `Mientras una fila esté en revisión, ese restaurante no puede pagar a mano. Si nadie la resuelve, ${DIAS_ESPERA_COBRO} días después del vencimiento su plan vence y puede volver a pagar.`

  // CIERRE 9: que hacer con lo que se encuentre, y el SQL listo para pegar.
  const pasos = [
    'Aprobada: si el plan del cliente sigue igual, el cron la aplica solo en la próxima corrida. Si su plan ya cambió o venció, devuelve el dinero en Wompi y pega la línea REEMBOLSADO.',
    'Rechazada, anulada o no aparece: pega la línea NO_COBRADO.',
    'Pendiente: espera. No pegues nada todavía.',
  ]
  const buscar = (f: FilaRevision) =>
    f.txId
      ? `Busca en Wompi la transacción ${f.txId} y comprueba que su referencia sea ${f.referencia ?? 'la de este restaurante'}.`
      : f.referencia
        ? `No tenemos el id. Busca en Wompi la referencia ${f.referencia}.`
        : 'No tenemos ni id ni referencia. Busca en Wompi por fecha y monto.'
  const sql = (f: FilaRevision) =>
    f.fuenteId
      ? [
          // Sin id la conciliacion no puede seguirla: si aparece aprobada, con esto
          // el cron la aplica en la proxima corrida.
          ...(f.txId
            ? []
            : [
                `Si aparece aprobada, pon su id aquí y pega esto primero: UPDATE public.fuentes_pago SET ultimo_cobro_tx_id = 'ID_DE_WOMPI' WHERE id = '${f.fuenteId}' AND ultimo_cobro_estado = 'REVISION';`,
              ]),
          `SELECT public.resolver_cobro_revision('${f.fuenteId}', 'NO_COBRADO');`,
          `SELECT public.resolver_cobro_revision('${f.fuenteId}', 'REEMBOLSADO');`,
        ]
      : []

  const text = [
    encabezado,
    indicacion,
    bloqueo,
    '',
    ...pasos.map((p) => `- ${p}`),
    '',
    ...filas.flatMap((f) => [linea(f), `  ${buscar(f)}`, ...sql(f).map((s) => `  ${s}`), '']),
  ]
    .join('\n')
    .trimEnd()

  const items = filas
    .map(
      (f) =>
        `<li style="margin-bottom:16px;">${[linea(f), buscar(f), ...sql(f)].map(escaparHtml).join('<br>')}</li>`
    )
    .join('')
  const listaPasos = pasos.map((p) => `<li style="margin-bottom:4px;">${escaparHtml(p)}</li>`).join('')
  const html = envolverHtml(
    `<p style="font-size:15px;color:#2A2523;">${escaparHtml(encabezado)}</p>` +
      `<p style="font-size:14px;color:#2A2523;">${escaparHtml(indicacion)}</p>` +
      `<p style="font-size:14px;color:#2A2523;">${escaparHtml(bloqueo)}</p>` +
      `<ul style="font-size:14px;color:#2A2523;padding-left:18px;">${listaPasos}</ul>` +
      `<ul style="font-family:monospace;font-size:12px;color:#2A2523;padding-left:18px;">${items}</ul>`
  )
  return { subject, html, text }
}
