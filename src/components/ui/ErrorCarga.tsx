'use client'

import { useState } from 'react'
import type { CSSProperties } from 'react'
import { WifiOff } from 'lucide-react'
import Icono from '@/components/ui/Icono'
import Boton from '@/components/ui/Boton'

// Lectura fallida con "Reintentar" (CIERRE 7b). Un fallo de red nunca debe verse
// como "no hay nada". Formas:
//   pantalla = ocupa toda la vista (sin datos no hay página que mostrar)
//   bloque   = en lugar de una lista vacía
//   aviso    = franja compacta dentro de una página que sí cargó
// `publico`: colores del tema del restaurante (--theme-*), nunca el naranja de
// MenuApp. `className`/`style` llevan el tema cuando es pantalla completa.
export default function ErrorCarga({
  titulo,
  detalle,
  onReintentar,
  forma = 'pantalla',
  publico = false,
  className,
  style,
}: {
  titulo: string
  detalle?: string
  onReintentar: () => Promise<unknown>
  forma?: 'pantalla' | 'bloque' | 'aviso'
  publico?: boolean
  className?: string
  style?: CSSProperties
}) {
  const [reintentando, setReintentando] = useState(false)

  async function reintentar() {
    if (reintentando) return
    setReintentando(true)
    try {
      await onReintentar()
    } catch (e) {
      console.error('Error al reintentar:', e)
    } finally {
      setReintentando(false)
    }
  }

  const textoBoton = reintentando ? 'Reintentando...' : 'Reintentar'
  const boton = publico ? (
    <button type="button" onClick={reintentar} disabled={reintentando} className="tap-cta" style={{
      background: 'var(--theme-text)',
      color: 'var(--theme-bg)',
      border: 'none',
      borderRadius: 'var(--theme-radius-button)',
      padding: '12px 20px',
      fontSize: '14px',
      fontWeight: 500,
      fontFamily: 'inherit',
      cursor: reintentando ? 'default' : 'pointer',
      opacity: reintentando ? 0.6 : 1,
    }}>{textoBoton}</button>
  ) : (
    <Boton tamano={forma === 'pantalla' ? 'normal' : 'sm'} onClick={reintentar} disabled={reintentando}>{textoBoton}</Boton>
  )

  const colorTexto = publico ? 'var(--theme-text)' : 'var(--text-primary)'
  const colorDetalle = publico ? 'var(--theme-text-muted)' : 'var(--text-secondary)'

  if (forma === 'aviso') {
    return (
      <div role="alert" style={{
        background: publico ? 'var(--theme-surface)' : 'var(--bg-secondary)',
        border: `1px solid ${publico ? 'var(--tema-aviso)' : 'var(--color-warning)'}`,
        borderRadius: publico ? 'var(--theme-radius-card)' : 'var(--radius-sm)',
        padding: '12px',
        textAlign: 'center',
      }}>
        <div style={{ fontSize: '13px', color: colorTexto, marginBottom: '10px' }}>{titulo}</div>
        {boton}
      </div>
    )
  }

  const contenido = (
    <div role="alert" style={{ textAlign: 'center', padding: '30px 20px' }}>
      <div style={{ marginBottom: '12px', color: publico ? 'var(--theme-text-subtle)' : 'var(--text-tertiary)' }}><Icono icono={WifiOff} size={40} /></div>
      <div style={{ fontSize: forma === 'pantalla' ? '18px' : '14px', fontWeight: 500, color: colorTexto }}>{titulo}</div>
      {detalle && <div style={{ fontSize: '13px', color: colorDetalle, margin: '8px 0 16px' }}>{detalle}</div>}
      {boton}
    </div>
  )
  if (forma === 'bloque') return contenido
  return (
    <div className={className} style={{
      ...style,
      background: publico ? 'var(--theme-bg)' : 'var(--bg-primary)',
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
    }}>
      {contenido}
    </div>
  )
}
