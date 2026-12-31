import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { useMenuVisibility } from '@/hooks/useMenuVisibility'
import { fechaColombia } from './fechas'
import {
  DIAS_GRACIA, TEXTO_CUPO, TEXTO_LIMITE, compararOrden, enElLimite, finDeGracia, menuVisible, moverEnLista, siguienteOrden,
} from './limiteGratis'
import { fakeSupabase, type Respuesta } from '@/test/fakeSupabase'
import { menuAhora } from './armarMenu'
import { leerMenuVivo } from './lecturasMenu'
import { clavesNoDisponibles } from './pedidoDisponible'
import { LIMITE_GRATIS } from './planes'

const cat = (id: string, extra: object = {}) => ({ id, ...extra })
const platos = (categoria_id: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `${categoria_id}-${i + 1}`, categoria_id, disponible: true }))
const ids = (xs: { id: string }[]) => xs.map(x => x.id)

describe('menuVisible', () => {
  const datos = { categorias: [cat('vacia'), cat('a'), cat('b')], platos: [...platos('b', 3), ...platos('a', 12)] }

  it('Gratis: la primera categoría CON platos y sus primeros 10', () => {
    const v = menuVisible({ ...datos, plan: 'gratis', enGracia: false })
    expect(ids(v.categorias)).toEqual(['a'])
    expect(ids(v.platos)).toEqual(ids(platos('a', 10)))
    expect(v.limitado).toBe(true)
  })
  it.each([['basico', false], ['pro', false], ['gratis', true]] as const)('%s con gracia=%s: todo', (plan, enGracia) => {
    const v = menuVisible({ ...datos, plan, enGracia })
    expect(v.categorias).toHaveLength(3)
    expect(v.platos).toHaveLength(15)
    expect(v.limitado).toBe(false)
  })
  it('los agotados ocupan lugar', () => {
    const lista = platos('a', 11).map((p, i) => ({ ...p, disponible: i > 4 }))
    expect(ids(menuVisible({ categorias: [cat('a')], platos: lista, plan: 'gratis', enGracia: false }).platos)).not.toContain('a-11')
  })
  it('sin platos, o sin categorías, no falla', () => {
    expect(ids(menuVisible({ categorias: [cat('x'), cat('y')], platos: [], plan: 'gratis', enGracia: false }).categorias)).toEqual(['x'])
    expect(menuVisible({ categorias: [], platos: [], plan: 'gratis', enGracia: false }).categorias).toEqual([])
  })
})

describe('orden', () => {
  it('desempata por fecha de creación y luego por id', () => {
    const lista = [
      { id: 'z', orden: 0, created_at: '2026-02-01' }, { id: 'b', orden: 0, created_at: '2026-01-01' },
      { id: 'a', orden: 0, created_at: '2026-01-01' }, { id: 'c', orden: null }, { id: 'd', orden: 1 },
    ]
    expect(ids([...lista].sort(compararOrden))).toEqual(['a', 'b', 'z', 'd', 'c'])
    expect(ids([...lista].reverse().sort(compararOrden))).toEqual(['a', 'b', 'z', 'd', 'c'])
  })
  it('lo nuevo va después del más alto, no en la cantidad', () => {
    expect(siguienteOrden([])).toBe(0)
    expect(siguienteOrden([{ orden: 0 }, { orden: 7 }])).toBe(8)
    expect(siguienteOrden([{ orden: null }])).toBe(0)
  })
  it('mover renumera, también con todos los números repetidos', () => {
    const lista = [{ id: 'a', orden: 0 }, { id: 'b', orden: 0 }, { id: 'c', orden: 0 }]
    expect(moverEnLista(lista, 'c', 'arriba')).toEqual([{ id: 'a', orden: 0 }, { id: 'c', orden: 1 }, { id: 'b', orden: 2 }])
    expect(ids(moverEnLista(lista, 'a', 'abajo')!)).toEqual(['b', 'a', 'c'])
    expect(ids(lista)).toEqual(['a', 'b', 'c'])
  })
  it('en los extremos, o con un id que no está, no hay movimiento', () => {
    const lista = [{ id: 'a', orden: 0 }, { id: 'b', orden: 1 }]
    expect(moverEnLista(lista, 'a', 'arriba')).toBeNull()
    expect(moverEnLista(lista, 'b', 'abajo')).toBeNull()
    expect(moverEnLista(lista, 'x', 'abajo')).toBeNull()
  })
})

describe('límite para crear', () => {
  it('solo en Gratis, al llegar al número de planes.ts', () => {
    expect(enElLimite('gratis', 'platos', LIMITE_GRATIS.platos - 1)).toBe(false)
    expect(enElLimite('gratis', 'platos', LIMITE_GRATIS.platos)).toBe(true)
    expect(enElLimite('gratis', 'categorias', LIMITE_GRATIS.categorias)).toBe(true)
    expect(enElLimite('basico', 'platos', 500)).toBe(false)
  })
  it('textos aprobados', () => {
    expect(TEXTO_LIMITE.categorias).toBe('Llegaste al límite del plan Gratis: 1 categoría.')
    expect(TEXTO_LIMITE.platos).toBe('Llegaste al límite del plan Gratis: 10 platos.')
    expect(TEXTO_CUPO).toBe('1 categoría y 10 platos')
  })
})

// La función de la base y finDeGracia son gemelas. Los casos salen del SQL: los que
// Julian corre en la Sección 2a son EXACTAMENTE los que se prueban aquí.
describe('gracia: el código y la base dicen lo mismo', () => {
  const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261231000000_menu_publico_por_slug.sql'), 'utf8')
  const bloque = sql.split('casos-gracia: inicio')[1].split('-- casos-gracia: fin')[0]
  const casos = [...bloque.matchAll(/\('(\w+)',\s*(true|false|NULL),\s*(?:'([^']+)'|NULL),\s*'([\d-]+)',\s*(true|false)\)/g)]
    .map(([, plan, pago, expira, hoy, espera]) => ({
      plan, fue_pago: pago === 'NULL' ? null : pago === 'true', plan_expira: expira ?? null, hoy, espera: espera === 'true',
    }))

  it('se leyeron todos los casos', () => {
    expect(casos).toHaveLength(bloque.split('\n').filter(l => l.trim().startsWith('(')).length)
    expect(casos.length).toBeGreaterThan(10)
  })
  it.each(casos)('$plan pago=$fue_pago expira=$plan_expira hoy=$hoy → $espera', ({ hoy, espera, ...fila }) => {
    expect(finDeGracia(fila, hoy) !== '').toBe(espera)
  })
  it('la base suma los mismos días', () => {
    expect(sql).toContain(`(p_plan_expira AT TIME ZONE 'UTC')::date + ${DIAS_GRACIA},`)
  })
  it('dice el último día completo', () => {
    expect(finDeGracia({ plan: 'gratis', fue_pago: true, plan_expira: '2026-12-29T00:00:00+00:00' }, '2026-12-30')).toBe('2027-01-03')
  })
  it('el día cambia a la medianoche de Colombia, no a la de UTC', () => {
    const fila = { plan: 'gratis', fue_pago: true, plan_expira: '2026-08-07T00:00:00+00:00' }
    expect(finDeGracia(fila, fechaColombia(new Date('2026-08-13T04:59:59Z')))).toBe('2026-08-12')
    expect(finDeGracia(fila, fechaColombia(new Date('2026-08-13T05:00:00Z')))).toBe('')
  })
})

describe('pedido abierto cuando el plan vence', () => {
  const AHORA = new Date(2026, 0, 14, 12, 0)
  const filas: Record<string, any[]> = {
    categorias: [cat('b', { orden: 1 }), cat('a', { orden: 0 })],
    platos: [...platos('b', 1).map(p => ({ ...p, orden: 0 })), ...platos('a', 11).map((p, orden) => ({ ...p, orden })).reverse()],
    combos: [{ id: 'combo', dias: null, combo_platos: [{ plato_id: 'a-1' }] }],
  }
  // Las lecturas piden el orden a la base: el doble devuelve las filas ya ordenadas.
  const cliente = (rest: Respuesta) => fakeSupabase(
    (op) => op.tabla === 'menu_publico_por_slug' ? rest : op.tabla === 'config_restaurante' ? { data: { combos_activo: true }, error: null } : filas[op.tabla] && { data: [...filas[op.tabla]].sort(compararOrden), error: null },
    undefined, { rpcTabla: true }).cliente
  const signal = new AbortController().signal
  const fuera = async (plan: string, en_gracia: boolean) =>
    clavesNoDisponibles(['a-1', 'a-11', 'b-1', 'combo'],
      menuAhora(await leerMenuVivo(cliente({ data: { id: 'r', plan, en_gracia }, error: null }), 'r', 'slug', signal), AHORA).estadoMenu, AHORA)

  it('Pro: todo se puede pedir', async () => { expect(await fuera('pro', false)).toEqual([]) })
  it('en gracia: los platos siguen; los combos, que son de Pro, no', async () => { expect(await fuera('gratis', true)).toEqual(['combo']) })
  it('Gratis: sale lo oculto', async () => { expect(await fuera('gratis', false)).toEqual(['a-11', 'b-1', 'combo']) })
  it('si no se pudo leer el plan, falla (no manda un pedido a ciegas)', async () => {
    const error = { message: 'sin red' }
    await expect(leerMenuVivo(cliente({ data: null, error }), 'r', 'slug', signal)).rejects.toBe(error)
  })
})

describe('categorías fuera de su horario', () => {
  const AHORA = new Date(2026, 0, 14, 22, 0)
  const almuerzos = { id: 'a', nombre: 'Almuerzos', hora_inicio: '11:00:00', hora_fin: '15:00:00', platos: [{ id: 'p', nombre: 'Ajiaco', disponible: true }] }
  const desayunos = { ...almuerzos, id: 'd', hora_inicio: '06:00:00', hora_fin: '10:00:00', platos: [{ id: 'q', nombre: 'Arepa', disponible: true }] }
  const bebidas = { id: 'b', nombre: 'Bebidas', hora_inicio: null, hora_fin: null, platos: [{ id: 'j', nombre: 'Jugo', disponible: true }] }
  const ver = (categorias: any[], busqueda = '') => useMenuVisibility({
    categorias, combosEnriquecidos: [], promosPublico: [], platoDia: null, platoGanador: null, config: null,
    esProPublico: false, busqueda, ahora: AHORA,
  })
  it('todas cerradas: se listan como cerradas, y no se puede pedir', () => {
    const v = ver([desayunos, almuerzos])
    expect(v.categoriasListado).toMatchObject([{ id: 'd', cerrada: true }, { id: 'a', cerrada: true }])
    expect(v.categoriasPorHorario).toEqual([])
    expect(clavesNoDisponibles(['p', 'q'], v.estadoMenu, AHORA)).toEqual(['p', 'q'])
  })
  it('todas cerradas y buscando: aparece el resultado, cerrado', () => {
    expect(ver([desayunos, almuerzos], 'ajiaco').categoriasListado).toMatchObject([{ id: 'a', cerrada: true }])
  })
  it('con una abierta, las cerradas se ocultan, como siempre', () => {
    expect(ver([almuerzos, bebidas]).categoriasListado).toEqual([bebidas])
  })
  it('la única abierta no tiene platos: tampoco queda el menú en blanco', () => {
    expect(ver([almuerzos, { ...bebidas, platos: [] }]).categoriasListado).toMatchObject([{ id: 'a', cerrada: true }])
  })
  it('una categoría sin platos no se lista', () => {
    expect(ver([{ ...bebidas, id: 'vacia', platos: [] }, bebidas]).categoriasListado).toEqual([bebidas])
  })
})
