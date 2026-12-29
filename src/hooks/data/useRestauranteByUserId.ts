'use client'

import useSWR from 'swr'
import { createClient } from '@/lib/supabase-browser'
import type { Restaurante } from '@/types'

// Lanza si la lectura falla; null SOLO si salió bien y no hay fila (por eso
// maybeSingle: single() también da error con cero filas). CIERRE 6b.
export async function fetchRestauranteByUserId(userId: string): Promise<Restaurante | null> {
  const supabase = createClient()
  const { data, error } = await supabase
    .from('restaurantes')
    .select('*')
    .eq('usuario_id', userId)
    .maybeSingle()
  if (error) throw error
  return (data as Restaurante | null) ?? null
}

export function useRestauranteByUserId(userId: string | null | undefined) {
  return useSWR<Restaurante | null>(
    userId ? ['restaurante', 'user', userId] : null,
    () => fetchRestauranteByUserId(userId!),
    {
      revalidateOnFocus: true,
      dedupingInterval: 5000,
    }
  )
}
