'use client'

import useSWR from 'swr'
import { createClient } from '@/lib/supabase-browser'
import { claveMenu } from '@/lib/clavesMenu'
import { leerHorarios } from '@/lib/lecturasMenu'

export interface HorarioRestaurante {
  id: string
  restaurante_id: string
  dia: string
  hora_apertura: string
  hora_cierre: string
  cerrado: boolean
}

export const fetchHorarios = (restauranteId: string) => leerHorarios(createClient(), restauranteId)

export function useHorarios(restauranteId: string | null | undefined) {
  return useSWR(
    restauranteId ? claveMenu.horarios(restauranteId) : null,
    () => fetchHorarios(restauranteId!),
    {
      revalidateOnFocus: true,
      dedupingInterval: 5000,
    }
  )
}
