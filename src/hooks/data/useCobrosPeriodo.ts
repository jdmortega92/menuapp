'use client'

import useSWR from 'swr'
import { createClient } from '@/lib/supabase-browser'
import type { CobroDePeriodo } from '@/lib/suscripciones'

// Los cobros automaticos de TODAS las filas del restaurante, tambien las VOIDED
// (CIERRE 9). useFuentePago solo trae el metodo vivo, y quitar el Nequi no
// deshace un cobro que ya salio: sin esto la pagina ofreceria pagar y el
// checkout responderia 409. Mismas filas y misma regla que el checkout.
//
// Lanza si la lectura falla.
export async function fetchCobrosPeriodo(restauranteId: string): Promise<CobroDePeriodo[]> {
  const supabase = createClient()
  const { data, error } = await supabase
    .from('fuentes_pago')
    .select('ultimo_cobro_estado, ultimo_cobro_periodo')
    .eq('restaurante_id', restauranteId)
    .not('ultimo_cobro_periodo', 'is', null)
  if (error) throw error
  return (data as CobroDePeriodo[] | null) ?? []
}

export function useCobrosPeriodo(restauranteId: string | null | undefined) {
  return useSWR<CobroDePeriodo[]>(
    restauranteId ? ['cobros_periodo', restauranteId] : null,
    () => fetchCobrosPeriodo(restauranteId!),
    { revalidateOnFocus: true, dedupingInterval: 3000 }
  )
}
