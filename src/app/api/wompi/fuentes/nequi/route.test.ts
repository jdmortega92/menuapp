import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase-server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/supabase-admin', () => ({ createAdminClient: vi.fn() }))
vi.mock('@/lib/wompiApi', () => ({
  credencialesListas: () => true,
  obtenerParAceptacion: vi.fn(async () => ({
    ok: true,
    datos: { politica: { contractId: 1, fileHash: 'a', permalink: 'p' }, datos: { contractId: 2, fileHash: 'b', permalink: 'q' } },
  })),
  crearTokenNequi: vi.fn(),
}))

import { POST } from './route'
import { createClient } from '@/lib/supabase-server'
import { createAdminClient } from '@/lib/supabase-admin'
import { crearTokenNequi } from '@/lib/wompiApi'
import { ERROR_DB, fakeSupabase, type Op } from '@/test/fakeSupabase'

const pedir = () =>
  POST(new Request('https://x.test/api', {
    method: 'POST', body: JSON.stringify({ telefono: '3001234567', aceptaReglamento: true, aceptaDatos: true }),
  }))
const filas = (n: number) => ({ data: Array.from({ length: n }, (_, i) => ({ id: `f${i}` })), error: null })

/** conteos: lo que devuelve cada conteo, en orden (antes y despues de reservar). */
function montar(p: { conteos: (number | 'ERROR')[]; vivas?: unknown[] | 'ERROR' }) {
  let n = 0
  const { cliente, ops } = fakeSupabase((op: Op) => {
    if (op.tabla !== 'fuentes_pago') return { data: null, error: null }
    if (op.tipo === 'insert') return { data: [{ id: 'nueva' }], error: null }
    if (op.tipo === 'update') return { data: [{ id: 'nueva' }], error: null }
    if (op.tipo === 'delete') return { data: null, error: null }
    if (op.filtros.some((f) => f.startsWith('in:estado'))) return p.vivas === 'ERROR' ? ERROR_DB : { data: p.vivas ?? [], error: null }
    const c = p.conteos[Math.min(n++, p.conteos.length - 1)]
    return c === 'ERROR' ? ERROR_DB : filas(c)
  })
  vi.mocked(createAdminClient).mockReturnValue(cliente)
  return ops
}
const de = (ops: Op[], tipo: Op['tipo']) => ops.filter((o) => o.tabla === 'fuentes_pago' && o.tipo === tipo)

beforeEach(() => {
  for (const m of ['error', 'info'] as const) vi.spyOn(console, m).mockImplementation(() => {})
  vi.mocked(createClient).mockResolvedValue(fakeSupabase(() => ({ data: { id: 'r1' }, error: null })).cliente)
  vi.mocked(crearTokenNequi).mockReset().mockResolvedValue({ ok: true, datos: { id: 'nequi_test_abc' } } as never)
})
afterEach(() => vi.restoreAllMocks())

describe('limite de solicitudes de Nequi (CIERRE 9)', () => {
  it('la quinta pasa: reserva la fila antes de llamar a Wompi y despues guarda el token', async () => {
    const ops = montar({ conteos: [4, 5] })
    vi.mocked(crearTokenNequi).mockImplementation(async () => {
      expect(de(ops, 'insert')).toHaveLength(1)
      return { ok: true, datos: { id: 'nequi_test_abc' } } as never
    })
    expect((await pedir()).status).toBe(200)
    expect(crearTokenNequi).toHaveBeenCalledTimes(1)
    expect(de(ops, 'update')[0].valores).toMatchObject({ wompi_token_id: 'nequi_test_abc' })
  })
  it('la sexta: 429 con mensaje, sin llamar a Wompi ni escribir', async () => {
    const ops = montar({ conteos: [5] })
    const res = await pedir()
    expect(res.status).toBe(429)
    expect((await res.json()).error).toContain('Espera una hora')
    expect(crearTokenNequi).not.toHaveBeenCalled()
    expect(de(ops, 'insert')).toEqual([])
  })
  it('varias a la vez: la que no cabe suelta su fila y no llama a Wompi', async () => {
    const ops = montar({ conteos: [4, 6] })
    expect((await pedir()).status).toBe(429)
    expect(crearTokenNequi).not.toHaveBeenCalled()
    expect(de(ops, 'delete')[0].filtros).toEqual(['eq:id|nueva'])
  })
  it.each<[string, Parameters<typeof montar>[0]]>([
    ['el primer conteo', { conteos: ['ERROR'] }],
    ['el segundo conteo', { conteos: [0, 'ERROR'] }],
    ['los metodos guardados', { conteos: [0], vivas: 'ERROR' }],
  ])('si no se puede leer %s: 500 y no se manda', async (_n, p) => {
    montar(p)
    expect((await pedir()).status).toBe(500)
    expect(crearTokenNequi).not.toHaveBeenCalled()
  })
  it('si Wompi falla: la fila queda VOIDED, asi que cuenta', async () => {
    const ops = montar({ conteos: [0, 1] })
    vi.mocked(crearTokenNequi).mockResolvedValue({ ok: false, status: 0, mensaje: 'red' })
    expect((await pedir()).status).toBe(503)
    expect(de(ops, 'update')[0].valores).toMatchObject({ estado: 'VOIDED' })
    expect(de(ops, 'delete')).toEqual([])
  })
})
