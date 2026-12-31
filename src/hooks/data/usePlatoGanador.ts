'use client'

import useSWR, { SWRResponse } from 'swr'
import { createClient } from '@/lib/supabase-browser'
import { claveMenu } from '@/lib/clavesMenu'
import { leerPlatoGanador } from '@/lib/lecturasMenu'

export interface PlatoGanadorPublico {
  id: string
  nombre: string
  precio: number
  descripcion: string | null
  foto_url: string | null
  titulo: string
  // descripcionEspecial proviene de plato_ganador.descripcion (la fila del plato ganador),
  // NO de platos.descripcion. Son campos distintos en el join.
  descripcionEspecial: string | null
  varianteId: string | null
  variante: { id: string; nombre: string; precio: number } | null
}

export interface PlatoGanadorAdmin {
  id: string
  restaurante_id: string
  plato_id: string
  variante_id: string | null
  titulo: string
  descripcion: string | null
  activo: boolean
}

async function fetchPlatoGanadorAdmin(restauranteId: string): Promise<PlatoGanadorAdmin | null> {
  const supabase = createClient()
  const { data } = await supabase
    .from('plato_ganador')
    .select('*')
    .eq('restaurante_id', restauranteId)
    .maybeSingle()

  if (!data) return null
  return data as PlatoGanadorAdmin
}

interface UsePlatoGanadorFn {
  (restauranteId: string | null | undefined): SWRResponse<PlatoGanadorPublico | null, any>
  (
    restauranteId: string | null | undefined,
    options: { includeInactive: true },
  ): SWRResponse<PlatoGanadorAdmin | null, any>
}

const usePlatoGanadorImpl = (
  restauranteId: string | null | undefined,
  options?: { includeInactive?: boolean },
) => {
  const includeInactive = !!options?.includeInactive
  return useSWR<PlatoGanadorPublico | PlatoGanadorAdmin | null>(
    restauranteId ? claveMenu.ganador(restauranteId, includeInactive) : null,
    async () =>
      includeInactive
        ? fetchPlatoGanadorAdmin(restauranteId!)
        : leerPlatoGanador(createClient(), restauranteId!),
    {
      revalidateOnFocus: true,
      dedupingInterval: 5000,
    },
  )
}

export const usePlatoGanador: UsePlatoGanadorFn = usePlatoGanadorImpl as UsePlatoGanadorFn
