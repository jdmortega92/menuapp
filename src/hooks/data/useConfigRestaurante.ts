'use client'

import useSWR from 'swr'
import { createClient } from '@/lib/supabase-browser'
import { claveMenu } from '@/lib/clavesMenu'
import { leerConfig } from '@/lib/lecturasMenu'
import type { ConfigRestaurante } from '@/types'

export interface ConfigRestaurantePublico extends ConfigRestaurante {
  // Columna existente en DB pero no incluida en ConfigRestaurante de '@/types'.
  sorprendeme_categorias?: string[]
}

export const fetchConfigRestaurante = (restauranteId: string) => leerConfig(createClient(), restauranteId)

export function useConfigRestaurante(restauranteId: string | null | undefined) {
  return useSWR(
    restauranteId ? claveMenu.config(restauranteId) : null,
    () => fetchConfigRestaurante(restauranteId!),
    {
      revalidateOnFocus: true,
      dedupingInterval: 5000,
    }
  )
}
