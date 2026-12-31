'use client'

import useSWR, { SWRResponse } from 'swr'
import { createClient } from '@/lib/supabase-browser'
import { claveMenu } from '@/lib/clavesMenu'
import { leerPromos } from '@/lib/lecturasMenu'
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
export const fetchPromosPublic = (restauranteId: string) => leerPromos(createClient(), restauranteId)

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
    restauranteId ? claveMenu.promos(restauranteId, includeInactive) : null,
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
