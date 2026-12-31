'use client'

import useSWR, { SWRResponse } from 'swr'
import { createClient } from '@/lib/supabase-browser'
import { claveMenu } from '@/lib/clavesMenu'
import { leerPlatoDelDia } from '@/lib/lecturasMenu'

export interface PlatoDelDiaPublico {
  id: string
  nombre: string
  precio: number
  precioEspecial: number
  descripcion: string | null
  horaInicio: string | null
  horaFin: string | null
  varianteId: string | null
  variante: { id: string; nombre: string; precio: number } | null
}

export interface PlatoDelDiaAdmin {
  id: string
  restaurante_id: string
  plato_id: string
  variante_id: string | null
  precio_especial: number
  horario_inicio: string | null
  horario_fin: string | null
  activo: boolean
  fecha: string | null
}

async function fetchPlatoDelDiaAdmin(restauranteId: string): Promise<PlatoDelDiaAdmin | null> {
  const supabase = createClient()
  const { data } = await supabase
    .from('plato_del_dia')
    .select('*')
    .eq('restaurante_id', restauranteId)
    .maybeSingle()

  if (!data) return null
  return data as PlatoDelDiaAdmin
}

interface UsePlatoDelDiaFn {
  (restauranteId: string | null | undefined): SWRResponse<PlatoDelDiaPublico | null, any>
  (
    restauranteId: string | null | undefined,
    options: { includeInactive: true },
  ): SWRResponse<PlatoDelDiaAdmin | null, any>
}

const usePlatoDelDiaImpl = (
  restauranteId: string | null | undefined,
  options?: { includeInactive?: boolean },
) => {
  const includeInactive = !!options?.includeInactive
  return useSWR<PlatoDelDiaPublico | PlatoDelDiaAdmin | null>(
    restauranteId ? claveMenu.platoDia(restauranteId, includeInactive) : null,
    async () =>
      includeInactive
        ? fetchPlatoDelDiaAdmin(restauranteId!)
        : leerPlatoDelDia(createClient(), restauranteId!),
    {
      revalidateOnFocus: true,
      dedupingInterval: 5000,
    },
  )
}

export const usePlatoDelDia: UsePlatoDelDiaFn = usePlatoDelDiaImpl as UsePlatoDelDiaFn
