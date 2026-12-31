import { enviarEmail as enviarConResend } from './sender'
import { avisoVence, avisoRenueva } from './templates/avisoPlan'
import { cambioPlan } from './templates/cambioPlan'
import { planVencido } from './templates/planVencido'
import { cambioAplicado } from './templates/cambioAplicado'
import { cobroFallido } from './templates/cobroFallido'
import { renovacionCobrada } from './templates/renovacionCobrada'
import type { Plan } from '@/types'
import type { Periodo } from '@/lib/planes'

// RESEND DEVUELVE EL ERROR, NO LO LANZA (CIERRE 9). Sin esto un correo rechazado
// contaba como enviado. Todo lo de este archivo sale por aqui y LANZA si no se
// envio: quien llama ya lo tiene en un try/catch. El mensaje de Resend puede
// traer la direccion, por eso solo va el nombre del error.
async function enviarEmail(p: Parameters<typeof enviarConResend>[0]) {
  const r = await enviarConResend(p)
  const error = (r as { error?: { name?: string } | null } | undefined)?.error
  if (error) throw new Error(`Resend rechazo el correo (${error.name ?? 'sin tipo'})`)
  return r
}

// Envio de correos SIN dependencia de cookies/sesion: enviarEmail solo necesita
// RESEND_API_KEY. Lo usa el webhook de Wompi (F4.a-2), que no tiene sesion y por
// eso NO puede llamar a /api/emails. Reutiliza la plantilla cambioPlan (rama de
// subida) para avisar que el plan quedo activo tras el pago confirmado.
export async function notificarPlanActivo(p: {
  to: string
  plan: Plan
  periodo: Periodo
  planAnterior?: string
  /** Periodo de la fila ANTES del pago: con el plan, decide si es renovación. */
  periodoAnterior?: string | null
  /** plan_expira que se escribió (lo muestra el correo de renovación). */
  planExpira?: string
}) {
  const contenido = cambioPlan({
    plan_nuevo: p.plan,
    plan_anterior: p.planAnterior ?? 'gratis',
    periodo_nuevo: p.periodo,
    periodo_anterior: p.periodoAnterior ?? undefined,
    plan_expira: p.planExpira,
  })
  return enviarEmail({ to: p.to, ...contenido })
}

// F4.b-2: los dos avisos del cron de suscripciones. Mismo contrato que arriba
// (sin cookies, solo RESEND_API_KEY): el cron tampoco tiene sesion.
// graciaHasta: ultimo dia con el menu completo (finDeGracia), o '' si no hay.
export async function notificarPlanVencido(p: { to: string; planAnterior: string; graciaHasta: string; fuePago: boolean }) {
  return enviarEmail({ to: p.to, ...planVencido(p.planAnterior, p.graciaHasta, p.fuePago) })
}

export async function notificarCambioAplicado(p: {
  to: string
  planAnterior: string
  planNuevo: string
  graciaHasta: string
  fuePago: boolean
}) {
  return enviarEmail({
    to: p.to,
    ...cambioAplicado(p),
  })
}

// F4.c-5: los dos avisos del cobro automatico. Salen de sitios DISTINTOS a
// proposito, y eso refleja quien sabe que:
//   - el FALLO lo manda el CRON: es lo unico que el cron sabe de primera mano
//     (que no pudo ni iniciar el cobro). Nunca manda un "cobrado".
//   - el EXITO lo manda el WEBHOOK: es el unico que ve el estado final y el
//     unico que conoce el nuevo plan_expira.
export async function notificarCobroFallido(p: {
  to: string
  plan: string
  monto: number
  planExpira: string
}) {
  return enviarEmail({
    to: p.to,
    ...cobroFallido({ plan: p.plan, monto: p.monto, planExpira: p.planExpira }),
  })
}

// CIERRE 9: los dos avisos de los dias antes de vencer. Los manda el cron.
export async function notificarPlanPorVencer(p: { to: string; plan: string; planExpira: string; conGracia: boolean }) {
  return enviarEmail({ to: p.to, ...avisoVence(p) })
}

export async function notificarPlanPorRenovar(p: { to: string; plan: string; fechaCobro: string; monto: number }) {
  return enviarEmail({ to: p.to, ...avisoRenueva(p) })
}

export async function notificarRenovacionCobrada(p: {
  to: string
  plan: Plan
  periodo: Periodo
  monto: number
  planExpira: string
}) {
  return enviarEmail({
    to: p.to,
    ...renovacionCobrada({ plan: p.plan, periodo: p.periodo, monto: p.monto, planExpira: p.planExpira }),
  })
}
