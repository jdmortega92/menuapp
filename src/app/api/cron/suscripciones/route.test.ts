import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase-admin', () => ({ createAdminClient: vi.fn() }))
vi.mock('@/lib/email/notificaciones', () => ({
  notificarPlanVencido: vi.fn(async () => ({})),
  notificarCambioAplicado: vi.fn(async () => ({})),
  notificarCobroFallido: vi.fn(async () => ({})),
  notificarPlanPorVencer: vi.fn(async () => ({})),
  notificarPlanPorRenovar: vi.fn(async () => ({})),
}))
vi.mock('@/lib/email/alertaAdmin', () => ({ enviarAlertaRevision: vi.fn(async () => 'sin_filas') }))
vi.mock('@/lib/pagos/conciliarCobros', () => ({ conciliarCobros: vi.fn(async () => null) }))
vi.mock('@/lib/wompiApi', async (original) => ({
  ...(await original<typeof import('@/lib/wompiApi')>()),
  cobrarConFuente: vi.fn(async () => ({ ok: true, datos: { id: '1-2-3', status: 'PENDING' } })),
  buscarTransaccionesPorReferencia: vi.fn(async () => ({ tipo: 'no_sirve', status: 404 })),
}))

import { GET, maxDuration } from './route'
import { DURACION_CRON_MS } from '@/lib/pagos/presupuestoCron'
import { createAdminClient } from '@/lib/supabase-admin'
import { conciliarCobros } from '@/lib/pagos/conciliarCobros'
import { buscarTransaccionesPorReferencia, cobrarConFuente } from '@/lib/wompiApi'
import { enviarAlertaRevision } from '@/lib/email/alertaAdmin'
import {
  notificarCobroFallido,
  notificarPlanPorRenovar,
  notificarPlanPorVencer,
  notificarPlanVencido,
} from '@/lib/email/notificaciones'
import { fakeSupabase, type Op } from '@/test/fakeSupabase'

const vencido = (cobro: boolean) => ({
  id: 'vencido', plan: 'pro', plan_expira: '2026-12-28', usuario_id: 'u1', cobro_automatico: cobro,
})
const porCobrar = (id: string, expira: string) => ({
  id, plan: 'basico', periodo_plan: 'mensual', plan_expira: expira, cobro_automatico: true, plan_programado: null, usuario_id: 'u1',
})

function montar(p: {
  vencidos?: unknown[]
  candidatos?: { id: string }[]
  actualizadas?: unknown[]
  /** Cobros INICIADO o REVISION de los vencidos. 'ERROR' = la lectura falla. */
  cobrosAbiertos?: unknown[] | 'ERROR'
  /** Filas de fuentes_pago ADEMAS de la viva de cada candidato. */
  otrasFuentes?: unknown[]
  /** Pagos manuales del restaurante, por numero de lectura (la ultima se repite). */
  intentos?: unknown[][]
  porVencer?: unknown[]
  /** Como queda el restaurante cuando se relee, ya reclamado el periodo. */
  releido?: Record<string, unknown>
  sinResolver?: unknown[]
}) {
  let lecturaIntentos = 0
  const { cliente, ops } = fakeSupabase((op: Op) => {
    if (op.tabla === 'intentos_pago') {
      if (op.tipo !== 'select' || !op.filtros.some((f) => f.startsWith('eq:restaurante_id'))) return { data: [], error: null }
      const lecturas = p.intentos ?? [[]]
      return { data: lecturas[Math.min(lecturaIntentos++, lecturas.length - 1)], error: null }
    }
    if (op.tipo === 'update') return { data: p.actualizadas ?? [{ id: 'x' }], error: null }
    if (op.tipo === 'insert') return { data: op.tabla === 'avisos_plan' ? [{ id: 'aviso' }] : null, error: null }
    if (op.tipo === 'delete') return { data: [], error: null }
    if (op.tabla === 'restaurantes' && op.filtros.some((f) => f.startsWith('gt:plan_expira'))) {
      return { data: p.porVencer ?? [], error: null }
    }
    if (op.tabla === 'fuentes_pago') {
      if (op.filtros.includes('eq:estado|PENDING')) return { data: [], error: null }
      if (op.filtros.includes('eq:ultimo_cobro_estado|REVISION')) return { data: p.sinResolver ?? [], error: null }
      if (op.filtros.some((f) => f.startsWith('in:ultimo_cobro_estado'))) {
        return p.cobrosAbiertos === 'ERROR'
          ? { data: null, error: { message: 'red' } }
          : { data: p.cobrosAbiertos ?? [], error: null }
      }
      if (op.filtros.length === 1 && op.filtros[0].startsWith('eq:restaurante_id')) {
        return { data: p.otrasFuentes ?? [], error: null }
      }
    }
    if (op.tabla === 'restaurantes') {
      const id = op.filtros.find((f) => f.startsWith('eq:id|'))?.slice(6)
      if (id) {
        const c = p.candidatos?.find((x) => x.id === id)
        return { data: c ? { ...c, ...p.releido } : null, error: null }
      }
      if (op.filtros.some((f) => f.startsWith('lt:plan_expira'))) return { data: p.vencidos ?? [], error: null }
      if (op.filtros.includes('eq:cobro_automatico|true')) return { data: p.candidatos ?? [], error: null }
      return { data: [], error: null }
    }
    if (op.filtros.some((f) => f.startsWith('in:'))) {
      return {
        data: [
          ...(p.otrasFuentes ?? []),
          ...(p.candidatos ?? []).map((c) => ({
            id: `fuente-${c.id}`, restaurante_id: c.id, tipo: 'NEQUI', estado: 'AVAILABLE', predeterminada: true,
            wompi_payment_source_id: 1, ultimo_cobro_periodo: null,
          })),
        ],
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
  for (const f of [enviarAlertaRevision, notificarCobroFallido, notificarPlanPorVencer, notificarPlanPorRenovar]) {
    vi.mocked(f as () => unknown).mockClear()
  }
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

describe('espera de un cobro sin resolver (CIERRE 9)', () => {
  const cobro = (estado: string, periodo = '2026-12-28') => ({
    id: 'f1', restaurante_id: 'vencido', ultimo_cobro_estado: estado, ultimo_cobro_periodo: periodo,
    ultimo_cobro_referencia: 'ref', ultimo_cobro_tx_id: '1-1-1',
  })
  const bajadas = (ops: Op[]) => ops.filter((o) => o.tabla === 'restaurantes' && o.tipo === 'update')

  it.each(['INICIADO', 'REVISION'])('%s del periodo vencido: el plan se sostiene', async (estado) => {
    const ops = montar({ vencidos: [vencido(true)], cobrosAbiertos: [cobro(estado)] })
    expect(await correr()).toMatchObject({ expirados: 0, enEspera: 1 })
    expect(bajadas(ops)).toEqual([])
    expect(notificarPlanVencido).not.toHaveBeenCalled()
  })
  it('de otro periodo no sostiene nada', async () => {
    montar({ vencidos: [vencido(true)], cobrosAbiertos: [cobro('REVISION', '2026-11-28')] })
    expect(await correr()).toMatchObject({ expirados: 1, enEspera: 0 })
  })
  it('E+7 todavia espera; E+8 vence, queda en REVISION y alerta con el id de la fila', async () => {
    vi.setSystemTime(new Date('2027-01-04T05:00:00.000Z'))
    montar({ vencidos: [vencido(false)], cobrosAbiertos: [cobro('INICIADO')] })
    expect(await correr()).toMatchObject({ expirados: 0, enEspera: 1 })

    vi.setSystemTime(new Date('2027-01-05T05:00:00.000Z'))
    const ops = montar({ vencidos: [vencido(false)], cobrosAbiertos: [cobro('INICIADO')] })
    expect(await correr()).toMatchObject({ expirados: 1, enEspera: 0 })
    expect(ops.some((o) => o.tabla === 'fuentes_pago' && o.valores?.ultimo_cobro_estado === 'REVISION')).toBe(true)
    const [filas] = vi.mocked(enviarAlertaRevision).mock.calls.at(-1)!
    expect(filas).toEqual([
      { restauranteId: 'vencido', fuenteId: 'f1', motivo: 'sin resolver en 7 dias, el plan vencio', referencia: 'ref', txId: '1-1-1' },
    ])
  })
  it('un pago manual de la ultima hora espera un dia, y solo la noche siguiente a E', async () => {
    const reciente = [[{ id: 'i1' }]]
    montar({ vencidos: [vencido(false)], intentos: reciente })
    expect(await correr()).toMatchObject({ expirados: 0, enEspera: 1 })
    montar({ vencidos: [{ ...vencido(false), plan_expira: '2026-12-27' }], intentos: reciente })
    expect(await correr()).toMatchObject({ expirados: 1, enEspera: 0 })
  })
  it('lo que sigue en REVISION se recuerda cada dia', async () => {
    montar({ sinResolver: [{ id: 'f9', restaurante_id: 'r9', ultimo_cobro_error: 'cambio agendado', ultimo_cobro_referencia: 'ref', ultimo_cobro_tx_id: null }] })
    await correr()
    expect(vi.mocked(enviarAlertaRevision).mock.calls.at(-1)![0]).toEqual([
      { restauranteId: 'r9', fuenteId: 'f9', motivo: 'sigue sin resolver (cambio agendado)', referencia: 'ref', txId: null },
    ])
  })
  it('si no se pueden leer los cobros no se baja a nadie', async () => {
    const ops = montar({ vencidos: [vencido(true)], cobrosAbiertos: 'ERROR' })
    const r = await correr()
    expect(r.expirados).toBe(0)
    expect(r.fallidos).toBeGreaterThan(0)
    expect(bajadas(ops)).toEqual([])
  })
})

describe('quien no se cobra hoy (CIERRE 9)', () => {
  const A = porCobrar('a', '2026-12-31')
  const intento = (estado: string, haceMin: number) => ({
    id: 'i1', estado, creado_en: new Date(Date.parse('2026-12-29T05:00:00.000Z') - haceMin * 60_000).toISOString(),
  })
  it('periodo reclamado en una fila ya quitada (VOIDED)', async () => {
    const ops = montar({
      candidatos: [A],
      otrasFuentes: [{ id: 'vieja', restaurante_id: 'a', estado: 'VOIDED', predeterminada: false, ultimo_cobro_periodo: '2026-12-31', ultimo_cobro_estado: 'FALLIDO' }],
    })
    expect((await correr()).cobrosIniciados).toBe(0)
    expect(reclamos(ops)).toEqual([])
    expect(cobrarConFuente).not.toHaveBeenCalled()
  })
  it.each([
    ['uno de hace 30 minutos, aunque ya este rechazado', intento('RECHAZADO', 30)],
    ['uno abierto que no se comprobo', intento('ABIERTO', 120)],
  ])('pago manual: %s', async (_n, i) => {
    const ops = montar({ candidatos: [A], intentos: [[i]] })
    expect(await correr()).toMatchObject({ cobrosIniciados: 0, cobrosAplazados: 1 })
    expect(reclamos(ops)).toEqual([])
    expect(cobrarConFuente).not.toHaveBeenCalled()
  })
  it('pago manual que aparece despues del reclamo: se suelta y no se cobra', async () => {
    const ops = montar({ candidatos: [A], intentos: [[], [intento('ABIERTO', 0)]] })
    expect(await correr()).toMatchObject({ cobrosIniciados: 0, cobrosAplazados: 1 })
    expect(cobrarConFuente).not.toHaveBeenCalled()
    const ultima = ops.filter((o) => o.tabla === 'fuentes_pago' && o.tipo === 'update').at(-1)
    expect(ultima?.valores).toMatchObject({ ultimo_cobro_periodo: null, ultimo_cobro_estado: null, ultimo_cobro_referencia: null })
  })
  it('uno abierto de hace 20 dias que nadie comprobo tambien frena', async () => {
    const ops = montar({ candidatos: [A], intentos: [[intento('ABIERTO', 20 * 24 * 60)]] })
    expect((await correr()).cobrosIniciados).toBe(0)
    const lectura = ops.find((o) => o.tabla === 'intentos_pago' && o.filtros.includes('eq:restaurante_id|a'))
    expect(lectura?.filtros).toContain('or:estado.eq.ABIERTO,creado_en.gte."2026-12-29T04:00:00.000Z"')
  })
  it.each([
    ['ya pago', { plan_expira: '2027-01-31' }],
    ['subio de plan', { plan: 'pro' }],
    ['cancelo', { plan_programado: 'gratis' }],
    ['apago la renovacion', { cobro_automatico: false }],
  ])('el restaurante cambio mientras se cobraba a otros (%s): se suelta y no se cobra', async (_n, releido) => {
    const ops = montar({ candidatos: [A], releido })
    expect(await correr()).toMatchObject({ cobrosIniciados: 0, cobrosAplazados: 1 })
    expect(cobrarConFuente).not.toHaveBeenCalled()
    expect(ops.filter((o) => o.tabla === 'fuentes_pago' && o.tipo === 'update').at(-1)?.valores)
      .toMatchObject({ ultimo_cobro_periodo: null, ultimo_cobro_estado: null })
  })
  it('uno viejo y cerrado no estorba, y Nequi va sin recurrente', async () => {
    montar({ candidatos: [A], intentos: [[intento('RECHAZADO', 120)]] })
    expect((await correr()).cobrosIniciados).toBe(1)
    expect(vi.mocked(cobrarConFuente).mock.calls[0][0]).toMatchObject({ recurrente: false })
  })
})

describe('422 por referencia repetida (CIERRE 9)', () => {
  const A = porCobrar('a', '2026-12-31')
  const repetida = () =>
    vi.mocked(cobrarConFuente).mockResolvedValueOnce({ ok: false, status: 422, mensaje: 'x', referenciaRepetida: true })
  it('sin encontrarla: REVISION, nunca FALLIDO ni correo', async () => {
    repetida()
    const ops = montar({ candidatos: [A] })
    expect(await correr()).toMatchObject({ cobrosFallidos: 0, cobrosRevision: 1 })
    expect(ops.some((o) => o.valores?.ultimo_cobro_estado === 'FALLIDO')).toBe(false)
    expect(notificarCobroFallido).not.toHaveBeenCalled()
  })
  it('si Wompi la encuentra: guarda su id y sigue INICIADO', async () => {
    repetida()
    vi.mocked(buscarTransaccionesPorReferencia).mockResolvedValueOnce({
      tipo: 'encontradas', transacciones: [{ id: '7-7-7', status: 'DECLINED' }, { id: '9-9-9', status: 'APPROVED' }],
    })
    const ops = montar({ candidatos: [A] })
    expect(await correr()).toMatchObject({ cobrosFallidos: 0, cobrosRevision: 0 })
    expect(ops.some((o) => o.valores?.ultimo_cobro_tx_id === '9-9-9')).toBe(true)
  })
})

describe('avisos antes de vencer (CIERRE 9)', () => {
  const fila = (cambios = {}) => ({ ...porCobrar('p', '2027-01-03'), cobro_automatico: false, fue_pago: true, ...cambios })
  const viva = { id: 'fp', restaurante_id: 'p', estado: 'AVAILABLE', predeterminada: true, wompi_payment_source_id: 1, ultimo_cobro_periodo: null }
  it('sin renovacion: reclama y manda el aviso', async () => {
    const ops = montar({ porVencer: [fila()] })
    expect((await correr()).avisosEnviados).toBe(1)
    expect(ops.find((o) => o.tabla === 'avisos_plan')?.valores).toEqual({ restaurante_id: 'p', periodo_fin: '2027-01-03', tipo: 'vence' })
    expect(notificarPlanPorVencer).toHaveBeenCalledWith(expect.objectContaining({ plan: 'basico', planExpira: '2027-01-03', conGracia: true }))
  })
  it('con renovacion: dice cuanto y desde cuando', async () => {
    montar({ porVencer: [fila({ cobro_automatico: true })], otrasFuentes: [viva] })
    expect((await correr()).avisosEnviados).toBe(1)
    expect(notificarPlanPorRenovar).toHaveBeenCalledWith(expect.objectContaining({ fechaCobro: '2026-12-31' }))
    expect(notificarPlanPorVencer).not.toHaveBeenCalled()
  })
  it('si Resend lo rechaza: suelta el reclamo y cuenta el fallo', async () => {
    vi.mocked(notificarPlanPorVencer).mockRejectedValueOnce(new Error('Resend'))
    const ops = montar({ porVencer: [fila()] })
    expect(await correr()).toMatchObject({ avisosEnviados: 0, correosFallidos: 1 })
    expect(ops.find((o) => o.tabla === 'avisos_plan' && o.tipo === 'delete')?.filtros).toEqual(['eq:id|aviso'])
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
    // CIERRE 9: el barrido de pagos manuales tambien borra, en su propia tabla.
    const borrados = m.ops.filter((o) => o.tipo === 'delete' && o.tabla !== 'intentos_pago')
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

describe('freno por restaurante (CIERRE 9)', () => {
  const UNO = 'c8a8c0d2-5887-4dd2-a37a-266fe4b856bf'
  const OTRO = '11111111-1111-4111-8111-111111111111'
  it('con un UUID solo se cobra a ese', async () => {
    vi.stubEnv('NEXT_PUBLIC_COBRO_AUTOMATICO', UNO)
    const ops = montar({ candidatos: [porCobrar(OTRO, '2026-12-29'), porCobrar(UNO, '2026-12-31')] })
    expect((await correr()).cobrosIniciados).toBe(1)
    expect(reclamos(ops).map((o) => o.filtros[0])).toEqual([`eq:id|fuente-${UNO}`])
    expect(cobrarConFuente).toHaveBeenCalledTimes(1)
  })
  it.each([[UNO, 'renueva'], [OTRO, 'vence']])('aviso con la renovacion encendida: %s recibe "%s"', async (id, tipo) => {
    vi.stubEnv('NEXT_PUBLIC_COBRO_AUTOMATICO', UNO)
    const ops = montar({
      porVencer: [{ ...porCobrar(id, '2027-01-03'), fue_pago: true }],
      otrasFuentes: [{ id: 'fp', restaurante_id: id, estado: 'AVAILABLE', predeterminada: true, wompi_payment_source_id: 1, ultimo_cobro_periodo: null }],
    })
    await correr()
    expect(ops.find((o) => o.tabla === 'avisos_plan')?.valores).toMatchObject({ restaurante_id: id, tipo })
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
