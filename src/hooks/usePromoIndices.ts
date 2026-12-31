'use client'

import { useMemo } from 'react'
import { indicesPromos } from '@/lib/promoIndices'

// ── usePromoIndices — índices de promos activas para DISPLAY público ──
// Consume promosVisibles (output de useMenuVisibility) + los gates de plan.
// `promosActivo` llega como parámetro (la página pasa config?.promos_activo);
// el hook NO re-lee config.
export function usePromoIndices({
  promosVisibles,
  esProPublico,
  promosActivo,
}: {
  promosVisibles: any[]
  esProPublico: boolean
  promosActivo: boolean | undefined
}) {
  const { effDiscount, has2x1 } = useMemo(
    () => indicesPromos(promosVisibles, esProPublico && !!promosActivo),
    [promosVisibles, esProPublico, promosActivo],
  )

  // Info para el pill de la tarjeta: min/max % aplicables sobre el plato (sobre sus
  // variantes con descuento, o el descuento único si no tiene variantes).
  function discountInfoCard(plato: any): { min: number; max: number; applies: boolean } {
    const tieneVar = plato.variantes && plato.variantes.length > 0
    const valores: number[] = []
    if (tieneVar) {
      for (const v of plato.variantes) {
        const d = effDiscount(plato.id, v.id)
        if (d > 0) valores.push(d)
      }
    } else {
      const d = effDiscount(plato.id, null)
      if (d > 0) valores.push(d)
    }
    if (valores.length === 0) return { min: 0, max: 0, applies: false }
    return { min: Math.min(...valores), max: Math.max(...valores), applies: true }
  }

  // ¿El plato tiene algún 2x1 aplicable (en cualquier variante, o null si no tiene)?
  // Para la lógica de pill de la tarjeta.
  function has2x1Card(plato: any): boolean {
    const tieneVar = plato.variantes && plato.variantes.length > 0
    if (tieneVar) return plato.variantes.some((v: any) => has2x1(plato.id, v.id))
    return has2x1(plato.id, null)
  }

  return { effDiscount, discountInfoCard, has2x1, has2x1Card }
}
