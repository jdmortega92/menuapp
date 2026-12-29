import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cobrarConFuente, obtenerTransaccion, LIMITE_COBRO_MS, LIMITE_WOMPI_MS } from './wompiApi'
import { clasificarPost } from './pagos/cobroEstado'

// N7: ninguna peticion a Wompi espera para siempre, y un cobro sin respuesta es
// "desconocido", nunca "rechazado". Reloj falso: el test no espera de verdad.

const ID = '12147249-1792514092-65778'
const COBRO = { amountInCents: 100, reference: 'r', customerEmail: 'a@example.com', paymentSourceId: 1, signature: 's' }
let fetchMock: ReturnType<typeof vi.fn>

/** Se queda colgado hasta que se aborta, como el fetch real. */
const colgado = (signal: AbortSignal) =>
  new Promise<never>((_, mal) => signal.addEventListener('abort', () => mal(new DOMException('aborted', 'AbortError'))))

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv('WOMPI_PRIVATE_KEY', 'prv_test_a')
  vi.stubEnv('NEXT_PUBLIC_WOMPI_PUBLIC_KEY', 'pub_test_b')
  vi.stubEnv('WOMPI_API_URL', '')
  for (const m of ['error', 'info'] as const) vi.spyOn(console, m).mockImplementation(() => {})
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  expect(vi.getTimerCount()).toBe(0) // el temporizador siempre se limpia
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('limite de tiempo', () => {
  it('cobro que no contesta: status 0 al limite, clasificado desconocido', async () => {
    fetchMock.mockImplementation((_u: string, init: RequestInit) => colgado(init.signal!))
    let r: Awaited<ReturnType<typeof cobrarConFuente>> | undefined
    const p = cobrarConFuente(COBRO, 't').then((x) => { r = x })
    await vi.advanceTimersByTimeAsync(LIMITE_COBRO_MS - 1)
    expect(r).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    await p
    expect(r).toMatchObject({ ok: false, status: 0 })
    expect(clasificarPost(r!).tipo).toBe('desconocido')
  })

  it('cobro 201 cuyo cuerpo se cuelga: tambien desconocido', async () => {
    fetchMock.mockImplementation(async (_u: string, init: RequestInit) => ({
      ok: true, status: 201, json: () => colgado(init.signal!),
    }))
    const p = cobrarConFuente(COBRO, 't')
    await vi.advanceTimersByTimeAsync(LIMITE_COBRO_MS)
    expect(clasificarPost(await p).tipo).toBe('desconocido')
  })

  it('la consulta usa el limite corto', async () => {
    fetchMock.mockImplementation((_u: string, init: RequestInit) => colgado(init.signal!))
    const p = obtenerTransaccion(ID, 't')
    await vi.advanceTimersByTimeAsync(LIMITE_WOMPI_MS)
    expect(await p).toMatchObject({ ok: false, status: 0 })
  })

  it('un 2xx cortado por la red a mitad del cuerpo: status 0', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => { throw new TypeError('terminated') } })
    expect(await obtenerTransaccion(ID, 't')).toMatchObject({ ok: false, status: 0 })
  })

  it('un 422 sin cuerpo legible sigue siendo un rechazo', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 422, json: async () => { throw new TypeError('terminated') } })
    expect(clasificarPost(await cobrarConFuente(COBRO, 't')).tipo).toBe('rechazado')
  })
})

it('408 en un cobro es desconocido', () => {
  expect(clasificarPost({ ok: false, status: 408, mensaje: 'x' }).tipo).toBe('desconocido')
})
