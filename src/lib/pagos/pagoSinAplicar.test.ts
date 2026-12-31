import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// CIERRE 6b: un APPROVED que no se puede aplicar alerta UNA vez; uno ya aplicado
// no alerta nunca; y una lectura fallida no es "no existe".
vi.mock('@/lib/supabase-admin', () => ({ createAdminClient: vi.fn() }))
vi.mock('@/lib/email/notificaciones', () => ({
  notificarPlanActivo: vi.fn(async () => ({})),
  notificarRenovacionCobrada: vi.fn(async () => ({})),
  notificarCobroFallido: vi.fn(async () => ({})),
}))
vi.mock('@/lib/email/alertaAdmin', () => ({ enviarAlertaRevision: vi.fn(async () => 'enviada') }))
vi.mock('@/lib/email/alertaPago', () => ({ enviarAlertaPagoSinAplicar: vi.fn(async () => true) }))

import { aplicarTransaccionAprobada } from './aplicarTransaccion'
import { respuestaWebhook } from './transaccion'
import { createAdminClient } from '@/lib/supabase-admin'
import { enviarAlertaPagoSinAplicar } from '@/lib/email/alertaPago'
import { enviarAlertaRevision } from '@/lib/email/alertaAdmin'
import { textoMonto } from '@/lib/email/templates/pagoSinAplicar'
import { centavosDe } from '@/lib/planes'
import { fakeSupabase, ERROR_DB, type Op, type Respuesta } from '@/test/fakeSupabase'

const REST = 'c8a8c0d2-5887-4dd2-a37a-266fe4b856bf'
const TX = '12147249-1792514092-65778'
const MANUAL = `sub_${REST}_basico_mensual_1792500527319`
const AUTO = `sub_${REST}_basico_mensual_auto2026-12-31`
const PRECIO = centavosDe('basico', 'mensual')
const FILA = { plan: 'basico', periodo_plan: 'mensual', plan_expira: '2026-12-31', plan_programado: null, usuario_id: 'u1' }

const tx = (cambios: Record<string, unknown> = {}) => ({
  id: TX, reference: MANUAL, status: 'APPROVED', amount_in_cents: PRECIO, currency: 'COP', ...cambios,
})

function montar(tablas: { facturas?: Respuesta; restaurantes?: Respuesta; marca?: Respuesta } = {}) {
  const doble = fakeSupabase((op: Op) => {
    if (op.tabla === 'facturas') return tablas.facturas ?? { data: null, error: null }
    if (op.tabla === 'restaurantes') return tablas.restaurantes ?? { data: FILA, error: null }
    if (op.tipo === 'update') return tablas.marca ?? { data: [{ id: 'f1' }], error: null }
    return { data: [{ id: 'f1' }], error: null }
  })
  vi.mocked(createAdminClient).mockReturnValue(doble.cliente)
  return doble.ops
}
const marcas = (ops: Op[]) => ops.filter((o) => o.tipo === 'update').map((o) => o.valores?.ultimo_cobro_estado)

beforeEach(() => {
  for (const m of ['error', 'info', 'warn'] as const) vi.spyOn(console, m).mockImplementation(() => {})
  vi.mocked(enviarAlertaPagoSinAplicar).mockClear().mockResolvedValue(true)
  vi.mocked(enviarAlertaRevision).mockClear()
})
afterEach(() => vi.restoreAllMocks())

describe('N1: leer mal no es "no existe"', () => {
  it.each(['facturas', 'restaurantes'] as const)('fallo al leer %s: error (500), sin alerta ni escrituras', async (tabla) => {
    const ops = montar({ [tabla]: ERROR_DB })
    const r = await aplicarTransaccionAprobada(tx({ reference: AUTO }), 'webhook')
    expect(r).toEqual({ tipo: 'error' })
    expect(respuestaWebhook(r).status).toBe(500)
    expect(enviarAlertaPagoSinAplicar).not.toHaveBeenCalled()
    expect(ops.some((o) => o.tipo !== 'select')).toBe(false)
  })
})

describe('alerta de un APPROVED sin aplicar', () => {
  it.each([
    ['monto', { amount_in_cents: 100 }, undefined, 'monto_invalido'],
    ['moneda', { currency: 'USD' }, undefined, 'monto_invalido'],
    ['restaurante', {}, { data: null, error: null }, 'restaurante_inexistente'],
  ])('%s: una alerta con id, referencia y monto; responde 200', async (motivo, cambios, restaurantes, tipo) => {
    montar({ restaurantes })
    const r = await aplicarTransaccionAprobada(tx(cambios), 'webhook')
    expect(r.tipo).toBe(tipo)
    expect(respuestaWebhook(r).status).toBe(200)
    expect(enviarAlertaPagoSinAplicar).toHaveBeenCalledTimes(1)
    expect(vi.mocked(enviarAlertaPagoSinAplicar).mock.calls[0][0]).toMatchObject({
      motivo, txId: TX, referencia: MANUAL, restauranteId: REST, centavosEsperados: PRECIO,
      centavosRecibidos: tx(cambios).amount_in_cents,
    })
  })

  it('si la alerta no sale: error, para que Wompi reintente', async () => {
    montar()
    vi.mocked(enviarAlertaPagoSinAplicar).mockResolvedValue(false)
    expect(await aplicarTransaccionAprobada(tx({ amount_in_cents: 1 }), 'webhook')).toEqual({ tipo: 'error' })
  })

  it('automatico: ademas pasa a REVISION, sin una segunda alerta', async () => {
    const ops = montar()
    const r = await aplicarTransaccionAprobada(tx({ reference: AUTO, amount_in_cents: 1 }), 'webhook')
    expect(r).toEqual({ tipo: 'monto_invalido' })
    // CIERRE 9: antes de la marca guarda el id del pago (escritura sin estado).
    expect(marcas(ops)).toEqual([undefined, 'REVISION'])
    expect(enviarAlertaPagoSinAplicar).toHaveBeenCalledTimes(1)
    expect(enviarAlertaRevision).not.toHaveBeenCalled()
  })

  it('automatico: si la marca REVISION no se escribe, error', async () => {
    montar({ marca: ERROR_DB })
    const r = await aplicarTransaccionAprobada(tx({ reference: AUTO, amount_in_cents: 1 }), 'webhook')
    expect(r).toEqual({ tipo: 'error' })
  })

  it('origen conciliacion: ni alerta ni marca (lo hace la conciliacion)', async () => {
    const ops = montar()
    const r = await aplicarTransaccionAprobada(tx({ reference: AUTO, amount_in_cents: 1 }), 'conciliacion')
    expect(r).toEqual({ tipo: 'monto_invalido' })
    expect(enviarAlertaPagoSinAplicar).not.toHaveBeenCalled()
    expect(marcas(ops)).toEqual([])
  })
})

it('la alerta de la guarda lleva el monto cobrado', async () => {
  montar({ restaurantes: { data: { ...FILA, plan: 'pro' }, error: null } })
  const r = await aplicarTransaccionAprobada(tx({ reference: AUTO }), 'webhook')
  expect(r.tipo).toBe('estado_cambio')
  expect(vi.mocked(enviarAlertaRevision).mock.calls[0][0]).toEqual([
    { restauranteId: REST, fuenteId: 'f1', motivo: 'estado cambio', referencia: AUTO, txId: TX, monto: textoMonto(PRECIO, 'COP') },
  ])
})

describe('la factura se mira ANTES de alertar o marcar', () => {
  const facturas = { data: { id: 'x', estado: 'aprobada' }, error: null }

  it.each(['webhook', 'retorno'] as const)('%s repetido tras un cambio de precio: duplicado, sin alerta', async (origen) => {
    montar({ facturas })
    const r = await aplicarTransaccionAprobada(tx({ amount_in_cents: PRECIO - 100 }), origen)
    expect(r).toEqual({ tipo: 'duplicado' })
    expect(enviarAlertaPagoSinAplicar).not.toHaveBeenCalled()
  })

  it('automatico ya aplicado y restaurante borrado o precio cambiado: APROBADO, nunca REVISION', async () => {
    const ops = montar({ facturas, restaurantes: { data: null, error: null } })
    const r = await aplicarTransaccionAprobada(tx({ reference: AUTO, amount_in_cents: 1 }), 'webhook')
    expect(r).toEqual({ tipo: 'duplicado' })
    expect(marcas(ops)).toEqual(['APROBADO'])
    expect(enviarAlertaPagoSinAplicar).not.toHaveBeenCalled()
    expect(enviarAlertaRevision).not.toHaveBeenCalled()
  })
})
