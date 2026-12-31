'use client'

import useSWR from 'swr'
import { createClient } from '@/lib/supabase-browser'
import { claveMenu } from '@/lib/clavesMenu'
import { leerCalificaciones } from '@/lib/lecturasMenu'

export interface CalificacionAgregada {
  promedio: number
  count: number
}

export type CalificacionesPorPlato = Record<string, CalificacionAgregada>

export function useCalificacionesAggregate(restauranteId: string | null | undefined) {
  return useSWR(
    restauranteId ? claveMenu.calif(restauranteId) : null,
    () => leerCalificaciones(createClient(), restauranteId!),
    {
      revalidateOnFocus: true,
      dedupingInterval: 5000,
    }
  )
}
