'use client'

import useSWR from 'swr'
import { createClient } from '@/lib/supabase-browser'
import { claveMenu } from '@/lib/clavesMenu'
import { leerRestaurante } from '@/lib/lecturasMenu'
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

export const fetchRestauranteBySlug = (slug: string) => leerRestaurante(createClient(), slug)

export function useRestauranteBySlug(slug: string | null | undefined) {
  return useSWR(
    slug ? claveMenu.restaurante(slug) : null,
    () => fetchRestauranteBySlug(slug!),
    {
      revalidateOnFocus: true,
      dedupingInterval: 5000,
    }
  )
}
