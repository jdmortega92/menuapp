'use client'

import useSWR from 'swr'
import { createClient } from '@/lib/supabase-browser'

export interface ReferidoRow {
  id: string
  estado: string
  beneficio_aplicado: string | null
  created_at: string
  referido_id: string | null
  /** Nombre del restaurante referido. null = no se pudo leer o ya no existe. */
  nombre: string | null
}

// El nombre llega por función y no por join (CIERRE 8b): el dueño solo puede leer
// SU fila de restaurantes.
async function fetchReferidos(restauranteId: string): Promise<ReferidoRow[]> {
  const supabase = createClient()
  const [referidos, nombres] = await Promise.all([
    supabase
      .from('referidos')
      .select('*')
      .eq('referidor_id', restauranteId)
      .order('created_at', { ascending: false }),
    supabase.rpc('nombres_mis_referidos'),
  ])
  const porId = new Map<string, string>(
    ((nombres.data ?? []) as { referido_id: string; nombre: string }[]).map(n => [n.referido_id, n.nombre])
  )
  return (referidos.data ?? []).map((r: any) => ({ ...r, nombre: porId.get(r.referido_id) ?? null }))
}

export function useReferidos(restauranteId: string | null | undefined) {
  return useSWR(
    restauranteId ? ['referidos', restauranteId] : null,
    () => fetchReferidos(restauranteId!),
    {
      revalidateOnFocus: true,
      dedupingInterval: 5000,
    }
  )
}
