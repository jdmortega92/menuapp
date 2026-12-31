import { describe, it, expect } from 'vitest'
import { makeCartKey } from './cart'
import { fakeSupabase, type Respuesta } from '@/test/fakeSupabase'
import { menuAhora } from './armarMenu'
import { leerMenuVivo } from './lecturasMenu'
import { clavesNoDisponibles, estadoDesdeMenu, nombresDeClaves, sinClaves } from './pedidoDisponible'

// Miércoles 2026-01-14, 12:00 hora local.
const MEDIODIA = new Date(2026, 0, 14, 12, 0)
const NOCHE = new Date(2026, 0, 14, 22, 0)

const plato = (id: string, extra: object = {}) => ({ id, disponible: true, variantes: [], ...extra })
const combo = (id: string, platosIds: string[], extra: object = {}) =>
  ({ id, platosIds, dias: null, horario_inicio: null, horario_fin: null, ...extra })

const estado = estadoDesdeMenu(
  [
    { hora_inicio: null, hora_fin: null, platos: [
      plato('ajiaco'),
      plato('bandeja', { disponible: false }),
      plato('limonada', { variantes: [{ id: 'grande' }] }),
      plato('jugo', { disponible: false, variantes: [{ id: 'grande' }] }),
    ] },
    { hora_inicio: '11:00:00', hora_fin: '15:00:00', platos: [plato('almuerzo')] },
  ],
  [
    combo('c-ok', ['ajiaco', 'limonada']),
    combo('c-agotado', ['ajiaco', 'bandeja']),
    combo('c-borrado', ['ajiaco', 'ya-no-existe']),
    combo('c-almuerzo', ['ajiaco', 'almuerzo']),
    combo('c-sabado', ['ajiaco'], { dias: ['sab'] }),
    combo('c-noche', ['ajiaco'], { horario_inicio: '18:00:00', horario_fin: '23:00:00' }),
    combo('c-vacio', []),
  ],
)
const fuera = (keys: string[], ahora = MEDIODIA) => clavesNoDisponibles(keys, estado, ahora)

describe('clavesNoDisponibles', () => {
  it('deja lo que se puede servir', () => {
    expect(fuera(['ajiaco', makeCartKey('limonada', 'grande'), 'almuerzo', 'c-ok'])).toEqual([])
  })
  it('saca agotados, también con variante', () => {
    const jugo = makeCartKey('jugo', 'grande')
    expect(fuera(['ajiaco', 'bandeja', jugo])).toEqual(['bandeja', jugo])
  })
  it('saca plato del día y ganador si el plato está agotado', () => {
    const dia = makeCartKey('bandeja', undefined, 'dia')
    const ganador = makeCartKey('bandeja', undefined, 'ganador')
    expect(fuera([dia, ganador, makeCartKey('ajiaco', undefined, 'dia')])).toEqual([dia, ganador])
  })
  it('saca platos y variantes borrados', () => {
    const variante = makeCartKey('limonada', 'pequena')
    expect(fuera(['no-existe', variante])).toEqual(['no-existe', variante])
  })
  it('saca lo que está fuera del horario de su categoría', () => {
    expect(fuera(['almuerzo', 'ajiaco'], NOCHE)).toEqual(['almuerzo'])
  })
  it('saca un combo con un plato agotado, borrado o fuera de horario', () => {
    expect(fuera(['c-ok', 'c-agotado', 'c-borrado'])).toEqual(['c-agotado', 'c-borrado'])
    expect(fuera(['c-almuerzo'])).toEqual([])
    expect(fuera(['c-almuerzo'], NOCHE)).toEqual(['c-almuerzo'])
  })
  it('saca un combo inactivo, sin platos, o fuera de su día u horario', () => {
    expect(fuera(['c-inactivo', 'c-vacio', 'c-sabado', 'c-noche'])).toEqual(['c-inactivo', 'c-vacio', 'c-sabado', 'c-noche'])
    expect(fuera(['c-noche'], NOCHE)).toEqual([])
  })
  it('todo agotado: no queda nada en el pedido', () => {
    const pedido = { bandeja: 2, 'c-agotado': 1 }
    expect(sinClaves(pedido, fuera(Object.keys(pedido)))).toEqual({})
  })
})

describe('sinClaves / nombresDeClaves', () => {
  it('quita solo las claves indicadas y no toca el original', () => {
    const pedido = { a: 1, b: 2 }
    expect(sinClaves(pedido, ['b'])).toEqual({ a: 1 })
    expect(pedido).toEqual({ a: 1, b: 2 })
  })
  it('no repite nombres y tiene respaldo si falta uno', () => {
    expect(nombresDeClaves(['a', 'a__v__dia', 'x'], { a: 'Ajiaco', a__v__dia: 'Ajiaco' })).toEqual(['Ajiaco', 'Un plato'])
  })
})

describe('leerMenuVivo', () => {
  const cliente = (respuestas: Record<string, Respuesta>) =>
    fakeSupabase((op) => respuestas[op.tabla], undefined, { rpcTabla: true }).cliente
  const bien = {
    menu_publico_por_slug: { data: { id: 'r1', plan: 'pro', en_gracia: false }, error: null },
    config_restaurante: { data: { combos_activo: true }, error: null },
    categorias: { data: [{ id: 'cat', hora_inicio: null, hora_fin: null }], error: null },
    platos: { data: [
      { id: 'p1', categoria_id: 'cat', disponible: true, variantes: [{ id: 'v1' }] },
      { id: 'p2', categoria_id: 'cat', disponible: false, variantes: [] },
    ], error: null },
    combos: { data: [{ id: 'c1', dias: null, horario_inicio: null, horario_fin: null, combo_platos: [{ plato_id: 'p1' }, { plato_id: 'p2' }] }], error: null },
  }
  const signal = new AbortController().signal

  it('arma el estado con las filas de la base', async () => {
    const leido = menuAhora(await leerMenuVivo(cliente(bien), 'r1', 'slug', signal), MEDIODIA).estadoMenu
    expect(clavesNoDisponibles(['p1', 'p1__v1', 'p1__v2', 'p2', 'c1'], leido, MEDIODIA)).toEqual(['p1__v2', 'p2', 'c1'])
  })
  it.each(['menu_publico_por_slug', 'categorias', 'platos', 'combos', 'promos', 'plato_del_dia', 'config_restaurante'])('lanza si falla la lectura de %s', async (tabla) => {
    const error = { message: 'sin red' }
    await expect(leerMenuVivo(cliente({ ...bien, [tabla]: { data: null, error } }), 'r1', 'slug', signal)).rejects.toBe(error)
  })
})
