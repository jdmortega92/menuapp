'use client'

import dynamic from 'next/dynamic'
import { usePathname } from 'next/navigation'
import { useBorradoEnPantalla } from '@/lib/cuenta/borradoEnPantalla'
import { esRutaDe, RUTAS_DUENO } from '@/lib/rutas'

const WidgetOnboarding = dynamic(() => import('@/components/WidgetOnboarding'), { ssr: false })

/**
 * Provider del widget de onboarding.
 *
 * Renderiza el OnboardingChecklist en todas las rutas privadas (dashboard, menu,
 * qr, config, etc.), permitiendo al usuario seguir el flujo del checklist sin
 * tener que volver siempre al dashboard.
 *
 * El widget se actualiza automáticamente vía Supabase Realtime: cualquier
 * INSERT/UPDATE/DELETE en las tablas relevantes (categorias, platos, horarios,
 * visitas_menu, restaurantes) dispara un re-cálculo en tiempo real.
 *
 * No renderiza nada, ni lee la sesión ni consulta la base, si:
 * - La ruta actual no es privada (login, registro, menú público)
 * - Hay un borrado de cuenta en curso o terminado en pantalla
 */
export default function OnboardingProvider() {
  const pathname = usePathname()
  const borrando = useBorradoEnPantalla()

  if (borrando) return null
  if (!esRutaDe(pathname, RUTAS_DUENO)) return null

  return <WidgetOnboarding />
}