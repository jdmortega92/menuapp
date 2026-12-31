import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase-server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/supabase-admin', () => ({ createAdminClient: vi.fn() }))

import { POST } from './route'
import { createClient } from '@/lib/supabase-server'
import { createAdminClient } from '@/lib/supabase-admin'
import { ERROR_DB, fakeSupabase, type Op } from '@/test/fakeSupabase'

let admin: { cliente: never; ops: Op[] }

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
  admin = fakeSupabase(() => ({ data: null, error: null }))
  vi.mocked(createAdminClient).mockReturnValue(admin.cliente)
})

describe('registro del intento (CIERRE 9)', () => {
  it('anota el intento antes de entregar la URL', async () => {
    const res = await pagar()
    const { reference } = await res.json()
    expect(admin.ops.map((o) => o.tipo)).toEqual(['select', 'insert'])
    expect(admin.ops[1]).toMatchObject({
      tabla: 'intentos_pago', tipo: 'insert',
      valores: { referencia: reference, restaurante_id: 'r1', plan: 'pro', periodo: 'mensual' },
    })
  })

  it('diez en una hora: 429, sin anotar otro', async () => {
    const lleno = fakeSupabase(() => ({ data: Array.from({ length: 10 }, (_, i) => ({ id: `i${i}` })), error: null }))
    vi.mocked(createAdminClient).mockReturnValue(lleno.cliente)
    const res = await pagar()
    expect(res.status).toBe(429)
    expect(await res.json()).not.toHaveProperty('url')
    expect(lleno.ops.some((o) => o.tipo === 'insert')).toBe(false)
  })

  it('si no se puede anotar no hay URL', async () => {
    vi.mocked(createAdminClient).mockReturnValue(fakeSupabase(() => ERROR_DB).cliente)
    const res = await pagar()
    expect(res.status).toBe(500)
    expect(await res.json()).not.toHaveProperty('url')
  })

  it('si el cron reclamo el periodo mientras se anotaba: 409, sin URL', async () => {
    let lecturas = 0
    const { cliente } = fakeSupabase((op) => {
      if (op.tabla === 'restaurantes') {
        return { data: { id: 'r1', plan: 'pro', periodo_plan: 'mensual', plan_expira: '2099-01-10' }, error: null }
      }
      return { data: ++lecturas === 1 ? [] : [{ ultimo_cobro_estado: 'INICIADO', ultimo_cobro_periodo: '2099-01-10' }], error: null }
    })
    vi.mocked(createClient).mockResolvedValue(cliente)
    const res = await pagar()
    expect(res.status).toBe(409)
    expect(await res.json()).not.toHaveProperty('url')
  })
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
