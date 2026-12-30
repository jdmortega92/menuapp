import { describe, it, expect, vi, afterEach } from 'vitest'
import { pedirBorrado } from './pedirBorrado'

const responder = (status: number, body: unknown) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })))
afterEach(() => vi.unstubAllGlobals())

describe('pedirBorrado: "eliminada" solo con un ok explicito', () => {
  it.each([
    [200, { ok: true, usuarioConservado: false }, 'eliminada'],
    [200, { ok: true, usuarioConservado: true }, 'conservada'],
    [200, {}, 'sin_terminar'],
    [200, '<html>', 'sin_terminar'],
    [409, { error: 'Hay un cobro' }, 'rechazado'],
    [401, { error: 'No autenticado' }, 'sin_terminar'],
    [500, { error: 'x' }, 'sin_terminar'],
    [504, 'timeout', 'sin_terminar'],
  ])('%s %j -> %s', async (status, body, estado) => {
    responder(status, body)
    expect((await pedirBorrado('r1')).estado).toBe(estado)
  })

  it('red caida: sin terminar', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('red') }))
    expect((await pedirBorrado('r1')).estado).toBe('sin_terminar')
  })

  it('manda el restaurante que se confirmo', async () => {
    responder(200, { ok: true })
    await pedirBorrado('r1')
    expect(JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string)).toEqual({ confirmacion: 'ELIMINAR', restauranteId: 'r1' })
  })
})
