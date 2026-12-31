'use client'

import { useState } from 'react'
import { SWRConfig, unstable_serialize } from 'swr'
import MenuPublico from '@/components/menu-publico/MenuPublico'
import { claveMenu } from '@/lib/clavesMenu'
import type { DatosMenu } from '@/lib/lecturasMenu'

/** La copia del servidor como datos iniciales de los hooks del menú. Va por CLAVE
 *  (slug e id), no por hook: los datos de un restaurante no pueden salir en otro. */
export function copiaPorClave(slug: string, m: DatosMenu | null): Record<string, unknown> {
  if (!m) return {}
  const id = m.restaurante.id
  return {
    [unstable_serialize(claveMenu.restaurante(slug))]: m.restaurante,
    [unstable_serialize(claveMenu.cyp(id))]: m.cyp,
    [unstable_serialize(claveMenu.calif(id))]: m.calif,
    [unstable_serialize(claveMenu.platoDia(id))]: m.platoDia,
    [unstable_serialize(claveMenu.combos(id))]: m.combos,
    [unstable_serialize(claveMenu.promos(id))]: m.promos,
    [unstable_serialize(claveMenu.ganador(id))]: m.ganador,
    [unstable_serialize(claveMenu.config(id))]: m.config,
    [unstable_serialize(claveMenu.horarios(id))]: m.horarios,
  }
}

export default function MenuConCopia({ slug, copia }: { slug: string; copia: DatosMenu | null }) {
  const [fallback] = useState(() => copiaPorClave(slug, copia))
  return (
    <SWRConfig value={{ fallback, revalidateIfStale: true }}>
      <MenuPublico />
    </SWRConfig>
  )
}
