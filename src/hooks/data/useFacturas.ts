'use client'

import useSWR from 'swr'
import { createClient } from '@/lib/supabase-browser'
import type { Factura } from '@/types'

// Facturas del restaurante, más reciente primero. RLS solo deja leer las
// propias; las escrituras llegan por service role (webhook Wompi, F4.a-2).
// Lanza si la lectura falla: un fallo no puede verse como "no hay pagos".
export async function fetchFacturasByRestauranteId(restauranteId: string): Promise<Factura[]> {
  const supabase = createClient()
  const { data, error } = await supabase
    .from('facturas')
    .select('*')
    .eq('restaurante_id', restauranteId)
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data as Factura[] | null) ?? []
}

export function useFacturas(restauranteId: string | null | undefined) {
  return useSWR<Factura[]>(
    restauranteId ? ['facturas', restauranteId] : null,
    () => fetchFacturasByRestauranteId(restauranteId!),
    {
      revalidateOnFocus: true,
      dedupingInterval: 5000,
    }
  )
}
