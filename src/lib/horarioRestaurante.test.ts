import { describe, it, expect } from 'vitest'
import { estadoHorario, type DiaHorario } from './horarioRestaurante'

const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
/** Toda la semana de 11 a 21, con los cambios que pida cada caso. */
const semana = (cambios: Record<string, Partial<DiaHorario>> = {}): DiaHorario[] =>
  DIAS.map(dia => ({ dia, hora_apertura: '11:00:00', hora_cierre: '21:00:00', cerrado: false, ...cambios[dia] }))
// 2026-08-05 es miércoles. Se escribe con el huso de Colombia: el resultado no
// puede depender del reloj de la máquina.
const en = (fechaHora: string) => new Date(`${fechaHora}:00-05:00`)
const abierto = (detalle: string) => ({ abierto: true, detalle })
const cerrado = (detalle: string) => ({ abierto: false, detalle })

describe('horario normal', () => {
  it.each([
    ['2026-08-05T10:59', cerrado('Abre a las 11:00 a.m.')],
    ['2026-08-05T11:00', abierto('Cierra a las 9:00 p.m.')],
    ['2026-08-05T21:00', abierto('Cierra a las 9:00 p.m.')],
    ['2026-08-05T21:01', cerrado('Abre mañana a las 11:00 a.m.')],
    ['2026-08-05T00:00', cerrado('Abre a las 11:00 a.m.')],
  ])('%s', (cuando, espera) => { expect(estadoHorario(semana(), en(cuando))).toEqual(espera) })
  it('usa la hora de Colombia aunque en UTC ya sea otro día', () => {
    // Miércoles 20:30 en Colombia = jueves 01:30 en UTC, y el jueves no abre.
    expect(estadoHorario(semana({ Jueves: { cerrado: true } }), new Date('2026-08-06T01:30:00Z'))).toEqual(abierto('Cierra a las 9:00 p.m.'))
  })
  it('sin horarios no dice nada', () => { expect(estadoHorario([], en('2026-08-05T12:00'))).toBeNull() })
})

describe('cierra después de la medianoche', () => {
  const bar = semana({ Miércoles: { hora_apertura: '18:00:00', hora_cierre: '02:00:00' }, Jueves: { cerrado: true } })
  it.each([
    ['2026-08-05T17:59', cerrado('Abre a las 6:00 p.m.')],
    ['2026-08-05T23:59', abierto('Cierra a las 2:00 a.m.')],
    ['2026-08-06T00:00', abierto('Cierra a las 2:00 a.m.')],
    ['2026-08-06T02:00', abierto('Cierra a las 2:00 a.m.')],
    ['2026-08-06T02:01', cerrado('Abre mañana a las 11:00 a.m.')],
  ])('%s', (cuando, espera) => { expect(estadoHorario(bar, en(cuando))).toEqual(espera) })
  it('la madrugada del miércoles no cuenta: el martes cerró a las 9', () => {
    expect(estadoHorario(bar, en('2026-08-05T01:00'))).toEqual(cerrado('Abre a las 6:00 p.m.'))
  })
  it('del sábado al domingo', () => {
    const h = semana({ Sábado: { hora_apertura: '20:00', hora_cierre: '03:00' } })
    expect(estadoHorario(h, en('2026-08-09T01:00'))).toEqual(abierto('Cierra a las 3:00 a.m.'))
  })
  it('cierra justo a medianoche', () => {
    const h = semana({ Miércoles: { hora_cierre: '00:00' } })
    expect(estadoHorario(h, en('2026-08-05T23:30'))).toEqual(abierto('Cierra a las 12:00 a.m.'))
    expect(estadoHorario(h, en('2026-08-06T00:01'))).toEqual(cerrado('Abre a las 11:00 a.m.'))
  })
})

describe('días cerrados', () => {
  it('dice el próximo día que abre', () => {
    const h = semana({ Miércoles: { cerrado: true }, Jueves: { cerrado: true } })
    expect(estadoHorario(h, en('2026-08-05T12:00'))).toEqual(cerrado('Abre el viernes a las 11:00 a.m.'))
  })
  it('solo abre un día: el mismo, la otra semana', () => {
    const h = semana(Object.fromEntries(DIAS.filter(d => d !== 'Miércoles').map(d => [d, { cerrado: true }])))
    expect(estadoHorario(h, en('2026-08-05T22:00'))).toEqual(cerrado('Abre el miércoles a las 11:00 a.m.'))
  })
  it('ningún día abre', () => {
    expect(estadoHorario(semana(Object.fromEntries(DIAS.map(d => [d, { cerrado: true }]))), en('2026-08-05T12:00'))).toEqual(cerrado(''))
  })
  it('un día sin fila, o con la misma hora de apertura y cierre, no abre', () => {
    const h = semana({ Jueves: { hora_cierre: '11:00:00' } }).filter(x => x.dia !== 'Miércoles')
    expect(estadoHorario(h, en('2026-08-05T12:00'))).toEqual(cerrado('Abre el viernes a las 11:00 a.m.'))
  })
})
