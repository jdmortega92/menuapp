import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/email/notificaciones', () => ({ notificarCobroFallido: vi.fn(async () => ({})) }))

import { conciliarCobros } from './conciliarCobros'
import { alcanzaParaCobrar, DURACION_CRON_MS, LIMITE_CONCILIACION_MS, LIMITE_INTENTOS_MS, LIMITE_NEQUI_MS, MARGEN_CIERRE_MS } from './presupuestoCron'
import { LIMITE_COBRO_MS } from '@/lib/wompiApi'
import type { FilaRevision } from './conciliacion'
import { fakeSupabase } from '@/test/fakeSupabase'

const REST = 'c8a8c0d2-5887-4dd2-a37a-266fe4b856bf'
const REF = `sub_${REST}_basico_mensual_auto2026-12-31`
const AHORA = new Date('2026-12-29T05:00:00.000Z')
const fila = {
  id: 'f', restaurante_id: REST, ultimo_cobro_periodo: '2026-12-31',
  ultimo_cobro_referencia: REF, ultimo_cobro_tx_id: '1-1-1', ultimo_cobro_en: '2026-12-29T03:00:00.000Z',
}
const montar = (filas: unknown[]) =>
  fakeSupabase((op) => {
    if (op.tipo === 'update') return { data: [{ id: 'f' }], error: null }
    // CIERRE 9: la segunda lectura es la de las filas en REVISION (aqui, ninguna).
    if (op.tabla === 'fuentes_pago') {
      return { data: op.filtros.includes('eq:ultimo_cobro_estado|REVISION') ? [] : filas, error: null }
    }
    if (op.tabla === 'restaurantes') {
      return { data: { plan: 'basico', periodo_plan: 'mensual', plan_expira: '2026-12-31' }, error: null }
    }
    return { data: null, error: null }
  })

beforeEach(() => {
  vi.stubEnv('WOMPI_PRIVATE_KEY', 'prv_test_a')
  vi.stubEnv('NEXT_PUBLIC_WOMPI_PUBLIC_KEY', 'pub_test_b')
  vi.stubEnv('WOMPI_API_URL', '')
  for (const m of ['error', 'info'] as const) vi.spyOn(console, m).mockImplementation(() => {})
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('tiempo de la conciliacion', () => {
  it('con Wompi colgado para al llegar al limite y deja el resto para manana', async () => {
    let t = 0
    const obtener = vi.fn(async () => {
      t += 10_000
      return { ok: false as const, status: 0, mensaje: 'x' }
    })
    const { cliente } = montar(Array(50).fill(fila))
    const r = await conciliarCobros(cliente, [], { obtener, ahora: AHORA, reloj: () => t })
    expect(obtener).toHaveBeenCalledTimes(LIMITE_CONCILIACION_MS / 10_000)
    expect(r).toMatchObject({ revisadas: 6, pendientes: 6, sinRevisar: 44 })
  })

  it('un APPROVED que no se pudo aplicar entra a la alerta con su monto', async () => {
    const { cliente } = montar([fila])
    const alertas: FilaRevision[] = []
    await conciliarCobros(cliente, alertas, {
      ahora: AHORA,
      obtener: async () => ({
        ok: true, datos: { id: '1-1-1', status: 'APPROVED', reference: REF, amount_in_cents: 1000000, currency: 'COP' },
      }),
      aplicar: async () => ({ tipo: 'monto_invalido' }),
    })
    expect(alertas).toEqual([
      { restauranteId: REST, fuenteId: 'f', motivo: 'aprobado con monto invalido', referencia: REF, txId: '1-1-1', monto: '$10.000 COP' },
    ])
  })
})

describe('reparto de la corrida', () => {
  it('un cobro solo empieza si cabe con su limite completo y el cierre', () => {
    const ultimo = DURACION_CRON_MS - LIMITE_COBRO_MS - MARGEN_CIERRE_MS
    expect(alcanzaParaCobrar(0)).toBe(true)
    expect(alcanzaParaCobrar(ultimo)).toBe(true)
    expect(alcanzaParaCobrar(ultimo + 1)).toBe(false)
  })
  it('una conciliacion al limite deja lugar a vencimientos y cobros', () => {
    expect(alcanzaParaCobrar(LIMITE_CONCILIACION_MS + 60_000)).toBe(true)
  })
  it('CIERRE 9: tambien con los pagos manuales y los Nequi al limite', () => {
    expect(alcanzaParaCobrar(LIMITE_CONCILIACION_MS + LIMITE_INTENTOS_MS + LIMITE_NEQUI_MS + 60_000)).toBe(true)
  })
})
