'use client'

import { usePathname } from 'next/navigation'
import { useAuth } from '@/hooks'
import { useOnboardingStatus } from '@/hooks/useOnboardingStatus'
import OnboardingChecklist from '@/components/OnboardingChecklist'
import { useBorradoEnPantalla } from '@/lib/cuenta/borradoEnPantalla'
import { esRutaDe, RUTAS_DUENO } from '@/lib/rutas'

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
 * No renderiza nada si:
 * - El usuario no está autenticado (no hay restaurante)
 * - La ruta actual no es privada (login, registro, menú público)
 * - Hay un borrado de cuenta en curso o terminado en pantalla
 */
export default function OnboardingProvider() {
  const pathname = usePathname()
  const { restaurante: rest } = useAuth()
  const onboardingStatus = useOnboardingStatus(rest)
  const borrando = useBorradoEnPantalla()

  if (!rest || borrando) return null
  if (!esRutaDe(pathname, RUTAS_DUENO)) return null

  return <OnboardingChecklist status={onboardingStatus} />
}