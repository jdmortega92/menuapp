'use client'

import useSWR, { SWRResponse } from 'swr'
import { createClient } from '@/lib/supabase-browser'
import type { TipoPromo, DiaSemana } from '@/types'

export interface PromoPublica {
  id: string
  nombre: string
  descripcion: string | null
  tipo: TipoPromo
  valor: number | null
  dias: DiaSemana[]
  platos: string[]
  platosIds: string[]
  // raw per-plato variante lock carry (NULL = todas las variantes). The public
  // modal resolves variante name + price inline from in-memory categorias via
  // precioEfectivo(), so no enriched shape is needed here.
  promoPlatos: { plato_id: string; variante_id: string | null }[]
}

export interface PromoAdmin {
  id: string
  restaurante_id: string
  nombre: string
  descripcion: string | null
  tipo: TipoPromo
  valor: number | null
  dias: DiaSemana[]
  activo: boolean
  promo_platos: { plato_id: string; variante_id: string | null; platos?: { nombre: string } | null }[]
}

// Ambas lecturas lanzan si fallan: un fallo no es "sin promociones".
export async function fetchPromosPublic(restauranteId: string): Promise<PromoPublica[]> {
  const supabase = createClient()
  const { data, error } = await supabase
    .from('promos')
    .select('*, promo_platos(plato_id, variante_id, platos(nombre))')
    .eq('restaurante_id', restauranteId)
    .eq('activo', true)
    .order('created_at', { ascending: false })

  if (error) throw error
  return ((data ?? []) as any[]).map((p) => ({
    id: p.id,
    nombre: p.nombre,
    descripcion: p.descripcion ?? null,
    tipo: p.tipo as TipoPromo,
    valor: p.valor ?? null,
    dias: (p.dias ?? []) as DiaSemana[],
    platos: (p.promo_platos ?? []).map((pp: any) => pp.platos?.nombre || 'Plato'),
    platosIds: (p.promo_platos ?? []).map((pp: any) => pp.plato_id),
    promoPlatos: (p.promo_platos ?? []).map((pp: any) => ({
      plato_id: pp.plato_id,
      variante_id: pp.variante_id ?? null,
    })),
  }))
}

export async function fetchPromosAdmin(restauranteId: string): Promise<PromoAdmin[]> {
  const supabase = createClient()
  const { data, error } = await supabase
    .from('promos')
    .select('*, promo_platos(plato_id, variante_id, platos(nombre))')
    .eq('restaurante_id', restauranteId)
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as PromoAdmin[]
}

interface UsePromosFn {
  (restauranteId: string | null | undefined): SWRResponse<PromoPublica[], any>
  (
    restauranteId: string | null | undefined,
    options: { includeInactive: true },
  ): SWRResponse<PromoAdmin[], any>
}

const usePromosImpl = (
  restauranteId: string | null | undefined,
  options?: { includeInactive?: boolean },
) => {
  const includeInactive = !!options?.includeInactive
  return useSWR<PromoPublica[] | PromoAdmin[]>(
    restauranteId ? ['promos', restauranteId, { includeInactive }] : null,
    async () =>
      includeInactive
        ? fetchPromosAdmin(restauranteId!)
        : fetchPromosPublic(restauranteId!),
    {
      revalidateOnFocus: true,
      dedupingInterval: 5000,
    },
  )
}

export const usePromos: UsePromosFn = usePromosImpl as UsePromosFn
