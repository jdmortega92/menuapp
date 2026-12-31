// ── Promos vigentes por plato (CIERRE 10: antes dentro de usePromoIndices) ──
// PURO. Lo usan el menú en pantalla y la revisión del pedido antes de enviarlo:
// con dos cuentas distintas, el total confirmado no sería el que se ve.
// CHOKE POINT de gating: con `activas` en false (no es Pro, o promos apagadas) los
// índices quedan vacíos y cada superficie cae a "sin promoción".

export interface PreciosPromos {
  /** % de descuento para (plato, variante); 0 si no hay. */
  effDiscount: (platoId: string, varianteId: string | null) => number
  has2x1: (platoId: string, varianteId: string | null) => boolean
}

export function indicesPromos(promosVisibles: any[], activas: boolean): PreciosPromos {
  const indexar = (tipo: string) => {
    const idx = new Map<string, { varianteId: string | null; valor: number }[]>()
    if (!activas) return idx
    for (const promo of promosVisibles.filter((p: any) => p.tipo === tipo)) {
      for (const pp of promo.promoPlatos ?? []) {
        const lista = idx.get(pp.plato_id) ?? []
        lista.push({ varianteId: pp.variante_id ?? null, valor: promo.valor })
        idx.set(pp.plato_id, lista)
      }
    }
    return idx
  }
  const descuentos = indexar('descuento')
  const dosPorUno = indexar('dos_por_uno')
  // Una entrada aplica si es de esa variante, o si es null (todas las variantes).
  const aplican = (idx: ReturnType<typeof indexar>, platoId: string, varianteId: string | null) =>
    (idx.get(platoId) ?? []).filter(e => e.varianteId === varianteId || e.varianteId === null)
  return {
    // Defensivo: si varias aplican, la mayor.
    effDiscount: (platoId, varianteId) => aplican(descuentos, platoId, varianteId).reduce((max, e) => Math.max(max, e.valor), 0),
    has2x1: (platoId, varianteId) => aplican(dosPorUno, platoId, varianteId).length > 0,
  }
}
