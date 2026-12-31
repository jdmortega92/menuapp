'use client'

import useSWR from 'swr'
import { createClient } from '@/lib/supabase-browser'
import { claveMenu } from '@/lib/clavesMenu'
import { leerCategoriasYPlatos } from '@/lib/lecturasMenu'

export const fetchCategoriasYPlatos = (restauranteId: string) => leerCategoriasYPlatos(createClient(), restauranteId)

export function useCategoriasYPlatos(restauranteId: string | null | undefined) {
  return useSWR(
    restauranteId ? claveMenu.cyp(restauranteId) : null,
    () => fetchCategoriasYPlatos(restauranteId!),
    {
      revalidateOnFocus: true,
      dedupingInterval: 5000,
    }
  )
}
