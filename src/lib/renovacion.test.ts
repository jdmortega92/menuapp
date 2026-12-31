import { describe, it, expect } from 'vitest'
import { estadoRenovacion, textoCobroSinResolver } from './renovacion'
import { cobroIntentadoParaPeriodo, debeCobrarse } from './suscripciones'

const BASE = {
  cobroHabilitado: true, cobroAutomatico: true, planExpira: '2026-12-31T00:00:00+00:00', falloLectura: false,
}
const FUENTE = { estado: 'AVAILABLE', ultimo_cobro_estado: null, ultimo_cobro_periodo: null }
const FALLIDA = { ...FUENTE, ultimo_cobro_estado: 'FALLIDO', ultimo_cobro_periodo: '2026-12-31' }

describe('estadoRenovacion', () => {
  it('cargando no es "no se pudo comprobar", con o sin opt-in', () => {
    expect(estadoRenovacion({ ...BASE, fuente: undefined })).toBe('cargando')
    expect(estadoRenovacion({ ...BASE, cobroAutomatico: false, fuente: undefined })).toBe('cargando')
  })
  it('solo un fallo sin nada en cache es sin_confirmar', () => {
    expect(estadoRenovacion({ ...BASE, fuente: undefined, falloLectura: true })).toBe('sin_confirmar')
  })
  it('un refresco fallido conserva lo que ya se sabia', () => {
    expect(estadoRenovacion({ ...BASE, fuente: FUENTE, falloLectura: true })).toBe('activa')
    expect(estadoRenovacion({ ...BASE, fuente: null, falloLectura: true })).toBe('apagada')
    expect(estadoRenovacion({ ...BASE, fuente: FALLIDA, falloLectura: true })).toBe('fallida')
  })
  it('fallo de lectura con el opt-in o el freno apagados: la fila ya dice que no se renueva', () => {
    expect(estadoRenovacion({ ...BASE, cobroAutomatico: false, fuente: undefined, falloLectura: true })).toBe('apagada')
    expect(estadoRenovacion({ ...BASE, cobroHabilitado: false, fuente: undefined, falloLectura: true })).toBe('apagada')
  })
  it('activa solo con opt-in, freno abierto y fuente AVAILABLE', () => {
    expect(estadoRenovacion({ ...BASE, fuente: FUENTE })).toBe('activa')
    expect(estadoRenovacion({ ...BASE, fuente: null })).toBe('apagada')
    expect(estadoRenovacion({ ...BASE, fuente: { ...FUENTE, estado: 'PENDING' } })).toBe('apagada')
    expect(estadoRenovacion({ ...BASE, cobroHabilitado: false, fuente: FUENTE })).toBe('apagada')
  })
  it('FALLIDO del periodo vigente: fallida, aunque se apague el opt-in o el freno', () => {
    expect(estadoRenovacion({ ...BASE, fuente: FALLIDA })).toBe('fallida')
    expect(estadoRenovacion({ ...BASE, cobroAutomatico: false, fuente: FALLIDA })).toBe('fallida')
    expect(estadoRenovacion({ ...BASE, cobroHabilitado: false, fuente: FALLIDA })).toBe('fallida')
  })
  it('FALLIDO de un periodo anterior (ya pago a mano): activa', () => {
    expect(estadoRenovacion({ ...BASE, planExpira: '2027-01-31', fuente: FALLIDA })).toBe('activa')
  })
})

describe('CIERRE 9: cobro sin resolver', () => {
  const E = '2026-12-31'
  const cobro = (estado: string) => [{ ultimo_cobro_estado: estado, ultimo_cobro_periodo: E }]
  const con = (estado: string, hoy: string, extra = {}) =>
    estadoRenovacion({ ...BASE, fuente: null, cobros: cobro(estado), hoy, ...extra })
  it('manda sobre todo lo demas, hasta E+7', () => {
    expect(con('INICIADO', '2026-12-29')).toBe('cobrando')
    expect(con('REVISION', '2027-01-07', { cobroAutomatico: false })).toBe('revision')
    expect(con('REVISION', '2027-01-08')).toBe('apagada')
  })
  it('un periodo ya reclamado no promete renovacion, aunque haya un Nequi nuevo', () => {
    expect(con('APROBADO', '2026-12-29', { fuente: FUENTE })).toBe('apagada')
    expect(con('FALLIDO', '2026-12-29', { fuente: FUENTE })).toBe('fallida')
  })
  it('textos: exactos, y sin "sigue activo" si el plan ya bajo', () => {
    expect(textoCobroSinResolver('INICIADO', true)).toBe('Estamos cobrando la renovación de tu plan. Puede tardar unas horas. Tu plan sigue activo: no pagues de nuevo.')
    expect(textoCobroSinResolver('REVISION', true)).toBe('Estamos verificando el cobro de tu renovación. Tu plan sigue activo mientras lo revisamos: no pagues de nuevo. Si en 2 días no ves el resultado, escríbenos a contacto@menuapp.com.co.')
    for (const e of ['INICIADO', 'REVISION'] as const) expect(textoCobroSinResolver(e, false)).not.toContain('sigue activo')
  })
})

it('"periodo vigente" es la MISMA regla con la que el cron decide no reintentar', () => {
  const fila = (periodo: string | null, planExpira: string) => ({
    plan: 'basico', periodo_plan: 'mensual', plan_expira: planExpira, cobro_automatico: true, plan_programado: null,
    fuente: { estado: 'AVAILABLE', predeterminada: true, wompi_payment_source_id: 1, ultimo_cobro_periodo: periodo },
  })
  for (const periodo of [null, '2026-11-30', '2026-12-31', '2026-12-31T00:00:00+00:00']) {
    for (const expira of ['2026-12-31', '2026-12-31T00:00:00+00:00']) {
      expect(debeCobrarse(fila(periodo, expira), '2026-12-29')).toBe(!cobroIntentadoParaPeriodo(periodo, expira))
    }
  }
  expect(cobroIntentadoParaPeriodo(null, null)).toBe(false)
})
