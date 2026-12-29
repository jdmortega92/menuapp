import { describe, it, expect } from 'vitest'
import { entornoDeEvento, resolverEntornoParaCobrar } from './wompiEntorno'

const TEST = {
  privada: 'prv_test_a', publica: 'pub_test_b', integridad: 'test_integrity_c', eventos: 'test_events_d',
}
const PROD = {
  privada: 'prv_prod_a', publica: 'pub_prod_b', integridad: 'prod_integrity_c', eventos: 'prod_events_d',
}

describe('resolverEntornoParaCobrar (N5)', () => {
  it('las cuatro del mismo entorno: ok y sin avisos, aun con espacios pegados', () => {
    for (const c of [TEST, PROD, { ...PROD, integridad: ` ${PROD.integridad}\n` }]) {
      const r = resolverEntornoParaCobrar(c)
      expect(r.resolucion.ok).toBe(true)
      expect(r.avisos).toEqual([])
    }
  })

  it.each(['privada', 'publica', 'integridad', 'eventos'] as const)('solo %s de otro entorno: no se cobra', (campo) => {
    expect(resolverEntornoParaCobrar({ ...PROD, [campo]: TEST[campo] }).resolucion.ok).toBe(false)
    expect(resolverEntornoParaCobrar({ ...TEST, [campo]: PROD[campo] }).resolucion.ok).toBe(false)
  })

  it('un prefijo desconocido en un secreto avisa y no bloquea', () => {
    const r = resolverEntornoParaCobrar({ ...PROD, integridad: 'SECRETO1', eventos: 'SECRETO2' })
    expect(r.resolucion.ok).toBe(true)
    expect(r.avisos).toHaveLength(2)
    expect(r.avisos.join()).toContain('WOMPI_INTEGRITY_SECRET')
    expect(r.avisos.join()).toContain('WOMPI_EVENTS_SECRET')
    expect(r.avisos.join()).not.toMatch(/SECRETO\d/)
  })

  it('el error nombra la variable y no el valor', () => {
    const { resolucion } = resolverEntornoParaCobrar({ ...PROD, eventos: 'test_events_VALOR' })
    expect(resolucion.ok).toBe(false)
    if (!resolucion.ok) {
      expect(resolucion.error).toContain('WOMPI_EVENTS_SECRET')
      expect(resolucion.error).not.toContain('VALOR')
    }
  })
})

it('entornoDeEvento (N6): prod y production son lo mismo; lo demas, null', () => {
  expect(entornoDeEvento('test')).toBe('test')
  expect(entornoDeEvento('prod')).toBe('prod')
  expect(entornoDeEvento('production')).toBe('prod')
  for (const v of ['', 'PROD', 'sandbox', null, undefined, 1]) expect(entornoDeEvento(v)).toBeNull()
})
