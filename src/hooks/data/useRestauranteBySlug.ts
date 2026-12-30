'use client'

import useSWR from 'swr'
import { createClient } from '@/lib/supabase-browser'
import type { Restaurante } from '@/types'

/** Lo ÚNICO de un restaurante que ve el visitante (función menu_publico_por_slug,
 *  CIERRE 8b). Sin usuario_id, plan_expira ni datos de cobro. */
export type RestaurantePublico = Pick<Restaurante,
  'id' | 'slug' | 'nombre' | 'tipo' | 'tipo_detalle' | 'ciudad' | 'direccion' | 'descripcion'
  | 'whatsapp' | 'logo_url' | 'color_principal' | 'tema' | 'tema_fondo' | 'tema_superficie'
  | 'plan' | 'fue_pago'
> & {
  banner_url: string | null
  /** El plan venció hace poco y el menú sigue completo (lib/limiteGratis). */
  en_gracia: boolean
}

// Lanza si la lectura falla; null SOLO si la consulta salió bien y no hay fila
// (por eso maybeSingle: single() también da error con cero filas).
export async function fetchRestauranteBySlug(slug: string): Promise<RestaurantePublico | null> {
  const { data, error } = await createClient()
    .rpc('menu_publico_por_slug', { p_slug: slug })
    .maybeSingle()
  if (error) throw error
  return data as RestaurantePublico | null
}

export function useRestauranteBySlug(slug: string | null | undefined) {
  return useSWR(
    slug ? ['restaurante', 'slug', slug] : null,
    () => fetchRestauranteBySlug(slug!),
    {
      revalidateOnFocus: true,
      dedupingInterval: 5000,
    }
  )
}
