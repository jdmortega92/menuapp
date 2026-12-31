import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase-server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/supabase-admin', () => ({ createAdminClient: vi.fn() }))
vi.mock('@/lib/cuenta/completarBorrado', () => ({ completarBorrado: vi.fn(async () => 'terminado') }))

import { POST } from './route'
import { createClient } from '@/lib/supabase-server'
import { createAdminClient } from '@/lib/supabase-admin'
import { completarBorrado } from '@/lib/cuenta/completarBorrado'
import { CONTACTO_EMAIL } from '@/lib/contacto'
import { fakeSupabase, ERROR_DB, type Respuesta } from '@/test/fakeSupabase'

function montar(p: { rest?: Respuesta; rpc?: Respuesta; usuario?: unknown; intentos?: Respuesta } = {}) {
  const sesion = { auth: { getUser: async () => ({ data: { user: 'usuario' in p ? p.usuario : { id: 'u1', email: 'dueno@example.com' } } }) } }
  vi.mocked(createClient).mockResolvedValue(sesion as never)
  const rpc = vi.fn(async () => p.rpc ?? { data: 'eliminado', error: null })
  const { cliente } = fakeSupabase(
    (op) => op.tabla === 'intentos_pago' ? (p.intentos ?? { data: [], error: null }) : (p.rest ?? { data: { id: 'r1' }, error: null }),
    undefined, { rpc }
  )
  vi.mocked(createAdminClient).mockReturnValue(cliente)
  return rpc
}
const pedir = (body: unknown = { confirmacion: 'ELIMINAR', restauranteId: 'r1' }) =>
  POST(new Request('https://x.test/api', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }))

beforeEach(() => {
  for (const m of ['error', 'info'] as const) vi.spyOn(console, m).mockImplementation(() => {})
  vi.mocked(completarBorrado).mockReset().mockResolvedValue('terminado')
})
afterEach(() => vi.restoreAllMocks())

describe('eliminar cuenta', () => {
  it('borra con la identidad de la sesion, nunca la del body', async () => {
    const rpc = montar()
    const res = await pedir({ confirmacion: 'ELIMINAR', restauranteId: 'r1', usuario_id: 'otro', email: 'otro@example.com' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, usuarioConservado: false })
    expect(rpc).toHaveBeenCalledWith('eliminar_restaurante_con_archivo', { p_usuario_id: 'u1', p_email: 'dueno@example.com' })
    expect(completarBorrado).toHaveBeenCalledWith(expect.anything(), 'u1', 'cuenta/eliminar')
  })

  it.each([['no json', '{'], ['null', null], ['sin confirmar', { restauranteId: 'r1' }], ['sin id', { confirmacion: 'ELIMINAR' }]])(
    '400: %s', async (_n, body) => {
      const rpc = montar()
      expect((await pedir(body)).status).toBe(400)
      expect(rpc).not.toHaveBeenCalled()
      expect(completarBorrado).not.toHaveBeenCalled()
    })

  it('401 sin sesion', async () => {
    const rpc = montar({ usuario: null })
    expect((await pedir()).status).toBe(401)
    expect(rpc).not.toHaveBeenCalled()
  })

  it.each([['cobro_iniciado', 'en proceso'], ['cobro_revision', CONTACTO_EMAIL]])(
    '409 con %s: ni fotos ni usuario', async (data, texto) => {
      montar({ rpc: { data, error: null } })
      const res = await pedir()
      expect(res.status).toBe(409)
      expect((await res.json()).error).toContain(texto)
      expect(completarBorrado).not.toHaveBeenCalled()
    })

  it.each([
    ['falla la lectura', { rest: ERROR_DB }],
    ['falla la transaccion', { rpc: ERROR_DB }],
    ['resultado desconocido', { rpc: { data: 'otra cosa', error: null } }],
  ])('500 si %s: ni fotos ni usuario, nunca ok', async (_n, p) => {
    montar(p)
    const res = await pedir()
    expect(res.status).toBe(500)
    expect((await res.json()).ok).toBeUndefined()
    expect(completarBorrado).not.toHaveBeenCalled()
  })

  it.each([
    ['409 con un pago abierto hace menos de una hora', { data: [{ id: 'i1' }], error: null }, 409],
    ['500 si no se pueden leer los pagos', ERROR_DB, 500],
  ])('%s: no borra nada', async (_n, intentos, status) => {
    const rpc = montar({ intentos })
    expect((await pedir()).status).toBe(status)
    expect(rpc).not.toHaveBeenCalled()
    expect(completarBorrado).not.toHaveBeenCalled()
  })

  it('500 si faltaron fotos o usuario', async () => {
    montar()
    vi.mocked(completarBorrado).mockResolvedValue('incompleto')
    const res = await pedir()
    expect(res.status).toBe(500)
    expect((await res.json()).ok).toBeUndefined()
  })

  it('reintento sin restaurante: solo termina lo que falta', async () => {
    const rpc = montar({ rest: { data: null, error: null } })
    expect((await pedir()).status).toBe(200)
    expect(rpc).not.toHaveBeenCalled()
    expect(completarBorrado).toHaveBeenCalledTimes(1)
  })

  it('reintento viejo con un restaurante NUEVO: no lo borra', async () => {
    const rpc = montar({ rest: { data: { id: 'nuevo' }, error: null } })
    vi.mocked(completarBorrado).mockResolvedValue('usuario_conservado')
    expect(await (await pedir()).json()).toEqual({ ok: true, usuarioConservado: true })
    expect(rpc).not.toHaveBeenCalled()
  })
})
