import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase-admin', () => ({ createAdminClient: vi.fn() }))
vi.mock('@/lib/pagos/aplicarTransaccion', () => ({
  aplicarTransaccionAprobada: vi.fn(async () => ({ tipo: 'duplicado' })),
}))

import { POST } from './route'
import { createAdminClient } from '@/lib/supabase-admin'
import { aplicarTransaccionAprobada } from '@/lib/pagos/aplicarTransaccion'
import { calcularChecksumEvento, type WompiEvento } from '@/lib/wompi'
import { fakeSupabase, ERROR_DB } from '@/test/fakeSupabase'

const SECRETO = 'prod_events_abc'
const PAGO: WompiEvento['data'] = {
  transaction: { id: '1-2-3', status: 'APPROVED', reference: 'sub_r1_pro_mensual_1', amount_in_cents: 1 },
}

function enviar(environment: unknown, data = PAGO, secreto = SECRETO) {
  const prop = data?.transaction ? 'transaction.id' : 'nequi_token.id'
  const evento = { event: 'x', data, timestamp: 1, environment, signature: { properties: [prop] } } as WompiEvento
  return POST(new Request('https://x.test/api', {
    method: 'POST',
    headers: { 'x-event-checksum': calcularChecksumEvento(evento, secreto) },
    body: JSON.stringify(evento),
  }))
}

beforeEach(() => {
  vi.stubEnv('WOMPI_EVENTS_SECRET', SECRETO)
  vi.stubEnv('WOMPI_PRIVATE_KEY', 'prv_prod_a')
  vi.stubEnv('NEXT_PUBLIC_WOMPI_PUBLIC_KEY', 'pub_prod_b')
  vi.stubEnv('WOMPI_API_URL', '')
  for (const m of ['error', 'info'] as const) vi.spyOn(console, m).mockImplementation(() => {})
  vi.mocked(aplicarTransaccionAprobada).mockClear()
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('entorno del evento (N6)', () => {
  it.each(['prod', 'production'])('%s se acepta con llaves de produccion', async (env) => {
    expect((await enviar(env)).status).toBe(200)
    expect(aplicarTransaccionAprobada).toHaveBeenCalledTimes(1)
  })
  it.each(['test', 'otro', undefined])('%s responde 500 y no aplica nada', async (env) => {
    expect((await enviar(env)).status).toBe(500)
    expect(aplicarTransaccionAprobada).not.toHaveBeenCalled()
  })
  it('production con llaves de prueba: 500', async () => {
    vi.stubEnv('WOMPI_PRIVATE_KEY', 'prv_test_a')
    vi.stubEnv('NEXT_PUBLIC_WOMPI_PUBLIC_KEY', 'pub_test_b')
    expect((await enviar('production')).status).toBe(500)
  })
})

describe('secreto de eventos (N8)', () => {
  it('con un salto de linea pegado la firma valida', async () => {
    vi.stubEnv('WOMPI_EVENTS_SECRET', ` ${SECRETO}\n`)
    expect((await enviar('prod')).status).toBe(200)
  })
  it('solo espacios es como si faltara: 500', async () => {
    vi.stubEnv('WOMPI_EVENTS_SECRET', '  \n')
    expect((await enviar('prod')).status).toBe(500)
  })
  it('firma con otro secreto: 401', async () => {
    expect((await enviar('prod', PAGO, 'otro')).status).toBe(401)
  })
})

describe('Nequi aprobado y el email del dueno', () => {
  const nequi = async (getUserById: Parameters<typeof fakeSupabase>[1]) => {
    const { cliente, ops } = fakeSupabase((op) => op.tabla === 'restaurantes'
      ? { data: { usuario_id: 'u1' }, error: null }
      : { data: { id: 'f1', restaurante_id: 'r1', estado: 'PENDING' }, error: null }, getUserById)
    vi.mocked(createAdminClient).mockReturnValue(cliente)
    const res = await enviar('prod', { nequi_token: { id: 't1', status: 'APPROVED' } })
    return { status: res.status, estados: ops.filter((o) => o.tipo === 'update').map((o) => o.valores?.estado) }
  }

  it('la lectura falla o lanza: 500, la fuente NO pasa a ERROR', async () => {
    const falla = async () => ({ data: { user: null }, error: { message: 'caido', status: 503, code: undefined } })
    expect(await nequi(falla)).toEqual({ status: 500, estados: [] })
    expect(await nequi(async () => { throw new TypeError('red') })).toEqual({ status: 500, estados: [] })
  })
  it('el usuario no existe: ERROR y 200', async () => {
    const noExiste = async () => ({ data: { user: null }, error: { message: 'x', status: 404, code: 'user_not_found' } })
    expect(await nequi(noExiste)).toEqual({ status: 200, estados: ['ERROR'] })
  })
})

it.each([
  ['la lectura de la fuente falla: 500', ERROR_DB, 500],
  ['el token no es nuestro: 200', { data: null, error: null }, 200],
])('Nequi: %s, sin escrituras', async (_n, respuesta, status) => {
  const { cliente, ops } = fakeSupabase(() => respuesta)
  vi.mocked(createAdminClient).mockReturnValue(cliente)
  expect((await enviar('prod', { nequi_token: { id: 't1', status: 'APPROVED' } })).status).toBe(status)
  expect(ops.map((o) => `${o.tabla}:${o.tipo}`)).toEqual(['fuentes_pago:select'])
})

it('Nequi aprobado y el restaurante no se puede leer: 500, la fuente NO pasa a ERROR', async () => {
  const { cliente, ops } = fakeSupabase((op) =>
    op.tabla === 'restaurantes' ? ERROR_DB : { data: { id: 'f1', restaurante_id: 'r1', estado: 'PENDING' }, error: null }
  )
  vi.mocked(createAdminClient).mockReturnValue(cliente)
  expect((await enviar('prod', { nequi_token: { id: 't1', status: 'APPROVED' } })).status).toBe(500)
  expect(ops.some((o) => o.tipo === 'update')).toBe(false)
})
