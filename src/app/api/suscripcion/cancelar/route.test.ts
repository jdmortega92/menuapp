import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase-server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/supabase-admin', () => ({ createAdminClient: vi.fn() }))

import { POST } from './route'
import { createClient } from '@/lib/supabase-server'
import { createAdminClient } from '@/lib/supabase-admin'
import { fakeSupabase } from '@/test/fakeSupabase'

const EXPIRA = '2099-12-31T00:00:00+00:00'

/** `enDb`: el plan_expira que tiene la fila cuando llega el UPDATE. */
function montar(leido: string | null, enDb: string | null) {
  const lectura = fakeSupabase(() => ({
    data: { id: 'r1', plan: 'pro', plan_expira: leido, plan_programado: null, cobro_automatico: true }, error: null,
  }))
  vi.mocked(createClient).mockResolvedValue(lectura.cliente)
  const filtro = enDb === null ? 'is:plan_expira|null' : `eq:plan_expira|${enDb}`
  const escritura = fakeSupabase((op) =>
    op.tipo === 'update' ? { data: op.filtros.includes(filtro) ? [{ id: 'r1' }] : [], error: null } : undefined
  )
  vi.mocked(createAdminClient).mockReturnValue(escritura.cliente)
  return escritura.ops
}
const cancelar = () => POST(new Request('https://x.test/api', { method: 'POST' }))

beforeEach(() => {
  for (const m of ['error', 'info'] as const) vi.spyOn(console, m).mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('cancelar (N3)', () => {
  it('nada cambio: agenda la bajada', async () => {
    montar(EXPIRA, EXPIRA)
    const res = await cancelar()
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, modo: 'programado', fecha: '2099-12-31' })
  })

  it('una renovacion movio plan_expira en medio: 409, sin REVOCADO', async () => {
    const ops = montar(EXPIRA, '2100-01-31T00:00:00+00:00')
    const res = await cancelar()
    expect(res.status).toBe(409)
    expect((await res.json()).error).toContain('cambió mientras la cancelabas')
    expect(ops.some((o) => o.tipo === 'insert')).toBe(false)
  })

  it('plan_expira null se compara con IS NULL', async () => {
    montar(null, null)
    expect(await (await cancelar()).json()).toMatchObject({ ok: true, modo: 'inmediato' })
    montar(null, EXPIRA)
    expect((await cancelar()).status).toBe(409)
  })
})
