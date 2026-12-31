import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase-server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/supabase-admin', () => ({ createAdminClient: vi.fn() }))
vi.mock('@/lib/consentimientos', () => ({ registrarConsentimiento: vi.fn(async () => undefined) }))

import { POST } from './route'
import { createClient } from '@/lib/supabase-server'
import { createAdminClient } from '@/lib/supabase-admin'
import { fakeSupabase, type Op } from '@/test/fakeSupabase'

// CIERRE 9: el freno mira el restaurante de la sesion.
const MIO = 'c8a8c0d2-5887-4dd2-a37a-266fe4b856bf'
const OTRO = '11111111-1111-4111-8111-111111111111'
let ops: Op[] = []
const pedir = (activar: boolean) =>
  POST(new Request('https://x.test/api', { method: 'POST', body: JSON.stringify({ activar }) }))

beforeEach(() => {
  for (const m of ['error', 'info'] as const) vi.spyOn(console, m).mockImplementation(() => {})
  vi.mocked(createClient).mockResolvedValue(
    fakeSupabase(() => ({ data: { id: MIO, plan: 'pro', plan_programado: null }, error: null })).cliente
  )
  const admin = fakeSupabase((op) => ({ data: op.tipo === 'update' ? [{ id: MIO }] : { id: 'f1', estado: 'AVAILABLE' }, error: null }))
  ops = admin.ops
  vi.mocked(createAdminClient).mockReturnValue(admin.cliente)
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('encender la renovacion con el freno', () => {
  it.each([['true', 200], [MIO, 200], [OTRO, 409], ['', 409]])('valor "%s": %i', async (valor, status) => {
    vi.stubEnv('NEXT_PUBLIC_COBRO_AUTOMATICO', valor)
    expect((await pedir(true)).status).toBe(status)
    expect(ops.some((o) => o.tipo === 'update')).toBe(status === 200)
  })
  it('apagar nunca se bloquea', async () => {
    vi.stubEnv('NEXT_PUBLIC_COBRO_AUTOMATICO', OTRO)
    expect((await pedir(false)).status).toBe(200)
    expect(ops.find((o) => o.tipo === 'update')?.valores).toMatchObject({ cobro_automatico: false })
  })
})
