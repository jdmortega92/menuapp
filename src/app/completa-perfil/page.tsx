'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase-browser'
import { crearRestaurante } from '@/lib/crearRestaurante'
import { useAuth } from '@/hooks'
import AceptacionLegal from '@/components/AceptacionLegal'
import ErrorCarga from '@/components/ui/ErrorCarga'
import PhoneInput from '@/components/ui/PhoneInput'
import Select from '@/components/ui/Select'
import { TIPOS_NEGOCIO, MAX_TIPO_DETALLE } from '@/lib/tiposNegocio'

export default function CompletaPerfilPage() {
  const router = useRouter()
  const [error, setError] = useState('')
  const [cargando, setCargando] = useState(false)
  const [userEmail, setUserEmail] = useState('')
  const [userName, setUserName] = useState('')

  // Datos del negocio
  const [nombre, setNombre] = useState('')
  const [tipo, setTipo] = useState('')
  // Solo con tipo 'otro' (CIERRE P1): texto libre que ve el comensal.
  const [tipoDetalle, setTipoDetalle] = useState('')
  const [ciudad, setCiudad] = useState('')
  const [whatsapp, setWhatsapp] = useState('')


  useEffect(() => {
    const supabase = createClient()
    async function getUser() {
      const { data: { user } } = await supabase.auth.getUser()
      if (user) {
        setUserEmail(user.email || '')
        setUserName(user.user_metadata?.full_name || user.email?.split('@')[0] || '')
      } else {
        router.push('/login')
      }
    }
    getUser()
  }, [router])

  // Quien ya tiene restaurante no tiene nada que completar (CIERRE 9).
  const { restaurante: rest, errorRestaurante, sinRestaurante, mutateRestaurante } = useAuth()
  useEffect(() => {
    if (rest) router.replace('/dashboard')
  }, [rest, router])
  // Una vez abierto se queda: releer al volver a la pestaña no puede quitarle el
  // formulario a quien está escribiendo.
  const [mostrarForm, setMostrarForm] = useState(false)
  useEffect(() => {
    if (sinRestaurante) setMostrarForm(true)
  }, [sinRestaurante])

  async function handleCompletar(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    // Misma regla que /registro.
    if (whatsapp.length !== 10 || !whatsapp.startsWith('3')) {
      setError('El número de WhatsApp debe tener 10 dígitos y empezar con 3')
      return
    }
    setCargando(true)

    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      setError('Sesión expirada. Inicia sesión de nuevo.')
      setCargando(false)
      return
    }

    const resultado = await crearRestaurante(supabase, user.id, { nombre, tipo, tipoDetalle, ciudad, whatsapp })
    if (resultado === 'error') {
      setError('No pudimos guardar tu negocio. Revisa tu conexión e intenta de nuevo.')
      setCargando(false)
      return
    }

    if (resultado === 'creado') {
      // Correo de bienvenida (F3): fire-and-forget, nunca bloquea el flujo.
      fetch('/api/emails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tipo: 'bienvenida' }),
      }).catch(console.error)
    }

    router.push('/dashboard')
  }

  if (!mostrarForm && errorRestaurante) {
    return (
      <ErrorCarga
        titulo="No pudimos cargar tu cuenta"
        detalle="Revisa tu conexión e intenta de nuevo."
        onReintentar={() => mutateRestaurante()}
      />
    )
  }
  if (!mostrarForm || rest) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-primary)', fontSize: '13px', color: 'var(--text-secondary)' }}>
        Cargando...
      </div>
    )
  }

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
        background: 'var(--bg-primary)',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '400px',
          animation: 'fadeInUp 0.5s ease',
        }}
      >
        {/* Barra de progreso */}
        <div
          style={{
            display: 'flex',
            gap: '4px',
            marginBottom: '28px',
          }}
        >
          <div
            style={{
              flex: 1,
              height: '3px',
              borderRadius: '2px',
              background: 'var(--color-info)',
            }}
          />
          <div
            style={{
              flex: 1,
              height: '3px',
              borderRadius: '2px',
              background: 'var(--color-info)',
            }}
          />
          <div
            style={{
              flex: 1,
              height: '3px',
              borderRadius: '2px',
              background: 'var(--border-light)',
            }}
          />
        </div>

        {/* Título */}
        <h2
          style={{
            fontSize: '20px',
            fontWeight: 500,
            marginBottom: '4px',
            fontFamily: 'var(--font-body)',
          }}
        >
          Completa tu perfil
        </h2>
        <p
          style={{
            fontSize: '13px',
            color: 'var(--text-secondary)',
            marginBottom: '28px',
          }}
        >
          Cuéntanos sobre tu negocio para personalizar tu menú
        </p>

        {/* Google account info */}
        <div
          style={{
            background: 'var(--bg-secondary)',
            border: '1px solid var(--border-light)',
            borderRadius: 'var(--radius-md)',
            padding: '12px',
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            marginBottom: '24px',
          }}
        >
          <div
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '50%',
              background: 'var(--color-accent-light)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '14px',
              fontWeight: 600,
              color: 'var(--color-accent)',
              flexShrink: 0,
            }}
          >
            {userName.charAt(0).toUpperCase() || 'U'}
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: '13px', fontWeight: 500 }}>
              {userName}
            </div>
            <div style={{ fontSize: '11px', color: 'var(--text-tertiary)' }}>
              {userEmail}
            </div>
          </div>
          <div
            style={{
              fontSize: '11px',
              color: 'var(--color-green)',
            }}
          >
            Conectado
          </div>
        </div>

        {/* Formulario */}
        <form onSubmit={handleCompletar}>
          {/* Nombre del negocio */}
          <div style={{ marginBottom: '14px' }}>
            <label className="label">Nombre del negocio *</label>
            <input
              className="input"
              type="text"
              placeholder="Ej: La Parrilla de Juan"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              required
            />
          </div>

          {/* Tipo de negocio */}
          <div style={{ marginBottom: '14px' }}>
            <label className="label" id="tipo-negocio-label">Tipo de negocio *</label>
            <Select
              className="input"
              value={tipo}
              onChange={setTipo}
              options={TIPOS_NEGOCIO.map(t => ({ value: t.valor, label: t.label }))}
              placeholder="Selecciona"
              required
              ariaLabelledBy="tipo-negocio-label"
            />
            {tipo === 'otro' && (
              <div style={{ marginTop: '10px' }}>
                <label className="label" htmlFor="tipo-detalle">¿Qué tipo de negocio es?</label>
                <input id="tipo-detalle" className="input" type="text" placeholder="Ej: Floristería"
                  maxLength={MAX_TIPO_DETALLE} value={tipoDetalle} onChange={(e) => setTipoDetalle(e.target.value)} />
              </div>
            )}
          </div>

          {/* Ciudad */}
          <div style={{ marginBottom: '14px' }}>
            <label className="label">Ciudad *</label>
            <input
              className="input"
              type="text"
              placeholder="Ej: Medellín"
              value={ciudad}
              onChange={(e) => setCiudad(e.target.value)}
              required
            />
          </div>

          {/* WhatsApp */}
          <div style={{ marginBottom: '28px' }}>
            <label className="label">WhatsApp del negocio *</label>
            <PhoneInput value={whatsapp} onChange={setWhatsapp} required />
          </div>

          {/* Error */}
          {error && (
            <div
              style={{
                background: 'var(--color-danger-light)',
                color: 'var(--color-danger)',
                padding: '12px',
                borderRadius: 'var(--radius-sm)',
                fontSize: '13px',
                marginBottom: '16px',
                textAlign: 'center',
              }}
            >
              {error}
            </div>
          )}

          {/* Botón */}
          <button
            type="submit"
            disabled={cargando}
            className="btn-primary"
            style={{
              width: '100%',
              opacity: cargando ? 0.7 : 1,
              cursor: cargando ? 'not-allowed' : 'pointer',
            }}
          >
            {cargando ? 'Guardando...' : 'Continuar'}
          </button>
          <AceptacionLegal />

          <p
            style={{
              textAlign: 'center',
              marginTop: '12px',
              fontSize: '11px',
              color: 'var(--text-tertiary)',
            }}
          >
            Solo toma 30 segundos
          </p>
        </form>
      </div>
    </div>
  )
}