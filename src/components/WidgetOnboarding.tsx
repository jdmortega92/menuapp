'use client'

import { useAuth } from '@/hooks'
import { useOnboardingStatus } from '@/hooks/useOnboardingStatus'
import OnboardingChecklist from '@/components/OnboardingChecklist'

/** El checklist con sus lecturas. Aparte de OnboardingProvider para que fuera del
 *  panel no se monte, no consulte ni se descargue (CIERRE 10). */
export default function WidgetOnboarding() {
  const { restaurante: rest } = useAuth()
  const status = useOnboardingStatus(rest)
  return rest ? <OnboardingChecklist status={status} /> : null
}
