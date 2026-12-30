'use client'

import { useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { mutate } from 'swr'
import { Check, Star } from 'lucide-react'
import Icono from '@/components/ui/Icono'
import Modal from '@/components/ui/Modal'
import { useCierreDiferido } from '@/hooks/useCierreDiferido'
import { createClient } from '@/lib/supabase-browser'

// Modal de calificación (se apila SOBRE el detalle de plato: stackLevel={1}).
// Estado del formulario (estrellas/tags/comentario/enviada) vive AQUÍ: el
// render condicional del padre monta una instancia fresca por apertura, lo que
// reemplaza el reset manual que antes hacía el botón "Calificar este plato".
// El insert + mutate del aggregate viven aquí; el prepend optimista a las
// reseñas del detalle sale por onResenaCreada.
export default function CalificarModal({
  plato,
  mostrarFotos,
  restauranteId,
  restauranteNombre,
  color,
  themeClass,
  themeStyle,
  onClose,
  onResenaCreada,
}: {
  plato: any
  /** Mismo gate de fotos que el resto del menu publico (lib/fotosGate). Sin
   *  el, este modal mostraba la foto aunque el plan la ocultara (BL.42). */
  mostrarFotos: boolean
  restauranteId: string
  restauranteNombre: string
  color: string
  themeClass: string
  themeStyle: CSSProperties
  onClose: () => void
  onResenaCreada: (resena: any) => void
}) {
  const [calEstrellas, setCalEstrellas] = useState(0)
  const [calTags, setCalTags] = useState<string[]>([])
  const [calComentario, setCalComentario] = useState('')
  const [calEnviada, setCalEnviada] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [fallo, setFallo] = useState(false)
  const idResena = useRef<string | null>(null)
  const cerrarLuego = useCierreDiferido(onClose)

  const tagsDisponibles = [
    { id: 'buena_porcion', label: 'Buena porción' },
    { id: 'buen_sabor', label: 'Buen sabor' },
    { id: 'buena_presentacion', label: 'Buena presentación' },
    { id: 'buen_precio', label: 'Buen precio' },
    { id: 'rapido', label: 'Rápido' },
    { id: 'fresco', label: 'Fresco' },
  ]
  const textoEstrellas = ['', 'Malo', 'Regular', 'Bueno', 'Muy bueno', 'Excelente']

  function toggleTag(id: string) {
    setCalTags(calTags.includes(id) ? calTags.filter(t => t !== id) : [...calTags, id])
  }

  async function enviarCalificacion() {
    if (calEstrellas === 0 || enviando) return
    setEnviando(true)
    setFallo(false)
    // El id nace aquí y se conserva entre intentos: si la reseña se guardó y solo se
    // perdió la respuesta, reintentar choca con ese id (23505) en vez de duplicarla.
    idResena.current ??= crypto.randomUUID()
    const resena = {
      id: idResena.current,
      plato_id: plato.id,
      restaurante_id: restauranteId,
      estrellas: calEstrellas,
      tags: calTags,
      comentario: calComentario || null,
    }
    const { error } = await createClient().from('calificaciones').insert(resena)
    setEnviando(false)
    if (error && error.code !== '23505') {
      console.error('Error al guardar la calificación:', error)
      setFallo(true)
      return
    }

    // Se ve al cerrar este modal, sin recargar el plato.
    onResenaCreada({ ...resena, created_at: new Date().toISOString() })
    void mutate(['calificaciones-aggregate', restauranteId])
    setCalEnviada(true)
    cerrarLuego(2000)
  }

  // ===== Estado 2: Confirmación de envío =====
  if (calEnviada) {
    return (
      <Modal
        isOpen={true}
        onClose={onClose}
        maxWidth={440}
        showClose={false}
        themeClass={themeClass}
        themeStyle={themeStyle}
        stackLevel={1}
      >
        <div style={{ textAlign: 'center', padding: '20px 0' }}>
          <div style={{ marginBottom: '12px', color: 'var(--theme-text)' }}><Icono icono={Check} size={40} /></div>
          <div style={{
            fontSize: '18px',
            fontWeight: 'var(--theme-title-weight)' as any,
            fontFamily: 'var(--theme-font-display)',
            letterSpacing: 'var(--theme-title-letter-spacing)',
            textTransform: 'var(--theme-title-transform)' as any,
            color: 'var(--theme-text)',
            marginBottom: '6px',
          }}>
            ¡Gracias!
          </div>
          <div style={{ fontSize: '13px', color: 'var(--theme-text-muted)' }}>Tu calificación ayuda a otros comensales</div>
        </div>
      </Modal>
    )
  }

  // ===== Estado 1: Formulario =====
  return (
    <Modal
      isOpen={true}
      onClose={onClose}
      title="Calificar plato"
      maxWidth={500}
      themeClass={themeClass}
      themeStyle={themeStyle}
      stackLevel={1}
    >
      {/* Plato que va a calificar */}
      <div style={{ background: 'var(--theme-surface-muted)', border: '1px solid var(--theme-border)', borderRadius: 'var(--theme-radius-card)', padding: '12px', display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '24px' }}>
        <div style={{ width: '48px', height: '48px', borderRadius: '8px', background: 'var(--marca-tinte)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '18px', fontWeight: 500, color: color, flexShrink: 0, overflow: 'hidden' }}>
          {mostrarFotos && plato.foto_url ? (
            <img src={plato.foto_url} alt={plato.nombre} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          ) : plato.nombre.charAt(0)}
        </div>
        <div>
          <div style={{ fontSize: '14px', fontWeight: 500 }}>{plato.nombre}</div>
          <div style={{ fontSize: '12px', color: 'var(--theme-text-muted)', marginTop: '2px' }}>{restauranteNombre}</div>
        </div>
      </div>

      {/* Estrellas */}
      <div style={{ textAlign: 'center', marginBottom: '24px' }}>
        <div style={{ fontSize: '14px', fontWeight: 500, marginBottom: '12px' }}>¿Qué te pareció?</div>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '8px' }}>
          {[1, 2, 3, 4, 5].map(n => (
            <button key={n} type="button" onClick={() => setCalEstrellas(n)} aria-label={`${n} ${n === 1 ? 'estrella' : 'estrellas'}`} style={{
              width: '44px', height: '44px', padding: 0,
              background: 'transparent', border: 'none',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              cursor: 'pointer',
              color: n <= calEstrellas ? 'var(--tema-rating)' : 'var(--theme-border-strong)',
              transition: 'transform var(--transicion-ui)',
              transform: n <= calEstrellas ? 'scale(1.1)' : 'scale(1)',
            }}><Icono icono={Star} size={32} fill={n <= calEstrellas ? 'currentColor' : 'none'} /></button>
          ))}
        </div>
        {calEstrellas > 0 && <div style={{ fontSize: '13px', color: 'var(--theme-text-muted)' }}>{textoEstrellas[calEstrellas]}</div>}
      </div>

      {/* Tags rápidos */}
      <div style={{ marginBottom: '20px' }}>
        <div style={{ fontSize: '13px', fontWeight: 500, marginBottom: '10px' }}>¿Qué destacas? (opcional)</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {tagsDisponibles.map(tag => (
            <div key={tag.id} onClick={() => toggleTag(tag.id)} style={{
              padding: '8px 14px', borderRadius: '20px', fontSize: '12px', cursor: 'pointer',
              background: calTags.includes(tag.id) ? 'var(--theme-text)' : 'var(--theme-surface)',
              color: calTags.includes(tag.id) ? 'var(--theme-surface)' : 'var(--theme-text-muted)',
              border: calTags.includes(tag.id) ? '1px solid var(--theme-text)' : '1px solid var(--theme-border)',
              transition: 'all var(--transicion-ui)',
            }}>{tag.label}</div>
          ))}
        </div>
      </div>

      {/* Comentario */}
      <div style={{ marginBottom: '20px' }}>
        <div style={{ fontSize: '13px', fontWeight: 500, marginBottom: '6px' }}>Comentario (opcional)</div>
        <div style={{ position: 'relative' }}>
          <textarea value={calComentario} onChange={(e) => { if (e.target.value.length <= 200) setCalComentario(e.target.value) }}
            placeholder="Cuéntanos más sobre tu experiencia..."
            style={{
              width: '100%', padding: '12px', border: '1px solid var(--theme-border)', borderRadius: 'var(--theme-radius-image)',
              fontSize: '13px', fontFamily: 'var(--theme-font-body)', outline: 'none', resize: 'none', minHeight: '80px',
              background: 'var(--theme-surface)', color: 'var(--theme-text)',
            }} />
          <span style={{ position: 'absolute', right: '12px', bottom: '8px', fontSize: '10px', color: calComentario.length > 180 ? 'var(--tema-aviso)' : 'var(--theme-text-subtle)' }}>
            {`${calComentario.length}/200`}
          </span>
        </div>
      </div>

      {/* Enviar */}
      {fallo && (
        <div role="alert" style={{ fontSize: '13px', color: 'var(--tema-peligro)', textAlign: 'center', marginBottom: '12px' }}>
          No pudimos guardar tu calificación. Revisa tu conexión e intenta de nuevo.
        </div>
      )}
      <div onClick={enviarCalificacion} className="tap-cta" style={{
        opacity: enviando ? 0.6 : 1,
        background: calEstrellas > 0 ? 'var(--theme-text)' : 'var(--theme-border)',
        color: calEstrellas > 0 ? 'var(--theme-surface)' : 'var(--theme-text-subtle)',
        borderRadius: 'var(--theme-radius-button)', padding: '16px', textAlign: 'center',
        fontSize: '15px', fontWeight: 500, cursor: calEstrellas > 0 ? 'pointer' : 'default',
        marginBottom: '12px',
      }}>
        {enviando ? 'Enviando...' : 'Enviar calificación'}
      </div>

      <div style={{ textAlign: 'center', fontSize: '11px', color: 'var(--theme-text-subtle)' }}>
        Tu reseña es anónima y ayuda a otros comensales
      </div>
    </Modal>
  )
}
