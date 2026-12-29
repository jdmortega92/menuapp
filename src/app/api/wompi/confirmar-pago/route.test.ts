import { it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase-server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/wompiApi', () => ({ obtenerTransaccion: vi.fn() }))
vi.mock('@/lib/pagos/aplicarTransaccion', () => ({ aplicarTransaccionAprobada: vi.fn() }))

import { POST } from './route'
import { createClient } from '@/lib/supabase-server'
import { obtenerTransaccion } from '@/lib/wompiApi'
import { aplicarTransaccionAprobada } from '@/lib/pagos/aplicarTransaccion'
import type { ResultadoAplicar } from '@/lib/pagos/transaccion'
import { textoErrorConfirmacion } from '@/lib/retornoPago'
import { fakeSupabase } from '@/test/fakeSupabase'

const REST = 'c8a8c0d2-5887-4dd2-a37a-266fe4b856bf'
const SIN_APLICAR =
  'Recibimos tu pago, pero no pudimos activar tu plan. No pagues de nuevo: lo estamos revisando. Si necesitas ayuda, escríbenos a contacto@menuapp.com.co.'
const SIN_CONFIRMAR =
  'No pudimos confirmar tu pago todavía. Si ya pagaste, tu plan se actualizará en unos minutos.'

async function confirmar(resultado: ResultadoAplicar) {
  vi.mocked(createClient).mockResolvedValue(fakeSupabase(() => ({ data: { id: REST }, error: null })).cliente)
  vi.mocked(obtenerTransaccion).mockResolvedValue({
    ok: true,
    datos: { id: '1-2-3', status: 'APPROVED', reference: `sub_${REST}_pro_mensual_1` },
  } as never)
  vi.mocked(aplicarTransaccionAprobada).mockResolvedValue(resultado)
  const res = await POST(new Request('https://x.test/api', { method: 'POST', body: JSON.stringify({ id: '1-2-3' }) }))
  return res.json()
}

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

it.each<[ResultadoAplicar]>([[{ tipo: 'monto_invalido' }], [{ tipo: 'restaurante_inexistente' }]])(
  'aprobado sin aplicar %o: dice que no pague de nuevo', async (resultado) => {
    const r = await confirmar(resultado)
    expect(r).toEqual({ estado: 'error', sinAplicar: true })
    expect(textoErrorConfirmacion(r)).toBe(SIN_APLICAR)
  })

it.each<[ResultadoAplicar]>([
  [{ tipo: 'error' }], [{ tipo: 'referencia_invalida' }], [{ tipo: 'estado_cambio', motivo: 'x' }],
])('%o conserva respuesta y texto', async (resultado) => {
  const r = await confirmar(resultado)
  expect(r).toEqual({ estado: 'error' })
  expect(textoErrorConfirmacion(r)).toBe(SIN_CONFIRMAR)
})

it('conflicto sigue pendiente y duplicado sigue aprobado, sin la marca', async () => {
  expect(await confirmar({ tipo: 'conflicto' })).toEqual({ estado: 'pendiente' })
  const r = await confirmar({ tipo: 'duplicado' })
  expect(r.estado).toBe('aprobado')
  expect(r).not.toHaveProperty('sinAplicar')
})
