import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('./sender', () => ({ enviarEmail: vi.fn() }))

import { enviarAlertaPagoSinAplicar } from './alertaPago'
import { enviarEmail } from './sender'
import type { PagoSinAplicar } from './templates/pagoSinAplicar'
import { alertaRevision } from './templates/alertaRevision'

const PAGO: PagoSinAplicar = {
  motivo: 'monto', txId: '1-2-3', referencia: 'sub_r1_pro_mensual_1', restauranteId: 'r1',
  centavosRecibidos: 1500000, monedaRecibida: 'COP', centavosEsperados: 2900000,
}

beforeEach(() => {
  vi.stubEnv('ALERTAS_EMAIL', ' alertas@example.com\n')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(enviarEmail).mockReset().mockResolvedValue({ data: { id: 'm' }, error: null } as never)
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('enviarAlertaPagoSinAplicar', () => {
  it('manda id, referencia y montos, con clave de idempotencia por transaccion', async () => {
    expect(await enviarAlertaPagoSinAplicar(PAGO, 't')).toBe(true)
    const c = vi.mocked(enviarEmail).mock.calls[0][0]
    expect(c.to).toBe('alertas@example.com')
    expect(c.idempotencyKey).toBe('pago-sin-aplicar/1-2-3')
    for (const cuerpo of [c.text, c.html]) {
      expect(cuerpo).toContain('Transacción: 1-2-3')
      expect(cuerpo).toContain('Referencia: sub_r1_pro_mensual_1')
      expect(cuerpo).toContain('Monto recibido: $15.000 COP')
      expect(cuerpo).toContain('Monto esperado: $29.000 COP')
    }
  })

  it('el mismo pago por otro camino produce un correo identico', async () => {
    await enviarAlertaPagoSinAplicar(PAGO, 'wompi/eventos')
    await enviarAlertaPagoSinAplicar(PAGO, 'wompi/confirmar-pago')
    const [a, b] = vi.mocked(enviarEmail).mock.calls
    expect(a).toEqual(b)
  })

  it('sin ALERTAS_EMAIL, con error de Resend o si lanza: false', async () => {
    vi.mocked(enviarEmail).mockResolvedValueOnce({ data: null, error: { name: 'application_error' } } as never)
    expect(await enviarAlertaPagoSinAplicar(PAGO, 't')).toBe(false)
    vi.mocked(enviarEmail).mockRejectedValueOnce(new Error('red'))
    expect(await enviarAlertaPagoSinAplicar(PAGO, 't')).toBe(false)
    vi.stubEnv('ALERTAS_EMAIL', '')
    expect(await enviarAlertaPagoSinAplicar(PAGO, 't')).toBe(false)
  })

  it('clave ya usada con otro contenido: la alerta ya habia salido', async () => {
    vi.mocked(enviarEmail).mockResolvedValueOnce({ data: null, error: { name: 'invalid_idempotent_request' } } as never)
    expect(await enviarAlertaPagoSinAplicar(PAGO, 't')).toBe(true)
  })
})

it('la alerta del cron lleva el monto solo si la fila lo trae', () => {
  const fila = { restauranteId: 'r1', motivo: 'x', referencia: null, txId: null }
  expect(alertaRevision([{ ...fila, monto: '$15.000 COP' }]).text).toContain('monto=$15.000 COP')
  expect(alertaRevision([fila]).text).not.toContain('monto=')
})
