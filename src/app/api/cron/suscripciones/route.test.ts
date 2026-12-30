import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase-admin', () => ({ createAdminClient: vi.fn() }))
vi.mock('@/lib/email/notificaciones', () => ({
  notificarPlanVencido: vi.fn(async () => ({})),
  notificarCambioAplicado: vi.fn(async () => ({})),
  notificarCobroFallido: vi.fn(async () => ({})),
}))
vi.mock('@/lib/email/alertaAdmin', () => ({ enviarAlertaRevision: vi.fn(async () => 'sin_filas') }))
vi.mock('@/lib/pagos/conciliarCobros', () => ({ conciliarCobros: vi.fn(async () => null) }))
vi.mock('@/lib/wompiApi', async (original) => ({
  ...(await original<typeof import('@/lib/wompiApi')>()),
  cobrarConFuente: vi.fn(async () => ({ ok: true, datos: { id: '1-2-3', status: 'PENDING' } })),
}))

import { GET, maxDuration } from './route'
import { DURACION_CRON_MS } from '@/lib/pagos/presupuestoCron'
import { createAdminClient } from '@/lib/supabase-admin'
import { conciliarCobros } from '@/lib/pagos/conciliarCobros'
import { cobrarConFuente } from '@/lib/wompiApi'
import { notificarPlanVencido } from '@/lib/email/notificaciones'
import { fakeSupabase, type Op } from '@/test/fakeSupabase'

const vencido = (cobro: boolean) => ({
  id: 'vencido', plan: 'pro', plan_expira: '2026-12-28', usuario_id: 'u1', cobro_automatico: cobro,
})
const porCobrar = (id: string, expira: string) => ({
  id, plan: 'basico', periodo_plan: 'mensual', plan_expira: expira, cobro_automatico: true, plan_programado: null, usuario_id: 'u1',
})

function montar(p: { vencidos?: unknown[]; candidatos?: { id: string }[]; actualizadas?: unknown[] }) {
  const { cliente, ops } = fakeSupabase((op: Op) => {
    if (op.tipo === 'update') return { data: p.actualizadas ?? [{ id: 'x' }], error: null }
    if (op.tipo === 'insert') return { data: null, error: null }
    if (op.tabla === 'restaurantes') {
      if (op.filtros.some((f) => f.startsWith('lt:plan_expira'))) return { data: p.vencidos ?? [], error: null }
      if (op.filtros.includes('eq:cobro_automatico|true')) return { data: p.candidatos ?? [], error: null }
      return { data: [], error: null }
    }
    if (op.filtros.some((f) => f.startsWith('in:'))) {
      return {
        data: (p.candidatos ?? []).map((c) => ({
          id: `fuente-${c.id}`, restaurante_id: c.id, estado: 'AVAILABLE', predeterminada: true,
          wompi_payment_source_id: 1, ultimo_cobro_periodo: null,
        })),
        error: null,
      }
    }
    return { data: { id: 'fuente-viva' }, error: null }
  })
  vi.mocked(createAdminClient).mockReturnValue(cliente)
  return ops
}
const correr = async () =>
  (await GET(new Request('https://x.test/api', { headers: { authorization: 'Bearer s' } }))).json()
/** La conciliacion se come `ms` de la corrida. */
const conciliacionTarda = (ms: number) =>
  vi.mocked(conciliarCobros).mockImplementationOnce(async () => {
    vi.setSystemTime(Date.now() + ms)
    return null as never
  })
const reclamos = (ops: Op[]) => ops.filter((o) => o.valores?.ultimo_cobro_estado === 'INICIADO')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-29T05:00:00.000Z')) // 00:00 COT del 29
  const env = {
    CRON_SECRET: 's', WOMPI_PRIVATE_KEY: 'prv_test_a', NEXT_PUBLIC_WOMPI_PUBLIC_KEY: 'pub_test_b',
    WOMPI_INTEGRITY_SECRET: 'test_integrity_c', WOMPI_EVENTS_SECRET: 'test_events_d', WOMPI_API_URL: '',
    NEXT_PUBLIC_COBRO_AUTOMATICO: 'true',
  }
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
  for (const m of ['error', 'info', 'warn'] as const) vi.spyOn(console, m).mockImplementation(() => {})
  vi.mocked(cobrarConFuente).mockClear()
  vi.mocked(notificarPlanVencido).mockClear()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('vencimiento apaga la renovacion (C-7)', () => {
  it('con el opt-in armado: lo apaga y deja REVOCADO con la fuente viva', async () => {
    const ops = montar({ vencidos: [vencido(true)] })
    expect((await correr()).expirados).toBe(1)
    expect(ops.find((o) => o.tipo === 'update')?.valores).toEqual({
      plan: 'gratis', cobro_automatico: false, cobro_automatico_desde: null,
    })
    const inserts = ops.filter((o) => o.tipo === 'insert')
    expect(inserts).toHaveLength(1)
    expect(inserts[0].tabla).toBe('consentimientos_pago')
    expect(inserts[0].valores).toMatchObject({
      restaurante_id: 'vencido', fuente_pago_id: 'fuente-viva', evento: 'REVOCADO', motivo: 'plan_vencido',
    })
    expect(notificarPlanVencido).toHaveBeenCalledTimes(1)
  })
  it('sin opt-in: sin REVOCADO', async () => {
    const ops = montar({ vencidos: [vencido(false)] })
    expect((await correr()).expirados).toBe(1)
    expect(ops.some((o) => o.tipo === 'insert')).toBe(false)
  })
  it('si la fila cambio en medio (pago): ni REVOCADO ni correo', async () => {
    const ops = montar({ vencidos: [vencido(true)], actualizadas: [] })
    expect((await correr()).expirados).toBe(0)
    expect(ops.some((o) => o.tipo === 'insert')).toBe(false)
    expect(notificarPlanVencido).not.toHaveBeenCalled()
  })
})

describe('gracia en el correo de vencimiento (CIERRE 8b-2)', () => {
  it('pago alguna vez: dice hasta cuando se ve todo', async () => {
    montar({ vencidos: [{ ...vencido(false), fue_pago: true }] })
    await correr()
    expect(notificarPlanVencido).toHaveBeenCalledWith(expect.objectContaining({ planAnterior: 'pro', graciaHasta: '2027-01-02' }))
  })
  it('nunca pago: sin fecha', async () => {
    montar({ vencidos: [{ ...vencido(false), fue_pago: false }] })
    await correr()
    expect(notificarPlanVencido).toHaveBeenCalledWith(expect.objectContaining({ graciaHasta: '' }))
  })
})

describe('tiempo de la corrida', () => {
  it('maxDuration es el mismo tiempo con el que se hacen las cuentas', () => {
    expect(maxDuration * 1000).toBe(DURACION_CRON_MS)
  })
  it('con tiempo: cobra, primero quien vence antes', async () => {
    const ops = montar({ candidatos: [porCobrar('b', '2026-12-31'), porCobrar('a', '2026-12-29')] })
    expect(await correr()).toMatchObject({ cobrosIniciados: 2, cobrosAplazados: 0 })
    expect(reclamos(ops).map((o) => o.filtros[0])).toEqual(['eq:id|fuente-a', 'eq:id|fuente-b'])
  })
  it('sin tiempo: expira igual, y el cobro no se reclama ni se manda', async () => {
    conciliacionTarda(250_000)
    const ops = montar({ vencidos: [vencido(false)], candidatos: [porCobrar('a', '2026-12-31')] })
    expect(await correr()).toMatchObject({ expirados: 1, cobrosIniciados: 0, cobrosAplazados: 1 })
    expect(reclamos(ops)).toEqual([])
    expect(cobrarConFuente).not.toHaveBeenCalled()
  })
})

describe('cuentas eliminadas (CIERRE 8)', () => {
  const VIEJO = '11111111-1111-4111-8111-111111111111'
  /** Un archivo con `pendientes` borrados a medias y `vencidas` filas por purgar. */
  function montarArchivo(p: { pendientes?: string[]; vencidas?: number; errorFotos?: boolean; nuevo?: boolean }) {
    const deleteUser = vi.fn(async () => ({ data: null, error: null }))
    const list = async () => (p.errorFotos ? { data: null, error: { message: 'red' } } : { data: [], error: null })
    const { cliente, ops } = fakeSupabase(
      (op: Op) => {
        if (op.tabla === 'restaurantes') {
          return { data: op.filtros.some((f) => f.startsWith('eq:usuario_id')) ? (p.nuevo ? { id: 'nuevo' } : null) : [], error: null }
        }
        if (op.tabla !== 'archivo_cuentas') return { data: [], error: null }
        if (op.tipo === 'delete') return { data: Array.from({ length: p.vencidas ?? 0 }, () => ({ id: 'x' })), error: null }
        if (op.tipo === 'update') return { data: null, error: null }
        if (op.filtros.some((f) => f.startsWith('lt:archivado_en'))) {
          return { data: (p.pendientes ?? []).map((usuario_id) => ({ usuario_id })), error: null }
        }
        return { data: [{ restaurante_id: VIEJO }], error: null }
      },
      undefined,
      { deleteUser, storage: { from: () => ({ list }) } }
    )
    vi.mocked(createAdminClient).mockReturnValue(cliente)
    const marcas = () => ops.filter((o) => o.tabla === 'archivo_cuentas' && o.tipo === 'update')
    return { ops, deleteUser, marcas }
  }

  it('termina lo que lleva mas de una hora a medias', async () => {
    const m = montarArchivo({ pendientes: ['u1'] })
    expect(await correr()).toMatchObject({ borradosTerminados: 1, fallidos: 0 })
    expect(m.ops.some((o) => o.filtros.includes('lt:archivado_en|2026-12-29T04:00:00.000Z'))).toBe(true)
    expect(m.deleteUser).toHaveBeenCalledWith('u1')
    expect(m.marcas()).toHaveLength(1)
  })
  it('con un restaurante nuevo: conserva el usuario y marca', async () => {
    const m = montarArchivo({ pendientes: ['u1'], nuevo: true })
    expect((await correr()).borradosTerminados).toBe(1)
    expect(m.deleteUser).not.toHaveBeenCalled()
    expect(m.marcas()).toHaveLength(1)
  })
  it('si fallan las fotos: cuenta como fallo y queda para manana', async () => {
    const m = montarArchivo({ pendientes: ['u1'], errorFotos: true })
    expect(await correr()).toMatchObject({ borradosTerminados: 0, fallidos: 1 })
    expect(m.deleteUser).not.toHaveBeenCalled()
    expect(m.marcas()).toEqual([])
  })
  it('purga solo lo vencido, y nunca una cuenta sin terminar', async () => {
    const m = montarArchivo({ vencidas: 3 })
    expect((await correr()).archivoPurgado).toBe(3)
    const borrados = m.ops.filter((o) => o.tipo === 'delete')
    expect(borrados).toHaveLength(1)
    expect(borrados[0]).toMatchObject({
      tabla: 'archivo_cuentas',
      filtros: ['lt:conservar_hasta|2026-12-29', 'or:tipo.neq.cuenta,terminado_en.not.is.null'],
    })
  })
  it('sin tiempo: no empieza ninguno', async () => {
    conciliacionTarda(250_000)
    const m = montarArchivo({ pendientes: ['u1'] })
    expect((await correr()).borradosTerminados).toBe(0)
    expect(m.deleteUser).not.toHaveBeenCalled()
  })
})

describe('no se cobra con credenciales mezcladas o el freno puesto', () => {
  it.each([
    ['WOMPI_INTEGRITY_SECRET', 'prod_integrity_c'],
    ['WOMPI_EVENTS_SECRET', 'prod_events_d'],
    ['NEXT_PUBLIC_COBRO_AUTOMATICO', 'false'],
  ])('%s=%s', async (variable, valor) => {
    vi.stubEnv(variable, valor)
    const ops = montar({ candidatos: [porCobrar('a', '2026-12-31')] })
    expect((await correr()).cobrosIniciados).toBe(0)
    expect(reclamos(ops)).toEqual([])
    expect(cobrarConFuente).not.toHaveBeenCalled()
  })
})
