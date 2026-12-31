import { describe, expect, it } from 'vitest'
import { todosLosPlatosDe } from './armarMenu'
import { makeCartKey } from './cart'
import type { MenuVivo } from './lecturasMenu'
import { mensajePedido } from './envioWhatsApp'
import { aCobrar, congelar, faltaUnoDelDosPorUno, lineasPedido, pasoDeCantidad, precioUnitario, promoDeLinea, subtotalDe, totalDe, type ContextoPrecios } from './precioPedido'
import { revisarPedido } from './revisarPedido'

// Un pedido nunca sale con un precio que ya no es (CIERRE 10): la pantalla puede venir
// de una copia de hace horas. Miércoles 2026-01-14, 12:00 hora local.
const AHORA = new Date(2026, 0, 14, 12, 0)
const plato = (id: string, precio: number, extra: object = {}) =>
  ({ id, nombre: id, precio, categoria_id: 'c', disponible: true, variantes: [], ...extra })
const menu = (extra: object = {}): MenuVivo => ({
  restaurante: { id: 'r', plan: 'pro', en_gracia: false, whatsapp: '3001234567' },
  cyp: { categorias: [{ id: 'c', nombre: 'C' }], platos: [plato('ajiaco', 18000), plato('jugo', 5000, { variantes: [{ id: 'g', precio: 7000, orden: 0 }] })] },
  combos: [], promos: [], platoDia: null,
  config: { whatsapp_activo: true, promos_activo: true, plato_dia_activo: true, combos_activo: true },
  ...extra,
}) as any
const promo = (extra: object) => ({ id: 'x', tipo: 'descuento', valor: 20, dias: [], platosIds: ['ajiaco'], promoPlatos: [{ plato_id: 'ajiaco', variante_id: null }], ...extra })
const dia = (extra: object = {}) => ({ id: 'ajiaco', precioEspecial: 12000, horaInicio: null, horaFin: null, varianteId: null, ...extra })

/** Lo que el comensal ve: precios de la copia, sin promos salvo que se pidan. */
const pantalla = (precios: Partial<ContextoPrecios> = {}): ContextoPrecios => ({
  platos: todosLosPlatosDe([{ platos: menu().cyp.platos }], []), platoDia: null, effDiscount: () => 0, has2x1: () => false, ...precios,
})
function revisar(pedido: Record<string, number>, fresco: MenuVivo, ctx = pantalla(), congelados = {}, ahora = AHORA) {
  const vistas = lineasPedido(pedido, congelados, ctx)
  return { ...revisarPedido({ fresco, pedido, congelados, vistas, ahora }), totalVisto: totalDe(vistas) }
}
const K_DIA = makeCartKey('ajiaco', undefined, 'dia')
const agregado = (ctx: ContextoPrecios, a = AHORA) => ({ [K_DIA]: promoDeLinea(K_DIA, ctx, a.getTime())! })

describe('revisarPedido', () => {
  it('nada cambió: se envía tal cual', () => {
    expect(revisar({ ajiaco: 2, [makeCartKey('jugo', 'g')]: 1 }, menu())).toMatchObject({ seEnvia: true, fuera: [], cambioPrecio: false, totalVisto: 43000 })
  })
  it.each<[string, Record<string, number>, object]>([
    ['subió el plato', { ajiaco: 1 }, { cyp: { ...menu().cyp, platos: [plato('ajiaco', 19000)] } }],
    ['bajó el plato', { ajiaco: 1 }, { cyp: { ...menu().cyp, platos: [plato('ajiaco', 17000)] } }],
    ['subió la variante', { [makeCartKey('jugo', 'g')]: 1 }, { cyp: { ...menu().cyp, platos: [plato('jugo', 5000, { variantes: [{ id: 'g', precio: 8000, orden: 0 }] })] } }],
    ['empezó un descuento', { ajiaco: 1 }, { promos: [promo({})] }],
    ['empezó un 2x1', { ajiaco: 2 }, { promos: [promo({ tipo: 'dos_por_uno', valor: null })] }],
  ])('%s: no se envía, se avisa', (_n, pedido, extra) => {
    expect(revisar(pedido, menu(extra))).toMatchObject({ seEnvia: false, cambioPrecio: true, fuera: [] })
  })
  it('un descuento que ya no aplica: no se envía con el precio rebajado', () => {
    const conDescuento = pantalla({ effDiscount: (id) => id === 'ajiaco' ? 20 : 0 })
    for (const f of [menu(), menu({ promos: [promo({ dias: ['jue'] })] }), menu({ promos: [promo({})], config: { whatsapp_activo: true, promos_activo: false } })]) {
      expect(revisar({ ajiaco: 1 }, f, conDescuento)).toMatchObject({ seEnvia: false, cambioPrecio: true })
    }
    expect(revisar({ ajiaco: 1 }, menu({ promos: [promo({ dias: ['mie'] })] }), conDescuento).seEnvia).toBe(true)
  })
  it('cambió el precio del combo', () => {
    const c = { id: 'combo', nombre: 'Dos', precio: 30000, platosIds: ['ajiaco'], dias: null, horario_inicio: null, horario_fin: null }
    const ctx = pantalla({ platos: todosLosPlatosDe([], [c]) })
    expect(revisar({ combo: 1 }, menu({ combos: [c] }), ctx).seEnvia).toBe(true)
    expect(revisar({ combo: 1 }, menu({ combos: [{ ...c, precio: 31000 }] }), ctx)).toMatchObject({ seEnvia: false, cambioPrecio: true })
  })
  it('el dueño apagó Combos: el combo sale del pedido', () => {
    const c = { id: 'combo', nombre: 'Dos', precio: 30000, platosIds: ['ajiaco'], dias: null, horario_inicio: null, horario_fin: null }
    const f = menu({ combos: [c], config: { whatsapp_activo: true, combos_activo: false } })
    expect(revisar({ combo: 1 }, f, pantalla({ platos: todosLosPlatosDe([], [c]) }))).toMatchObject({ seEnvia: false, fuera: ['combo'] })
  })
  it('agotado: sale con su aviso, sin aviso de precio', () => {
    const f = menu({ cyp: { ...menu().cyp, platos: [plato('ajiaco', 99, { disponible: false })] } })
    expect(revisar({ ajiaco: 1 }, f)).toMatchObject({ seEnvia: false, cambioPrecio: false, fuera: ['ajiaco'] })
  })
  it('el restaurante ya no existe, o dejó de recibir pedidos: no se envía', () => {
    expect(revisar({ ajiaco: 1 }, menu({ restaurante: null, cyp: { categorias: [], platos: [] }, config: null }))).toMatchObject({ seEnvia: false, fuera: ['ajiaco'] })
    expect(revisar({ ajiaco: 1 }, menu({ config: { whatsapp_activo: false } })).seEnvia).toBe(false)
  })
})

describe('2x1: se paga una de cada dos, hacia arriba (CIERRE 10b)', () => {
  const con2x1 = pantalla({ has2x1: (id) => ['ajiaco', 'jugo'].includes(id) })
  const promo2x1 = menu({ promos: [promo({ tipo: 'dos_por_uno', valor: null, platosIds: ['ajiaco', 'jugo'], promoPlatos: [{ plato_id: 'ajiaco', variante_id: null }, { plato_id: 'jugo', variante_id: null }] })] })
  const K_GANADOR = makeCartKey('ajiaco', undefined, 'ganador')
  const K_VARIANTE = makeCartKey('jugo', 'g')
  const lineas = (pedido: Record<string, number>, ctx = con2x1) => lineasPedido(pedido, congelar(Object.keys(pedido), {}, ctx, AHORA.getTime()), ctx)

  it.each([[1, 1], [2, 1], [3, 2], [4, 2]])('%i unidades pagan %i', (n, pagadas) => {
    expect(aCobrar(18000, n, true)).toBe(18000 * pagadas)
    expect(aCobrar(18000, n)).toBe(18000 * n)
    expect(faltaUnoDelDosPorUno(n, true)).toBe(n % 2 === 1)
    expect(faltaUnoDelDosPorUno(n)).toBe(false)
    for (const [clave, precio] of [['ajiaco', 18000], [K_GANADOR, 18000], [K_VARIANTE, 7000]] as const) {
      expect(totalDe(lineas({ [clave]: n }))).toBe(precio * pagadas)
      // La revisión contra la base hace la misma cuenta que la pantalla.
      const congelados = congelar([clave], {}, con2x1, AHORA.getTime())
      expect(revisar({ [clave]: n }, promo2x1, con2x1, congelados)).toMatchObject({ seEnvia: true, totalVisto: precio * pagadas })
    }
  })
  it('el mensaje cuadra línea por línea con el total', () => {
    const ls = lineas({ ajiaco: 3, [K_GANADOR]: 1, [K_VARIANTE]: 2 })
    expect(ls.map(subtotalDe)).toEqual([36000, 18000, 7000])
    const msg = mensajePedido({
      restauranteNombre: 'X', nota: '', sinConfirmar: false, total: totalDe(ls),
      lineas: ls.map(l => ({ nombre: l.plato.nombre, cantidad: l.cantidad, precioUnitario: precioUnitario(l), etiqueta: l.promo!.etiqueta, dosPorUno: l.promo!.dosPorUno })),
    })
    expect(msg.split('\n').slice(1)).toEqual(['- 3 ajiaco (2x1) $36.000', '- 1 ajiaco $18.000', '- 2 jugo (2x1) $7.000', 'Total: $61.000'])
  })
  it.each(['ajiaco', K_GANADOR])('empieza con el plato ya pedido (%s): una unidad sigue igual, con dos baja y se avisa', (k) => {
    expect(revisar({ [k]: 1 }, promo2x1)).toMatchObject({ seEnvia: true, cambioPrecio: false, totalVisto: 18000 })
    expect(revisar({ [k]: 2 }, promo2x1)).toMatchObject({ seEnvia: false, cambioPrecio: true, totalVisto: 36000 })
  })
  it.each(['ajiaco', K_GANADOR])('termina con el plato ya pedido (%s): con una unidad nada cambia, con dos se avisa', (k) => {
    const congelados = congelar([k], {}, con2x1, AHORA.getTime())
    expect(revisar({ [k]: 1 }, menu(), con2x1, congelados)).toMatchObject({ seEnvia: true, totalVisto: 18000 })
    expect(revisar({ [k]: 2 }, menu(), con2x1, congelados)).toMatchObject({ seEnvia: false, cambioPrecio: true, totalVisto: 18000 })
    expect(revisar({ [k]: 3 }, menu(), con2x1, congelados)).toMatchObject({ seEnvia: false, cambioPrecio: true, totalVisto: 36000 })
  })
  it('no se suma a un descuento: gana el descuento', () => {
    expect(totalDe(lineas({ ajiaco: 2 }, { ...con2x1, effDiscount: () => 20 }))).toBe(28800)
  })
  it('los botones van de dos en dos, y con cantidad impar completan la pareja', () => {
    expect([0, 1, 2, 3].map(n => pasoDeCantidad(n, true))).toEqual([2, 1, 2, 1])
    expect([0, 1, 2, 3].map(n => pasoDeCantidad(n, false))).toEqual([1, 1, 1, 1])
  })
})

describe('plato del día congelado', () => {
  const ctx = pantalla({ platoDia: dia() })
  const pedido = { [K_DIA]: 1 }
  it('sigue igual: se envía a su precio especial', () => {
    expect(revisar(pedido, menu({ platoDia: dia() }), ctx, agregado(ctx))).toMatchObject({ seEnvia: true, totalVisto: 12000 })
  })
  it.each<[string, object, number | undefined]>([
    ['cambió su precio', { platoDia: dia({ precioEspecial: 13000 }) }, 13000],
    ['ya es otro plato', { platoDia: dia({ id: 'jugo' }) }, undefined],
    ['lo apagaron', { platoDia: dia(), config: { whatsapp_activo: true, plato_dia_activo: false } }, undefined],
  ])('%s: se avisa con el precio de ahora', (_n, extra, precio) => {
    const r = revisar(pedido, menu(extra), ctx, agregado(ctx))
    expect(r).toMatchObject({ seEnvia: false, cambioPrecio: true })
    expect(r.congelados[K_DIA]?.precioUnitario).toBe(precio)
  })
  it('su horario terminó mientras armaba el pedido: conserva el precio', () => {
    const enHorario = dia({ horaInicio: '11:00', horaFin: '12:30' })
    expect(revisar(pedido, menu({ platoDia: enHorario }), ctx, agregado(ctx), new Date(2026, 0, 14, 12, 40)).seEnvia).toBe(true)
  })
  it('la pestaña quedó abierta desde ayer: el especial de ayer no vale fuera de horario', () => {
    const enHorario = dia({ horaInicio: '11:00', horaFin: '15:00' })
    expect(revisar(pedido, menu({ platoDia: enHorario }), ctx, agregado(ctx), new Date(2026, 0, 15, 20))).toMatchObject({ seEnvia: false, cambioPrecio: true })
  })
  it('una copia vieja lo mostró cuando ya no era su horario: no se respeta', () => {
    expect(revisar(pedido, menu({ platoDia: dia({ horaInicio: '08:00', horaFin: '11:00' }) }), ctx, agregado(ctx))).toMatchObject({ seEnvia: false, cambioPrecio: true })
  })
})
