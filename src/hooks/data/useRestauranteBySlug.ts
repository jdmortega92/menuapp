'use client'

import useSWR from 'swr'
import { createClient } from '@/lib/supabase-browser'

// Lanza si la lectura falla; null SOLO si la consulta salió bien y no hay fila
// (por eso maybeSingle: single() también da error con cero filas).
export async function fetchRestauranteBySlug(slug: string) {
  const supabase = createClient()
  const { data, error } = await supabase
    .from('restaurantes')
    .select('*')
    .eq('slug', slug)
    .maybeSingle()
  if (error) throw error
  return data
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
