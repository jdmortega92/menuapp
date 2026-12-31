// Avisos antes de vencer (CIERRE 9). SOLO SERVIDOR. Lo llama el cron despues de
// los cobros. Una vez por periodo pagado: la fila de avisos_plan (unica por
// restaurante, fin de periodo y tipo) se RECLAMA antes de enviar, y se borra si
// Resend rechaza el correo para que la corrida de manana lo intente otra vez.
// Si el proceso muere entre el reclamo y el envio ese correo no sale: es
// preferible a mandarlo dos veces.

import type { createAdminClient } from '@/lib/supabase-admin'
import { avisoQueToca, DIAS_AVISO, fechaDeCobro } from '@/lib/avisosPlan'
import { cobroAutomaticoHabilitado } from '@/lib/frenoCobro'
import { precioDe, type Periodo } from '@/lib/planes'
import { fechaCalendario, restarDias } from '@/lib/suscripciones'
import { notificarPlanPorRenovar, notificarPlanPorVencer } from '@/lib/email/notificaciones'
import type { Plan } from '@/types'

type Admin = ReturnType<typeof createAdminClient>

const ETQ = 'cron/avisos'

export async function enviarAvisosPlan(
  admin: Admin,
  p: {
    hoy: string
    hayTiempo: () => boolean
    emailDelDueno: (usuarioId: string | null | undefined) => Promise<string | undefined>
  }
): Promise<{ enviados: number; fallidos: number }> {
  const r = { enviados: 0, fallidos: 0 }
  const { data: filas, error } = await admin
    .from('restaurantes')
    .select('id, plan, periodo_plan, plan_expira, plan_programado, cobro_automatico, usuario_id, fue_pago')
    .in('plan', ['basico', 'pro'])
    .is('plan_programado', null)
    .gt('plan_expira', p.hoy)
    .lte('plan_expira', restarDias(p.hoy, -DIAS_AVISO))
    .order('plan_expira', { ascending: true })
  if (error) {
    console.error(`[${ETQ}] lectura de planes por vencer fallo:`, error.message)
    r.fallidos++
    return r
  }
  if (!filas || filas.length === 0) return r

  for (const fila of filas) {
    if (!p.hayTiempo()) {
      console.error(`[${ETQ}] sin tiempo, el resto de los avisos sale manana`)
      break
    }
    try {
      await avisar(fila)
    } catch {
      console.error(`[${ETQ}] aviso lanzo restaurante=${fila.id}`)
      r.fallidos++
    }
  }
  console.info(`[${ETQ}] enviados=${r.enviados} fallidos=${r.fallidos}`)
  return r

  async function avisar(fila: NonNullable<typeof filas>[number]) {
    const restauranteId = fila.id as string
    // Sin saber si hay un cobro en curso no se manda nada.
    const { data: fuentes, error: errFuentes } = await admin
      .from('fuentes_pago')
      .select('estado, predeterminada, wompi_payment_source_id, ultimo_cobro_periodo')
      .eq('restaurante_id', restauranteId)
    if (errFuentes) {
      console.error(`[${ETQ}] lectura de fuentes fallo restaurante=${restauranteId}:`, errFuentes.message)
      r.fallidos++
      return
    }
    const tipo = avisoQueToca(
      {
        plan: fila.plan as string | null,
        periodo_plan: fila.periodo_plan as string | null,
        plan_expira: fila.plan_expira as string | null,
        plan_programado: fila.plan_programado as string | null,
        cobro_automatico: fila.cobro_automatico as boolean | null,
        hayFuenteCobrable: (fuentes ?? []).some(
          (f) => f.estado === 'AVAILABLE' && f.predeterminada === true && typeof f.wompi_payment_source_id === 'number'
        ),
        periodosReclamados: (fuentes ?? []).map((f) => f.ultimo_cobro_periodo as string | null),
      },
      p.hoy,
      cobroAutomaticoHabilitado(restauranteId)
    )
    if (!tipo) return

    const periodoFin = fechaCalendario(fila.plan_expira as string)
    const { data: reclamo, error: errReclamo } = await admin
      .from('avisos_plan')
      .insert({ restaurante_id: restauranteId, periodo_fin: periodoFin, tipo })
      .select('id')
    if (errReclamo) {
      // 23505: ya se mando en este periodo. Es lo normal desde el segundo dia.
      if (errReclamo.code === '23505') return
      console.error(`[${ETQ}] reclamo del aviso fallo restaurante=${restauranteId}:`, errReclamo.message)
      r.fallidos++
      return
    }

    try {
      const to = await p.emailDelDueno(fila.usuario_id as string | null)
      if (!to) throw new Error('sin destinatario')
      if (tipo === 'vence') {
        await notificarPlanPorVencer({
          to,
          plan: fila.plan as string,
          planExpira: periodoFin,
          conGracia: fila.fue_pago === true,
        })
      } else {
        await notificarPlanPorRenovar({
          to,
          plan: fila.plan as string,
          fechaCobro: fechaDeCobro(periodoFin),
          monto: precioDe(fila.plan as Plan, fila.periodo_plan as Periodo),
        })
      }
      r.enviados++
    } catch {
      console.error(`[${ETQ}] aviso no enviado, se suelta para manana restaurante=${restauranteId} tipo=${tipo}`)
      r.fallidos++
      const id = reclamo?.[0]?.id as string | undefined
      if (!id) return
      const { error: errSoltar } = await admin.from('avisos_plan').delete().eq('id', id)
      if (errSoltar) console.error(`[${ETQ}] soltar el aviso fallo restaurante=${restauranteId}:`, errSoltar.message)
    }
  }
}
