import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// La copia del menú se borra al eliminar la cuenta y al cambiar un plan (CIERRE 10).
// Sin esto un visitante vería el restaurante borrado, o el menú del plan anterior.
vi.mock('@/lib/copiaMenu', () => ({ soltarCopiaMenu: vi.fn() }))
vi.mock('@/lib/supabase-admin', () => ({ createAdminClient: vi.fn() }))
vi.mock('@/lib/supabase-server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'd@example.com' } } }) } }),
}))
vi.mock('@/lib/cuenta/completarBorrado', () => ({ completarBorrado: vi.fn(async () => 'terminado') }))
vi.mock('@/lib/email/notificaciones', () => ({
  notificarPlanVencido: vi.fn(async () => ({})), notificarCambioAplicado: vi.fn(async () => ({})),
  notificarCobroFallido: vi.fn(async () => ({})), notificarPlanPorVencer: vi.fn(async () => ({})),
  notificarPlanPorRenovar: vi.fn(async () => ({})), notificarPlanActivo: vi.fn(async () => ({})),
  notificarRenovacionCobrada: vi.fn(async () => ({})),
}))
vi.mock('@/lib/email/alertaAdmin', () => ({ enviarAlertaRevision: vi.fn(async () => 'sin_filas') }))
vi.mock('@/lib/pagos/conciliarCobros', () => ({ conciliarCobros: vi.fn(async () => null) }))

import { GET } from '@/app/api/cron/suscripciones/route'
import { POST } from '@/app/api/cuenta/eliminar/route'
import { soltarCopiaMenu } from '@/lib/copiaMenu'
import { aplicarTransaccionAprobada } from '@/lib/pagos/aplicarTransaccion'
import { centavosDe } from '@/lib/planes'
import { createAdminClient } from '@/lib/supabase-admin'
import { fakeSupabase, type Op } from '@/test/fakeSupabase'

const UUID = 'c8a8c0d2-5887-4dd2-a37a-266fe4b856bf'
const usar = (r: Parameters<typeof fakeSupabase>[0], rpc?: string) =>
  vi.mocked(createAdminClient).mockReturnValue(fakeSupabase(r, undefined, { rpc: vi.fn(async () => ({ data: rpc, error: null })) }).cliente)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-29T05:00:00.000Z'))
  vi.stubEnv('CRON_SECRET', 's')
  for (const m of ['error', 'info', 'warn'] as const) vi.spyOn(console, m).mockImplementation(() => {})
  vi.mocked(soltarCopiaMenu).mockClear()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('cuenta eliminada', () => {
  const borrar = async (resultado: string) => {
    usar((op) => ({ data: op.tabla === 'intentos_pago' ? [] : { id: 'r1', slug: 'casa' }, error: null }), resultado)
    await POST(new Request('https://x.test', { method: 'POST', body: JSON.stringify({ confirmacion: 'ELIMINAR', restauranteId: 'r1' }) }))
  }
  it('suelta la copia', async () => {
    await borrar('eliminado')
    expect(vi.mocked(soltarCopiaMenu).mock.calls).toEqual([['casa']])
  })
  it('si no se borró, la conserva', async () => {
    await borrar('cobro_iniciado')
    expect(soltarCopiaMenu).not.toHaveBeenCalled()
  })
})

describe('el cron cambia un plan', () => {
  const fila = { id: 'r1', slug: 'casa', plan: 'pro', usuario_id: 'u1', cobro_automatico: false, fue_pago: true }
  const correr = async (esLaLectura: (op: Op) => boolean, datos: object, actualizadas: unknown[]) => {
    usar((op) => {
      if (op.tipo === 'update') return { data: actualizadas, error: null }
      return { data: op.tabla === 'restaurantes' && esLaLectura(op) ? [{ ...fila, ...datos }] : [], error: null }
    })
    return (await GET(new Request('https://x.test', { headers: { authorization: 'Bearer s' } }))).json()
  }
  const casos: [string, (op: Op) => boolean, object, string][] = [
    ['bajada agendada', (op) => op.filtros.some(f => f.startsWith('lt:fecha_cambio_programado')), { plan_programado: 'basico', fecha_cambio_programado: '2026-12-28', plan_expira: '2027-01-20' }, 'aplicados'],
    ['vencimiento', (op) => op.filtros.some(f => f.startsWith('lt:plan_expira')), { plan_expira: '2026-12-28' }, 'expirados'],
  ]
  it.each(casos)('%s: suelta la copia solo si se aplicó', async (_n, lectura, datos, contador) => {
    expect(await correr(lectura, datos, [])).toMatchObject({ [contador]: 0 })
    expect(soltarCopiaMenu).not.toHaveBeenCalled()
    expect(await correr(lectura, datos, [{ id: 'r1' }])).toMatchObject({ [contador]: 1 })
    expect(vi.mocked(soltarCopiaMenu).mock.calls).toEqual([['casa']])
  })
})

it('un pago aplicado suelta la copia', async () => {
  usar((op) => ({ data: op.tabla === 'restaurantes' && op.tipo === 'select' ? { slug: 'casa', plan: 'gratis', periodo_plan: null, plan_expira: null, plan_programado: null, usuario_id: 'u1' } : [], error: null }), 'aplicado')
  await aplicarTransaccionAprobada({
    id: 't1', reference: `sub_${UUID}_pro_mensual_1792500527319`, amount_in_cents: centavosDe('pro', 'mensual'),
    currency: 'COP', status: 'APPROVED', payment_method_type: 'CARD',
  }, 'webhook')
  expect(vi.mocked(soltarCopiaMenu).mock.calls).toEqual([['casa']])
})
