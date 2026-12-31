import { parseCartKey, precioEfectivo } from '@/lib/cart'
import type { PreciosPromos } from '@/lib/promoIndices'
import { isCurrentlyVisible } from '@/lib/visibility'

// ── Precio de cada línea del pedido (CIERRE 10: antes dentro de useCart) ──
// PURO. La MISMA cuenta para lo que se ve y para lo recién leído de la base.
//
// Líneas normales: su promo se deriva en vivo (BL.27). Líneas con source
// ('dia'/'ganador'): el precio se congela al agregarlas, para que no cambie bajo
// los dedos del comensal; se vuelve a mirar al abrir "Tu pedido" y al enviar.

export interface PromoLinea {
  /** Precio de UNA unidad. En un 2x1 es el precio normal: lo gratis lo resta aCobrar. */
  precioUnitario: number
  etiqueta: string
  dosPorUno?: boolean
  /** Cuándo se agregó (ms). Dice si el plato del día estaba en su horario. */
  desde?: number
}

export interface ContextoPrecios extends PreciosPromos {
  /** Platos y combos visibles. */
  platos: any[]
  platoDia: any
}

export interface LineaPedido {
  plato: any
  variante?: any
  cantidad: number
  promo?: PromoLinea
  cartKey: string
}

// ── 2x1 (CIERRE 10b) ──
// Por LINEA del pedido: dos variantes, o el mismo plato tocado en "plato ganador" y en
// el listado, son líneas distintas y no forman pareja entre ellas.

/** Lo que se cobra por `cantidad` unidades. UNICA cuenta: bandeja, "Tu pedido", revisión
 *  antes de enviar, registro y mensaje de WhatsApp. En 2x1 se paga una de cada dos,
 *  redondeando hacia arriba: una sola unidad nunca sale a mitad de precio. */
export const aCobrar = (precio: number, cantidad: number, dosPorUno = false): number =>
  precio * (dosPorUno ? Math.ceil(cantidad / 2) : cantidad)

/** Con cantidad impar, la próxima unidad del 2x1 sale gratis. */
export const faltaUnoDelDosPorUno = (cantidad: number, dosPorUno = false): boolean => dosPorUno && cantidad % 2 === 1

/** Cuánto suman o restan los botones: de dos en dos en un 2x1. Con cantidad impar (la
 *  promo empezó con el plato ya pedido) uno solo, para completar la pareja. */
export const pasoDeCantidad = (cantidad: number, dosPorUno: boolean): 1 | 2 => dosPorUno && cantidad % 2 === 0 ? 2 : 1

/** La promo de una línea con estos precios. Orden: día, descuento, 2x1; se aplica
 *  la primera y nunca se suman. El plato del día vale si estaba en su horario AL AGREGARLO: que la ventana termine
 *  mientras el comensal arma el pedido no le sube el precio. */
export function promoDeLinea(cartKey: string, ctx: ContextoPrecios, desde: number): PromoLinea | undefined {
  const { platoId, varianteId, source } = parseCartKey(cartKey)
  const dia = ctx.platoDia
  if (
    source === 'dia' && dia?.id === platoId
    && (!dia.varianteId || !varianteId || dia.varianteId === varianteId)
    && isCurrentlyVisible({ horaInicio: dia.horaInicio, horaFin: dia.horaFin, ahora: new Date(desde) })
  ) {
    return { precioUnitario: dia.precioEspecial, etiqueta: 'Plato del día', desde }
  }
  const plato = ctx.platos.find((p: any) => p.id === platoId)
  if (!plato) return undefined
  const base = precioEfectivo(plato, varianteId)
  const pct = ctx.effDiscount(platoId, varianteId ?? null)
  if (pct > 0) return { precioUnitario: Math.round(base * (1 - pct / 100)), etiqueta: `${pct}% OFF`, desde }
  if (ctx.has2x1(platoId, varianteId ?? null)) return { precioUnitario: base, etiqueta: '2x1', dosPorUno: true, desde }
  return undefined
}

/** Un pedido no dura más que esto: con la pestaña abierta desde ayer, el plato del día
 *  de ayer no vale hoy. */
const MAX_CONGELADO_MS = 12 * 60 * 60 * 1000

/** Los precios congelados de las líneas con source, según `ctx`. */
export function congelar(
  cartKeys: string[], previos: Record<string, PromoLinea>, ctx: ContextoPrecios, ahora: number,
): Record<string, PromoLinea> {
  const nuevos: Record<string, PromoLinea> = {}
  for (const k of cartKeys) {
    if (!parseCartKey(k).source) continue
    const desde = previos[k]?.desde ?? ahora
    const promo = promoDeLinea(k, ctx, ahora - desde < MAX_CONGELADO_MS ? desde : ahora)
    if (promo) nuevos[k] = promo
  }
  return nuevos
}

/** Una línea cuyo plato o variante ya no existe no sale. La cantidad NO se toca: una
 *  promo que se acabó queda como N unidades a precio normal. */
export function lineasPedido(
  pedido: Record<string, number>, congelados: Record<string, PromoLinea>, ctx: ContextoPrecios,
): LineaPedido[] {
  return Object.entries(pedido).flatMap(([cartKey, cantidad]) => {
    const { platoId, varianteId, source } = parseCartKey(cartKey)
    const plato = ctx.platos.find((p: any) => p.id === platoId)
    if (!plato) return []
    const variante = varianteId ? plato.variantes?.find((v: any) => v.id === varianteId) : undefined
    if (varianteId && !variante) return []
    return [{ plato, variante, cantidad, promo: source ? congelados[cartKey] : promoDeLinea(cartKey, ctx, 0), cartKey }]
  })
}

export const precioUnitario = (l: LineaPedido): number =>
  l.promo ? l.promo.precioUnitario : (l.variante ? l.variante.precio : l.plato.precio)

export const subtotalDe = (l: LineaPedido): number => aCobrar(precioUnitario(l), l.cantidad, l.promo?.dosPorUno)

export const totalDe = (lineas: LineaPedido[]): number => lineas.reduce((suma, l) => suma + subtotalDe(l), 0)

/** true si alguna línea que se puede pedir no estaba en pantalla con ese precio. */
export function preciosCambiaron(vistas: LineaPedido[], frescas: LineaPedido[]): boolean {
  return frescas.some(f => {
    const vista = vistas.find(v => v.cartKey === f.cartKey)
    // El subtotal también: un 2x1 cambia lo que se paga sin cambiar el precio de una unidad.
    return !vista || precioUnitario(vista) !== precioUnitario(f) || subtotalDe(vista) !== subtotalDe(f)
  })
}
