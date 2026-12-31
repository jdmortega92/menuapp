import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// CIERRE 9: pagos manuales sin cerrar, Nequi sin confirmar, avisos y correos.

vi.mock('@/lib/email/sender', () => ({ enviarEmail: vi.fn(async () => ({ data: { id: 'e' }, error: null })) }))
vi.mock('@/lib/wompiApi', async (original) => ({
  ...(await original<typeof import('@/lib/wompiApi')>()),
  consultarTokenNequi: vi.fn(),
  consultarFuente: vi.fn(),
  crearFuenteNequi: vi.fn(),
  obtenerParAceptacion: vi.fn(async () => ({ ok: true, datos: {} })),
}))

import { fakeSupabase, type Op } from '@/test/fakeSupabase'
import { enviarEmail } from '@/lib/email/sender'
import { consultarFuente, consultarTokenNequi, crearFuenteNequi } from '@/lib/wompiApi'
import { cobroSinResolver } from '@/lib/suscripciones'
import { avisoQueToca } from '@/lib/avisosPlan'
import { avisoRenueva, avisoVence } from '@/lib/email/templates/avisoPlan'
import { alertaRevision } from '@/lib/email/templates/alertaRevision'
import { cobroFallido } from '@/lib/email/templates/cobroFallido'
import { notificarPlanVencido } from '@/lib/email/notificaciones'
import { barrerIntentos, bloqueoPorIntentos } from './barridoIntentos'
import { revisarNequiPendientes } from './enrolarNequi'
import { fallarCobroAutomatico } from './cobroFallido'

const AHORA = new Date('2027-01-10T05:00:00.000Z')
const hace = (horas: number) => new Date(AHORA.getTime() - horas * 3_600_000).toISOString()

beforeEach(() => {
  vi.stubEnv('WOMPI_PRIVATE_KEY', 'prv_test_a')
  vi.stubEnv('NEXT_PUBLIC_WOMPI_PUBLIC_KEY', 'pub_test_b')
  vi.stubEnv('WOMPI_API_URL', '')
  for (const m of ['error', 'info', 'warn'] as const) vi.spyOn(console, m).mockImplementation(() => {})
  for (const f of [enviarEmail, consultarTokenNequi, consultarFuente, crearFuenteNequi]) {
    vi.mocked(f as () => unknown).mockClear()
  }
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('cobroSinResolver', () => {
  const E = '2026-12-31'
  const c = (estado: string, periodo = E) => ({ ultimo_cobro_estado: estado, ultimo_cobro_periodo: periodo })
  it('antes de E, en E y hasta E+7 espera; en E+8 no', () => {
    for (const hoy of ['2026-12-28', E, '2027-01-07']) expect(cobroSinResolver([c('INICIADO')], E, hoy)).toBe('INICIADO')
    expect(cobroSinResolver([c('REVISION')], E, '2027-01-08')).toBeNull()
  })
  it('REVISION gana; otro periodo, FALLIDO o APROBADO no cuentan', () => {
    expect(cobroSinResolver([c('INICIADO'), c('REVISION')], E, E)).toBe('REVISION')
    expect(cobroSinResolver([c('INICIADO', '2026-11-30'), c('FALLIDO'), c('APROBADO')], E, E)).toBeNull()
    expect(cobroSinResolver([c('INICIADO')], null, E)).toBeNull()
  })
})

describe('barrerIntentos', () => {
  const REF = 'sub_x_pro_mensual_1'
  const fila = (cambios = {}) => ({ id: 'i1', referencia: REF, restaurante_id: 'r1', tx_id: null, creado_en: hace(2), ...cambios })
  const montar = (filas: unknown[]) => fakeSupabase((op) => (op.tipo === 'select' ? { data: filas, error: null } : { data: [], error: null }))
  const cierres = (ops: Op[]) => ops.filter((o) => o.tipo === 'update' && o.valores?.estado).map((o) => o.valores?.estado)
  const tx = (id: string, status: string) => ({ id, status, reference: REF })
  const aplicado = async () => ({ tipo: 'aplicado' as const, plan: 'pro' as const, periodo: 'mensual' as const, planAnterior: null, planExpira: 'x' })

  it('un aprobado se relee por id y se aplica', async () => {
    const { cliente } = montar([fila()])
    const obtener = vi.fn(async () => ({ ok: true as const, datos: tx('1-1-1', 'APPROVED') }))
    const aplicar = vi.fn(aplicado)
    const { resumen, sinPagoVivo } = await barrerIntentos(cliente, {
      ahora: AHORA, obtener, aplicar, buscar: async () => ({ tipo: 'encontradas', transacciones: [tx('1-1-1', 'APPROVED')] }),
    })
    expect(obtener).toHaveBeenCalledWith('1-1-1', expect.any(String))
    expect(aplicar).toHaveBeenCalledWith(expect.objectContaining({ id: '1-1-1' }), 'intentos')
    expect(resumen.aplicados).toBe(1)
    expect(sinPagoVivo.has('i1')).toBe(true)
  })

  it('si el GET por id no confirma el aprobado, no se aplica', async () => {
    const { cliente } = montar([fila()])
    const aplicar = vi.fn(aplicado)
    const { sinPagoVivo } = await barrerIntentos(cliente, {
      ahora: AHORA, aplicar,
      obtener: async () => ({ ok: true, datos: { ...tx('1-1-1', 'APPROVED'), reference: 'otra' } }),
      buscar: async () => ({ tipo: 'encontradas', transacciones: [tx('1-1-1', 'APPROVED')] }),
    })
    expect(aplicar).not.toHaveBeenCalled()
    expect(sinPagoVivo.size).toBe(0)
  })

  it('abandonado: ni alerta ni cierre antes de 7 dias; despues VENCIDO', async () => {
    const nuevo = montar([fila()])
    const buscar = async () => ({ tipo: 'ninguna' as const })
    expect((await barrerIntentos(nuevo.cliente, { ahora: AHORA, buscar })).sinPagoVivo.has('i1')).toBe(true)
    expect(cierres(nuevo.ops)).toEqual([])
    const viejo = montar([fila({ creado_en: hace(24 * 8) })])
    await barrerIntentos(viejo.cliente, { ahora: AHORA, buscar })
    expect(cierres(viejo.ops)).toEqual(['VENCIDO'])
  })

  it('la busqueda no sirve: una sola consulta y un solo log, nada se cierra', async () => {
    const { cliente, ops } = montar([fila({ creado_en: hace(24 * 9) }), fila({ id: 'i2' }), fila({ id: 'i3' })])
    const buscar = vi.fn(async () => ({ tipo: 'no_sirve' as const, status: 404 }))
    const { resumen, sinPagoVivo } = await barrerIntentos(cliente, { ahora: AHORA, buscar })
    expect(buscar).toHaveBeenCalledTimes(1)
    expect(vi.mocked(console.error).mock.calls.filter((c) => String(c[0]).includes('no sirve'))).toHaveLength(1)
    expect(resumen.sinRespuesta).toBe(3)
    expect(sinPagoVivo.size).toBe(0)
    expect(cierres(ops)).toEqual([])
  })

  it('una rechazada conocida: solo cierra si la busqueda confirmo que no hay otra', async () => {
    const obtener = async () => ({ ok: true as const, datos: tx('1-1-1', 'DECLINED') })
    const casos = [
      { busca: { tipo: 'encontradas' as const, transacciones: [tx('1-1-1', 'DECLINED')] }, cierra: true },
      { busca: { tipo: 'no_sirve' as const, status: 404 }, cierra: false },
      // "ninguna" de una referencia que si tiene transaccion: la busqueda miente.
      { busca: { tipo: 'ninguna' as const }, cierra: false },
    ]
    for (const { busca, cierra } of casos) {
      const { cliente, ops } = montar([fila({ tx_id: '1-1-1' })])
      const { sinPagoVivo } = await barrerIntentos(cliente, { ahora: AHORA, obtener, buscar: async () => busca })
      expect(cierres(ops).includes('RECHAZADO')).toBe(cierra)
      expect(sinPagoVivo.has('i1')).toBe(cierra)
    }
  })

  it('rechazada y reintentada en el mismo checkout: aplica la aprobada', async () => {
    const { cliente } = montar([fila({ tx_id: '1-1-1' })])
    const aplicar = vi.fn(aplicado)
    await barrerIntentos(cliente, {
      ahora: AHORA, aplicar,
      obtener: async (id) => ({ ok: true, datos: tx(id, id === '1-1-1' ? 'DECLINED' : 'APPROVED') }),
      buscar: async () => ({ tipo: 'encontradas', transacciones: [tx('1-1-1', 'DECLINED'), tx('2-2-2', 'APPROVED')] }),
    })
    expect(aplicar).toHaveBeenCalledWith(expect.objectContaining({ id: '2-2-2' }), 'intentos')
  })

  it('PENDING: guarda el id, sigue abierto y no libera el cobro automatico', async () => {
    const { cliente, ops } = montar([fila()])
    const { sinPagoVivo } = await barrerIntentos(cliente, {
      ahora: AHORA, buscar: async () => ({ tipo: 'encontradas', transacciones: [tx('2-2-2', 'DECLINED'), tx('3-3-3', 'PENDING')] }),
    })
    expect(ops.filter((o) => o.tipo === 'update').at(-1)?.valores).toMatchObject({ tx_id: '3-3-3' })
    expect(cierres(ops)).toEqual([])
    expect(sinPagoVivo.size).toBe(0)
  })

  it('bloqueoPorIntentos', () => {
    const i = (estado: string, horas: number) => ({ id: 'i1', estado, creado_en: hace(horas) })
    const ms = AHORA.getTime()
    expect(bloqueoPorIntentos([i('RECHAZADO', 0.5)], new Set(['i1']), ms)).toBe('reciente')
    expect(bloqueoPorIntentos([i('ABIERTO', 3)], new Set(), ms)).toBe('abierto')
    expect(bloqueoPorIntentos([i('ABIERTO', 3)], new Set(['i1']), ms)).toBeNull()
    expect(bloqueoPorIntentos([i('APROBADO', 3)], new Set(), ms)).toBeNull()
  })
})

describe('Nequi sin confirmar', () => {
  const montar = (cambios = {}) =>
    fakeSupabase((op) => {
      if (op.tipo === 'update') return { data: [{ id: 'f1' }], error: null }
      if (op.tabla === 'restaurantes') return { data: { usuario_id: 'u1' }, error: null }
      return { data: [{ id: 'f1', restaurante_id: 'r1', wompi_token_id: 'nequi_test_abc', wompi_payment_source_id: null, created_at: hace(2), ...cambios }], error: null }
    })
  const escrito = (ops: Op[]) => ops.filter((o) => o.tipo === 'update').map((o) => o.valores)
  const token = (status: string) => vi.mocked(consultarTokenNequi).mockResolvedValueOnce({ ok: true, datos: { id: 't', status } })

  it('aprobado y Wompi da AVAILABLE: queda lista', async () => {
    token('APPROVED')
    vi.mocked(crearFuenteNequi).mockResolvedValueOnce({ ok: true, datos: { id: 7, status: 'AVAILABLE' } })
    const { cliente, ops } = montar()
    expect(await revisarNequiPendientes(cliente, { ahora: AHORA })).toMatchObject({ listas: 1 })
    expect(escrito(ops)).toEqual([expect.objectContaining({ estado: 'AVAILABLE', wompi_payment_source_id: 7 })])
  })
  it('aprobado pero la fuente sigue PENDING: guarda el id y NO la marca lista', async () => {
    token('APPROVED')
    vi.mocked(crearFuenteNequi).mockResolvedValueOnce({ ok: true, datos: { id: 7, status: 'PENDING' } })
    const { cliente, ops } = montar()
    expect(await revisarNequiPendientes(cliente, { ahora: AHORA })).toMatchObject({ listas: 0, pendientes: 1 })
    expect(escrito(ops)[0]).not.toHaveProperty('estado')
    expect(escrito(ops)[0]).toMatchObject({ wompi_payment_source_id: 7 })
  })
  it('con la fuente ya creada pregunta por ESA y no crea otra', async () => {
    vi.mocked(consultarFuente).mockResolvedValueOnce({ ok: true, datos: { id: 7, status: 'AVAILABLE' } })
    const { cliente } = montar({ wompi_payment_source_id: 7 })
    expect(await revisarNequiPendientes(cliente, { ahora: AHORA })).toMatchObject({ listas: 1 })
    expect(crearFuenteNequi).not.toHaveBeenCalled()
  })
  it('sin aprobar: espera, y pasadas 24 horas ERROR', async () => {
    token('PENDING')
    const reciente = montar()
    expect(await revisarNequiPendientes(reciente.cliente, { ahora: AHORA })).toMatchObject({ pendientes: 1, cerradas: 0 })
    expect(escrito(reciente.ops)).toEqual([])
    token('PENDING')
    const vieja = montar({ created_at: hace(25) })
    expect(await revisarNequiPendientes(vieja.cliente, { ahora: AHORA })).toMatchObject({ cerradas: 1 })
    expect(escrito(vieja.ops)).toEqual([expect.objectContaining({ estado: 'ERROR' })])
  })
})

describe('avisoQueToca', () => {
  const fila = (cambios = {}) => ({
    plan: 'pro', periodo_plan: 'mensual', plan_expira: '2027-01-15', plan_programado: null,
    cobro_automatico: true, hayFuenteCobrable: true, periodosReclamados: [], ...cambios,
  })
  const dias = ['2027-01-09', '2027-01-10', '2027-01-11', '2027-01-12', '2027-01-14', '2027-01-15']
  it('con renovacion real: solo E-5 y E-4', () => {
    expect(dias.map((d) => avisoQueToca(fila(), d, true))).toEqual([null, 'renueva', 'renueva', null, null, null])
  })
  it('con el freno puesto, sin opt-in o sin fuente: vence, de E-5 a E-1', () => {
    const esperado = [null, 'vence', 'vence', 'vence', 'vence', null]
    expect(dias.map((d) => avisoQueToca(fila(), d, false))).toEqual(esperado)
    expect(dias.map((d) => avisoQueToca(fila({ cobro_automatico: false }), d, true))).toEqual(esperado)
    expect(dias.map((d) => avisoQueToca(fila({ hayFuenteCobrable: false }), d, true))).toEqual(esperado)
  })
  it.each([
    ['gratis', { plan: 'gratis' }],
    ['sin vencimiento', { plan_expira: null }],
    ['cancelado', { plan_programado: 'gratis' }],
    ['periodo ya reclamado', { periodosReclamados: [null, '2027-01-15'] }],
  ])('nunca: %s', (_n, cambios) => {
    for (const d of dias) for (const freno of [true, false]) expect(avisoQueToca(fila(cambios), d, freno)).toBeNull()
  })
})

describe('correos', () => {
  it('avisoVence: el texto pedido, y sin prometer gracia a quien no la tiene', () => {
    const m = avisoVence({ plan: 'pro', planExpira: '2027-01-15', conGracia: true })
    expect(m.subject).toMatch(/^Tu plan Pro vence el 15 de enero/)
    expect(m.text).toContain('No se renueva automáticamente. Si no lo renuevas, tu cuenta pasa al plan Gratis: durante 5 días tus clientes seguirán viendo todos tus platos y después verán 1 categoría y 10 platos. No borramos nada: todo vuelve cuando actives tu plan.')
    expect(m.text).toContain('Renovar mi plan')
    expect(avisoVence({ plan: 'pro', planExpira: '2027-01-15', conGracia: false }).text).not.toContain('5 días')
  })
  it('avisoRenueva: monto y fecha del cobro', () => {
    const m = avisoRenueva({ plan: 'basico', fechaCobro: '2027-01-12', monto: 15000 })
    expect(m.subject).toBe('Tu plan Básico se renueva pronto')
    expect(m.text).toMatch(/A partir del 12 de enero.* cobraremos \$15\.000 a tu Nequi/)
  })
  it('la alerta trae el SQL con el id puesto', () => {
    const { text } = alertaRevision([{ restauranteId: 'r', fuenteId: 'f-1', motivo: 'm', referencia: 'ref', txId: '1-1-1' }])
    expect(text).toContain("SELECT public.resolver_cobro_revision('f-1', 'NO_COBRADO');")
    expect(text).toContain("SELECT public.resolver_cobro_revision('f-1', 'REEMBOLSADO');")
    expect(text).toContain('1-1-1')
  })
  it('cobroFallido no dice que sigue activo si el periodo ya termino', () => {
    const p = { plan: 'pro', monto: 1, planExpira: '2027-01-15' }
    expect(cobroFallido({ ...p, hoy: '2027-01-15' }).text).toContain('sigue activo hasta')
    expect(cobroFallido({ ...p, hoy: '2027-01-16' }).text).not.toContain('sigue activo')
  })
  it('Resend devuelve error: el envio lanza y el cobro fallido no cuenta como avisado', async () => {
    vi.mocked(enviarEmail).mockResolvedValue({ data: null, error: { name: 'validation_error', message: 'a@b.c' } } as never)
    await expect(
      notificarPlanVencido({ to: 'a@b.c', planAnterior: 'pro', graciaHasta: '', fuePago: false })
    ).rejects.toThrow('validation_error')
    const { cliente } = fakeSupabase(() => ({ data: [{ id: 'f1' }], error: null }))
    const r = await fallarCobroAutomatico(cliente, {
      fuenteId: 'f1', restauranteId: 'r1', periodoFacturado: '2027-01-15', destino: 'FALLIDO', motivo: 'x', etiqueta: 't',
      aviso: { plan: 'pro', periodo: 'mensual', destino: 'a@b.c' },
    })
    expect(r).toEqual({ marca: 'marcado', correo: 'fallo' })
  })
})

describe('un APPROVED que no se pudo aplicar, con la fila ya cerrada', () => {
  const correr = (fila: Record<string, unknown>) => {
    const { cliente, ops } = fakeSupabase((op) => {
      if (op.tipo === 'select') return { data: fila, error: null }
      return { data: op.filtros.some((f) => f.startsWith('or:')) ? [] : [{ id: 'f1' }], error: null }
    })
    return fallarCobroAutomatico(cliente, {
      fuenteId: 'f1', restauranteId: 'r1', periodoFacturado: '2027-01-15', destino: 'REVISION',
      motivo: 'estado cambio', etiqueta: 't', pagoAprobado: true,
    }).then((r) => ({ marca: r.marca, updates: ops.filter((o) => o.tipo === 'update').length }))
  }
  it('FALLIDO -> REVISION: es plata cobrada', async () => {
    expect(await correr({ ultimo_cobro_estado: 'FALLIDO', ultimo_cobro_error: 'webhook DECLINED' })).toEqual({ marca: 'marcado', updates: 2 })
  })
  it('el mismo motivo, o un reembolso ya resuelto, no se reabre', async () => {
    expect((await correr({ ultimo_cobro_estado: 'REVISION', ultimo_cobro_error: 'estado cambio' })).marca).toBe('ya_registrado')
    expect((await correr({ ultimo_cobro_estado: 'FALLIDO', ultimo_cobro_error: 'resuelto: REEMBOLSADO' })).marca).toBe('ya_registrado')
  })
})
