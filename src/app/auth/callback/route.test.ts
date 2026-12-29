import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }))
vi.mock('@supabase/ssr', () => ({ createServerClient: vi.fn() }))

import { GET } from './route'
import { createServerClient } from '@supabase/ssr'
import { fakeSupabase, ERROR_DB, type Respuesta } from '@/test/fakeSupabase'

/** A donde manda el callback segun lo que devuelva la lectura del restaurante. */
async function destino(restaurante: Respuesta) {
  const cliente = fakeSupabase(() => restaurante).cliente as { auth: Record<string, unknown> }
  cliente.auth.exchangeCodeForSession = async () => ({ error: null })
  vi.mocked(createServerClient).mockReturnValue(cliente as never)
  const res = await GET(new Request('https://x.test/auth/callback?code=abc'))
  return res.headers.get('location')
}

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => vi.restoreAllMocks())

describe('callback de Google (CIERRE 6b)', () => {
  it('con restaurante: panel', async () => {
    expect(await destino({ data: { id: 'r1' }, error: null })).toBe('https://x.test/dashboard')
  })
  it('lectura fallida: panel (que muestra el reintento), nunca registro', async () => {
    expect(await destino(ERROR_DB)).toBe('https://x.test/dashboard')
  })
  it('lectura correcta sin fila: registro', async () => {
    expect(await destino({ data: null, error: null })).toBe('https://x.test/registro?paso=2&google=1')
  })
})
