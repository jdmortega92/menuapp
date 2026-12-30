'use client'

import type { ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { sinTraduccion } from '@/lib/rutas'

// Envuelve toda la app desde el layout raiz. El motivo del bloqueo esta en lib/rutas.
export default function ZonaTraduccion({ children }: { children: ReactNode }) {
  const bloquear = sinTraduccion(usePathname())
  return (
    <div translate={bloquear ? 'no' : undefined} className={bloquear ? 'notranslate' : undefined}>
      {children}
    </div>
  )
}
