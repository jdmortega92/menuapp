import { PUBLIC_BASE_URL } from '@/lib/urls'
import { envolverHtml, escaparHtml } from './base'
import { NADA_SE_BORRA, funcionesQueSeOcultan, platosQueSeVen } from './bajadaGratis'
import type { EmailRenderizado } from './bienvenida'

// Correo de plan VENCIDO (F4.b-2). Lo dispara el cron cuando plan_expira ya
// pasó y la cuenta cae a Gratis. Tono: informar sin alarmar — el menú SIGUE en
// línea y nada se borró; se ocultan las funciones del plan pago y, al terminar la
// gracia, los platos que no caben en Gratis (lib/limiteGratis).

const NOMBRE_PLAN: Record<string, string> = { gratis: 'Gratis', basico: 'Básico', pro: 'Pro' }

export function planVencido(planAnterior: string, graciaHasta?: string, fuePago = true): EmailRenderizado {
  const nombreAnterior = NOMBRE_PLAN[planAnterior] ?? planAnterior
  const urlSuscripcion = `${PUBLIC_BASE_URL}/suscripcion`
  const titulo = `Tu plan ${nombreAnterior} venció`
  const entrada = `Tu cuenta pasó al plan Gratis y tu menú sigue en línea. ${platosQueSeVen(graciaHasta)} ${NADA_SE_BORRA}`
  const introLista = 'Desde hoy:'
  const ocultas = funcionesQueSeOcultan(planAnterior, fuePago)

  const listaHtml = ocultas
    .map((f) => `<span style="color:#E85D24;font-weight:bold;">&middot;</span> ${escaparHtml(f)}`)
    .join('<br>')

  const html = envolverHtml(`
          <h1 style="font-size:20px;color:#2A2523;margin:0 0 12px;">${escaparHtml(titulo)}</h1>
          <p style="font-size:14px;line-height:1.6;color:#2A2523;margin:0 0 16px;">${escaparHtml(entrada)}</p>
          <p style="font-size:14px;line-height:1.6;color:#2A2523;margin:0 0 4px;">${escaparHtml(introLista)}</p>
          <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
            <tr><td style="font-size:14px;line-height:1.9;color:#2A2523;">${listaHtml}</td></tr>
          </table>
          <a href="${urlSuscripcion}" style="display:inline-block;background-color:#E85D24;color:#ffffff;font-size:14px;font-weight:bold;text-decoration:none;padding:12px 24px;border-radius:8px;">Activar mi plan de nuevo</a>
  `)

  const text = [
    titulo,
    '',
    entrada,
    '',
    introLista,
    ...ocultas.map((f) => `- ${f}`),
    '',
    `Activar mi plan de nuevo: ${urlSuscripcion}`,
  ].join('\n')

  return { subject: titulo, html, text }
}
