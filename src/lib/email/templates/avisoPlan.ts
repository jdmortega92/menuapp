import { PUBLIC_BASE_URL } from '@/lib/urls'
import { fechaLargaColombia } from '@/lib/fechas'
import { formatoPrecio } from '@/lib/precio'
import { DIAS_GRACIA, TEXTO_CUPO } from '@/lib/limiteGratis'
import { envolverHtml, escaparHtml } from './base'
import type { EmailRenderizado } from './bienvenida'

// Avisos ANTES de que termine el periodo pagado (CIERRE 9). Dos correos que nunca
// se mandan por el mismo periodo sin que el dueno cambie algo en medio:
//   avisoVence    no hay renovacion automatica: si no paga, baja a Gratis.
//   avisoRenueva  se le va a cobrar a su Nequi en un par de dias.
// Quien decide cual toca es lib/avisosPlan.

const NOMBRE_PLAN: Record<string, string> = { gratis: 'Gratis', basico: 'Básico', pro: 'Pro' }

function armar(subject: string, cuerpo: string, boton: string): EmailRenderizado {
  const url = `${PUBLIC_BASE_URL}/suscripcion`
  const html = envolverHtml(`
          <h1 style="font-size:20px;color:#2A2523;margin:0 0 12px;">${escaparHtml(subject)}</h1>
          <p style="font-size:14px;line-height:1.6;color:#2A2523;margin:0 0 24px;">${escaparHtml(cuerpo)}</p>
          <a href="${url}" style="display:inline-block;background-color:#E85D24;color:#ffffff;font-size:14px;font-weight:bold;text-decoration:none;padding:12px 24px;border-radius:8px;">${escaparHtml(boton)}</a>
  `)
  return { subject, html, text: [subject, '', cuerpo, '', `${boton}: ${url}`].join('\n') }
}

/** conGracia: los dias con el menu completo son solo para quien ya pago alguna
 *  vez (finDeGracia). A los demas no se les prometen. */
export function avisoVence(p: { plan: string; planExpira: string; conGracia: boolean }): EmailRenderizado {
  const plan = NOMBRE_PLAN[p.plan] ?? p.plan
  const fecha = fechaLargaColombia(p.planExpira)
  const consecuencia = p.conGracia
    ? `tu cuenta pasa al plan Gratis: durante ${DIAS_GRACIA} días tus clientes seguirán viendo todos tus platos y después verán ${TEXTO_CUPO}.`
    : `tu cuenta pasa al plan Gratis y tus clientes verán ${TEXTO_CUPO}.`
  return armar(
    `Tu plan ${plan} vence el ${fecha}`,
    `Tu plan ${plan} está activo hasta el ${fecha}. No se renueva automáticamente. Si no lo renuevas, ${consecuencia} ` +
      'No borramos nada: todo vuelve cuando actives tu plan.',
    'Renovar mi plan'
  )
}

export function avisoRenueva(p: { plan: string; fechaCobro: string; monto: number }): EmailRenderizado {
  const plan = NOMBRE_PLAN[p.plan] ?? p.plan
  return armar(
    `Tu plan ${plan} se renueva pronto`,
    `A partir del ${fechaLargaColombia(p.fechaCobro)} cobraremos $${formatoPrecio(p.monto)} a tu Nequi para renovar tu plan ${plan}. ` +
      'Asegúrate de tener saldo. Si no quieres renovar, puedes apagar la renovación antes de esa fecha.',
    'Ver mi suscripción'
  )
}
