'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase-browser'
import { estadoRestaurante } from '@/lib/estadoRestaurante'
import type { Usuario, ConfigRestaurante } from '@/types'
import { useRestauranteByUserId } from './data/useRestauranteByUserId'

// Google guarda el nombre en full_name.
const nombreDe = (m: { nombre?: string; full_name?: string } | undefined) => m?.nombre || m?.full_name || ''

// ── useAuth: estado del usuario ──
export function useAuth() {
  const [usuario, setUsuario] = useState<Usuario | null>(null)
  const [sessionCargando, setSessionCargando] = useState(true)

  useEffect(() => {
    const supabase = createClient()
    let isMounted = true // Flag para prevenir updates en componentes desmontados

    async function obtenerSesion() {
      // getSession() lee del storage local sin adquirir lock (más rápido y sin conflictos)
      // A diferencia de getUser() que siempre hace una llamada al servidor
      const { data: { session } } = await supabase.auth.getSession()
      const user = session?.user

      if (!isMounted) return // Cleanup: si el componente se desmontó, no actualizar estado

      if (user) {
        setUsuario({
          id: user.id,
          email: user.email || '',
          nombre: nombreDe(user.user_metadata),
          created_at: user.created_at,
        })
      }

      if (isMounted) setSessionCargando(false)
    }

    obtenerSesion()

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (_event, session) => {
        if (!isMounted) return

        if (session?.user) {
          setUsuario({
            id: session.user.id,
            email: session.user.email || '',
            nombre: nombreDe(session.user.user_metadata),
            created_at: session.user.created_at,
          })
        } else {
          setUsuario(null)
        }
      }
    )

    return () => {
      isMounted = false
      subscription.unsubscribe()
    }
  }, [])

  const { data: restaurante, error, isLoading: restauranteCargando, isValidating, mutate: mutateRestaurante } = useRestauranteByUserId(usuario?.id ?? null)

  // errorRestaurante: la lectura falló y no hay restaurante que mostrar (CIERRE
  // 6b). sinRestaurante: se leyó bien y NO tiene (CIERRE 9). `restaurante: null`
  // por sí solo no dice cuál de los dos es, ni si todavía está cargando.
  const { errorRestaurante, sinRestaurante } = estadoRestaurante({
    sesionCargando: sessionCargando,
    hayUsuario: !!usuario,
    restaurante,
    hayError: !!error,
    validando: restauranteCargando || isValidating,
  })

  // SWR reintenta solo tras un fallo y vuelve a poner isLoading: sin el
  // !errorRestaurante la página alternaría entre el error y "Cargando...".
  const cargando = sessionCargando || (!!usuario && restauranteCargando && !errorRestaurante)

  return { usuario, restaurante: restaurante ?? null, cargando, errorRestaurante, sinRestaurante, mutateRestaurante }
}

// ── useConfig: configuración del restaurante ──
export function useConfig() {
  const [config, setConfig] = useState<ConfigRestaurante | null>(null)
  const [cargando, setCargando] = useState(true)

  async function cargarConfig(restauranteId: string) {
    const supabase = createClient()
    const { data } = await supabase
      .from('config_restaurante')
      .select('*')
      .eq('restaurante_id', restauranteId)
      .single()

    if (data) setConfig(data)
    setCargando(false)
  }

  async function actualizarConfig(
    restauranteId: string,
    campo: keyof ConfigRestaurante,
    valor: boolean
  ) {
    const supabase = createClient()
    await supabase
      .from('config_restaurante')
      .update({ [campo]: valor })
      .eq('restaurante_id', restauranteId)

    setConfig((prev) => prev ? { ...prev, [campo]: valor } : null)
  }

  return { config, cargando, cargarConfig, actualizarConfig }
}

// ── useOrigen: detectar QR o enlace web ──
export function useOrigen() {
  const [origen, setOrigen] = useState<'qr_mesa' | 'enlace_web'>('enlace_web')
  const [mesa, setMesa] = useState<string | null>(null)

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search)
      const qr = params.get('qr')

      if (qr) {
        setOrigen('qr_mesa')
        setMesa(qr)
      }
    }
  }, [])

  return { origen, mesa, esQR: origen === 'qr_mesa', esWeb: origen === 'enlace_web' }
}