import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase-server', () => ({ createClient: vi.fn() }))

import { POST } from './route'
import { createClient } from '@/lib/supabase-server'
import { fakeSupabase } from '@/test/fakeSupabase'

const pagar = () =>
  POST(new Request('https://x.test/api', { method: 'POST', body: JSON.stringify({ plan: 'pro', periodo: 'mensual' }) }))
let avisos: string[] = []

beforeEach(() => {
  vi.stubEnv('WOMPI_PRIVATE_KEY', 'prv_prod_VALOR')
  vi.stubEnv('NEXT_PUBLIC_WOMPI_PUBLIC_KEY', 'pub_prod_VALOR')
  vi.stubEnv('WOMPI_INTEGRITY_SECRET', 'prod_integrity_VALOR')
  vi.stubEnv('WOMPI_EVENTS_SECRET', 'prod_events_VALOR')
  vi.stubEnv('WOMPI_API_URL', '')
  avisos = []
  for (const m of ['error', 'info', 'warn'] as const) {
    vi.spyOn(console, m).mockImplementation((...a) => { avisos.push(a.join(' ')) })
  }
  const { cliente } = fakeSupabase((op) => op.tabla === 'restaurantes'
    ? { data: { id: 'r1', plan: 'gratis', periodo_plan: null, plan_expira: null }, error: null }
    : { data: [], error: null })
  vi.mocked(createClient).mockResolvedValue(cliente)
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('checkout y credenciales (N5)', () => {
  it('todas del mismo entorno: devuelve la URL', async () => {
    const res = await pagar()
    expect(res.status).toBe(200)
    expect((await res.json()).url).toContain('checkout.wompi.co')
  })

  it.each([
    ['WOMPI_PRIVATE_KEY', 'prv_test_VALOR'],
    ['NEXT_PUBLIC_WOMPI_PUBLIC_KEY', 'pub_test_VALOR'],
    ['WOMPI_INTEGRITY_SECRET', 'test_integrity_VALOR'],
    ['WOMPI_EVENTS_SECRET', 'test_events_VALOR'],
  ])('%s de otro entorno: 500, sin URL y sin valores en el log', async (variable, valor) => {
    vi.stubEnv(variable, valor)
    const res = await pagar()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Pasarela no configurada' })
    expect(avisos.join()).not.toContain('VALOR')
  })

  it('un prefijo desconocido solo avisa', async () => {
    vi.stubEnv('WOMPI_EVENTS_SECRET', 'VALOR')
    expect((await pagar()).status).toBe(200)
    expect(avisos.join()).toContain('WOMPI_EVENTS_SECRET')
    expect(avisos.join()).not.toContain('VALOR')
  })
})
