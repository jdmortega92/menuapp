import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { guardarHorarios, type DiaHorarioEditado } from './guardarHorarios'

// Tabla horarios en memoria: lo que importa es COMO QUEDA tras cada fallo.
type Fila = DiaHorarioEditado & { id: string; restaurante_id: string }
type Paso = 'select' | 'update' | 'insert' | 'delete'

const NOMBRES = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
const semana = (apertura: string): DiaHorarioEditado[] =>
  NOMBRES.map((dia) => ({ dia, hora_apertura: apertura, hora_cierre: '21:00', cerrado: false }))

function montar(inicial: Fila[], fallo: { en?: (paso: Paso, n: number) => 'error' | 'cero' | undefined } = {}) {
  let filas = inicial.map((f) => ({ ...f }))
  let nuevoId = 100
  const pasos: Paso[] = []
  const from = () => {
    let paso: Paso = 'select'
    let valores: unknown
    const filtros: ((f: Fila) => boolean)[] = []
    const correr = async () => {
      pasos.push(paso)
      const f = fallo.en?.(paso, pasos.filter((p) => p === paso).length)
      if (f === 'error') return { data: null, error: { message: 'red' } }
      if (f === 'cero') return { data: [], error: null }
      const pasa = (x: Fila) => filtros.every((g) => g(x))
      if (paso === 'insert') {
        const nuevas = (valores as Omit<Fila, 'id'>[]).map((v) => ({ ...v, id: String(nuevoId++) }))
        filas.push(...nuevas)
        return { data: nuevas.map(({ id }) => ({ id })), error: null }
      }
      const tocadas = filas.filter(pasa)
      if (paso === 'update') tocadas.forEach((x) => Object.assign(x, valores))
      if (paso === 'delete') filas = filas.filter((x) => !pasa(x))
      // Como Postgres: las horas vuelven con segundos.
      return { data: tocadas.map((x) => ({ ...x, hora_apertura: `${x.hora_apertura.slice(0, 5)}:00` })), error: null }
    }
    const q = {
      select: () => q,
      update: (v: unknown) => { paso = 'update'; valores = v; return q },
      insert: (v: unknown) => { paso = 'insert'; valores = v; return q },
      delete: () => { paso = 'delete'; return q },
      eq: (c: keyof Fila, v: unknown) => { filtros.push((x) => x[c] === v); return q },
      in: (c: keyof Fila, v: unknown[]) => { filtros.push((x) => v.includes(x[c])); return q },
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => correr().then(ok, ko),
    }
    return q
  }
  return { cliente: { from } as never, pasos, filas: () => filas }
}
const guardada = (apertura: string): Fila[] =>
  semana(apertura).map((d, i) => ({ ...d, id: String(10 + i), restaurante_id: 'r1' }))
const aperturas = (f: Fila[]) => f.map((x) => x.hora_apertura.slice(0, 5))

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

describe('guardarHorarios', () => {
  it('hay siete filas: las actualiza, sin borrar ni crear', async () => {
    const m = montar(guardada('11:00'))
    expect(await guardarHorarios(m.cliente, 'r1', semana('09:00'))).toBe(true)
    expect(m.pasos).not.toContain('delete')
    expect(m.pasos).not.toContain('insert')
    expect(m.filas().map((f) => f.id)).toEqual(guardada('x').map((f) => f.id))
    expect(new Set(aperturas(m.filas()))).toEqual(new Set(['09:00']))
  })
  it('sin horario: crea los siete', async () => {
    const m = montar([])
    expect(await guardarHorarios(m.cliente, 'r1', semana('09:00'))).toBe(true)
    expect(m.filas().map((f) => f.dia)).toEqual(NOMBRES)
  })
  it('repetidos y dias desconocidos: se quitan de ultimo, y los de otro restaurante no se tocan', async () => {
    const ajena = { ...guardada('08:00')[0], id: '1', restaurante_id: 'r2' }
    const m = montar([
      ajena, ...guardada('11:00').slice(0, 6),
      { ...guardada('12:00')[0], id: '50' }, { ...guardada('12:00')[0], id: '51', dia: 'Lun' },
    ])
    expect(await guardarHorarios(m.cliente, 'r1', semana('09:00'))).toBe(true)
    expect(m.filas().filter((f) => f.restaurante_id === 'r1').map((f) => f.dia).sort()).toEqual([...NOMBRES].sort())
    expect(m.filas()).toContainEqual(ajena)
    expect(m.pasos.indexOf('delete')).toBeGreaterThan(m.pasos.lastIndexOf('insert'))
    expect(m.pasos.indexOf('delete')).toBeGreaterThan(m.pasos.lastIndexOf('update'))
  })

  it.each<[string, Paso, number, 'error' | 'cero']>([
    ['falla la primera lectura', 'select', 1, 'error'],
    ['falla un dia', 'update', 3, 'error'],
    ['sesion vencida: un update cambia cero filas', 'update', 3, 'cero'],
    ['falla crear lo que falta', 'insert', 1, 'error'],
    ['crear no crea nada', 'insert', 1, 'cero'],
    ['falla quitar repetidos', 'delete', 1, 'error'],
    ['quitar repetidos no quita nada', 'delete', 1, 'cero'],
  ])('%s: false, no se pierde ningun dia, y repetir termina', async (_n, paso, n, tipo) => {
    let roto = true
    const inicial = [...guardada('11:00').slice(0, 6), { ...guardada('12:00')[0], id: '50' }]
    const m = montar(inicial, { en: (p, i) => (roto && p === paso && i === n ? tipo : undefined) })
    expect(await guardarHorarios(m.cliente, 'r1', semana('09:00'))).toBe(false)
    for (const f of inicial) expect(m.filas().some((x) => x.dia === f.dia)).toBe(true)
    roto = false
    expect(await guardarHorarios(m.cliente, 'r1', semana('09:00'))).toBe(true)
    expect(m.filas().map((f) => f.dia).sort()).toEqual([...NOMBRES].sort())
    expect(new Set(aperturas(m.filas()))).toEqual(new Set(['09:00']))
  })

  it('dos guardados a la vez no dejan dias repetidos', async () => {
    const m = montar([])
    await Promise.all([
      guardarHorarios(m.cliente, 'r1', semana('09:00')),
      guardarHorarios(m.cliente, 'r1', semana('09:00')),
    ])
    expect(m.filas().map((f) => f.dia).sort()).toEqual([...NOMBRES].sort())
  })
})
