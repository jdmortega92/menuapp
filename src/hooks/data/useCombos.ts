'use client'

import useSWR, { SWRResponse } from 'swr'
import { createClient } from '@/lib/supabase-browser'
import { claveMenu } from '@/lib/clavesMenu'
import { leerCombos } from '@/lib/lecturasMenu'
import type { DiaSemana, ComboPlatoRaw } from '@/types'

export interface ComboPublico {
  id: string
  nombre: string
  descripcion: string | null
  precio: number
  precioIndividual: number
  platos: string[]
  platosIds: string[]
  // ───── F8.5a — raw combo_platos (consumer enriches variante info) ─────
  comboPlatos: ComboPlatoRaw[]
  // ───── New fields ─────
  dias: DiaSemana[] | null
  horario_inicio: string | null
  horario_fin: string | null
}

export interface ComboAdmin {
  id: string
  restaurante_id: string
  nombre: string
  descripcion: string | null
  precio: number
  precio_individual: number
  activo: boolean
  dias: DiaSemana[] | null
  horario_inicio: string | null
  horario_fin: string | null
  combo_platos: { plato_id: string; variante_id: string | null; platos?: { nombre: string; precio: number } | null }[]
}

// Ambas lecturas lanzan si fallan: un fallo no es "sin combos".
export const fetchCombosPublic = (restauranteId: string) => leerCombos(createClient(), restauranteId)

export async function fetchCombosAdmin(restauranteId: string): Promise<ComboAdmin[]> {
  const supabase = createClient()
  const { data, error } = await supabase
    .from('combos')
    .select('*, combo_platos(plato_id, variante_id, platos(nombre, precio))')
    .eq('restaurante_id', restauranteId)
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as ComboAdmin[]
}

interface UseCombosFn {
  (restauranteId: string | null | undefined): SWRResponse<ComboPublico[], any>
  (
    restauranteId: string | null | undefined,
    options: { includeInactive: true },
  ): SWRResponse<ComboAdmin[], any>
}

const useCombosImpl = (
  restauranteId: string | null | undefined,
  options?: { includeInactive?: boolean },
) => {
  const includeInactive = !!options?.includeInactive
  return useSWR<ComboPublico[] | ComboAdmin[]>(
    restauranteId ? claveMenu.combos(restauranteId, includeInactive) : null,
    async () =>
      includeInactive
        ? fetchCombosAdmin(restauranteId!)
        : fetchCombosPublic(restauranteId!),
    {
      revalidateOnFocus: true,
      dedupingInterval: 5000,
    },
  )
}

export const useCombos: UseCombosFn = useCombosImpl as UseCombosFn
