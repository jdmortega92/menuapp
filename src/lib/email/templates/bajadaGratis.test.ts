import { describe, it, expect } from 'vitest'
import { cambioAplicado } from './cambioAplicado'
import { cambioPlan } from './cambioPlan'
import { planVencido } from './planVencido'

const FRASE = 'Hasta el 3 de enero de 2027 tus clientes verán todos tus platos. Después verán 1 categoría y 10 platos.'
const correos = (planAnterior: string, gracia: string) => [
  ['planVencido', planVencido(planAnterior, gracia)],
  ['cambioAplicado', cambioAplicado({ planAnterior, planNuevo: 'gratis', graciaHasta: gracia })],
  ['cambioPlan', cambioPlan({ plan_nuevo: 'gratis', plan_anterior: planAnterior, fecha_cambio: '2026-12-29', gracia_hasta: gracia })],
] as const

describe('correos de paso a Gratis', () => {
  it.each(correos('pro', '2027-01-03'))('%s (Pro): qué se oculta y hasta cuándo', (_, c) => {
    for (const t of [c.text, c.html]) {
      expect(t.toLowerCase()).toContain(FRASE.toLowerCase())
      expect(t).toContain('No borramos nada')
      expect(t).toContain('combos')
    }
  })
  it.each(correos('basico', '2027-01-03'))('%s (Básico): no nombra lo que ese plan no tenía', (_, c) => {
    for (const t of [c.text, c.html]) {
      expect(t).not.toMatch(/combo|promo|plato del día|plato ganador/i)
      expect(t).toMatch(/fotos de tus platos/i)
    }
  })
  it.each(correos('basico', ''))('%s sin gracia: no inventa una fecha', (_, c) => {
    expect(c.text).toMatch(/tus clientes verán 1 categoría y 10 platos/i)
    expect(c.text).not.toContain('todos tus platos')
  })
  it('plan regalado (nunca pagó): sus fotos siguen, y el correo no dice lo contrario', () => {
    for (const c of [
      planVencido('pro', '', false),
      cambioAplicado({ planAnterior: 'pro', planNuevo: 'gratis', fuePago: false }),
      cambioPlan({ plan_nuevo: 'gratis', plan_anterior: 'pro', fue_pago: false }),
    ]) expect(c.text).not.toMatch(/fotos/i)
  })
  it('entre planes pagos no habla de platos ocultos', () => {
    const c = cambioPlan({ plan_nuevo: 'basico', plan_anterior: 'pro' })
    expect(c.text).not.toContain('10 platos')
  })
})
