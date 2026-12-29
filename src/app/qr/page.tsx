'use client'

import { useState, useEffect, useRef } from 'react'
// lucide no trae iconos de marca (Instagram/Facebook): Camera y ThumbsUp son
// las metaforas mas cercanas; el label textual debajo desambigua.
import { Check, MessageCircle, Camera, ThumbsUp, ExternalLink } from 'lucide-react'
import Icono from '@/components/ui/Icono'
import Boton from '@/components/ui/Boton'
import ErrorCarga from '@/components/ui/ErrorCarga'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/hooks'
import { createClient } from '@/lib/supabase-browser'
import { urlMenuPublico, PUBLIC_HOST } from '@/lib/urls'
import QRCode from 'qrcode'
import BottomNav from '@/components/BottomNav'

export default function MiQRPage() {
  const router = useRouter()
  const { usuario, restaurante: rest, cargando, errorRestaurante, mutateRestaurante } = useAuth()
  const [copiado, setCopiado] = useState(false)
  const [tabFormato, setTabFormato] = useState<'mesa' | 'enlace'>('mesa')
  const [mesas, setMesas] = useState(8)

  const restaurante = {
    nombre: rest?.nombre || 'Mi restaurante',
    slug: rest?.slug || '',
  }
  // Sin restaurante cargado con slug real no hay QR ni acciones: un QR impreso
  // con un slug inventado no se puede corregir.
  const hayQR = restaurante.slug !== ''
  const qrCanvasRef = useRef<HTMLCanvasElement>(null)
  const [qrGenerado, setQrGenerado] = useState(false)
  // Lo codificado y lo mostrado salen de la misma fuente (lib/urls).
  const urlCompleta = hayQR ? urlMenuPublico(restaurante.slug) : ''
  const urlMenu = urlCompleta.replace(/^https:\/\//, '')

  /**
   * Marca el menú como compartido en la base de datos.
   * Esto completa el paso "Comparte tu menú" del onboarding.
   * Idempotente: si ya está marcado, no hace nada (ahorra requests).
   */
  async function marcarMenuComoCompartido() {
    if (!rest?.id || rest.menu_compartido === true) return

    const supabase = createClient()
    await supabase
      .from('restaurantes')
      .update({ menu_compartido: true })
      .eq('id', rest.id)
    // Refresca la fila cacheada para que el flag (y el checklist de onboarding)
    // se actualice sin reload, y el guard idempotente no re-escriba.
    mutateRestaurante()
  }

  useEffect(() => {
    if (qrCanvasRef.current && hayQR) {
      QRCode.toCanvas(qrCanvasRef.current, urlCompleta, {
        width: 200,
        margin: 2,
        color: { dark: '#1A1A18', light: '#FFFFFF' },
      }, () => setQrGenerado(true))
    }
  }, [hayQR, urlCompleta])

  // Marca el QR como generado en la base de datos al visitar esta página por primera vez.
  // Esto completa automáticamente el paso "Genera tu código QR" del onboarding.
  useEffect(() => {
    if (!rest?.id || rest.qr_generado === true) return

    async function marcarQRGenerado() {
      const supabase = createClient()
      await supabase
        .from('restaurantes')
        .update({ qr_generado: true })
        .eq('id', rest!.id)
      // Igual que marcarMenuComoCompartido: reflejar el flag sin reload.
      mutateRestaurante()
    }

    marcarQRGenerado()
  }, [rest?.id, rest?.qr_generado])

  function descargarQR(formato: 'png' | 'svg', url: string, nombre: string) {
    if (!hayQR) return
    // Descargar el QR cuenta como compartir (el usuario lo va a imprimir/usar)
    marcarMenuComoCompartido()

    if (formato === 'png') {
      QRCode.toDataURL(url, { width: 600, margin: 2, color: { dark: '#1A1A18', light: '#FFFFFF' } }, (err: any, dataUrl: string) => {
        if (err) return
        const link = document.createElement('a')
        link.download = `${nombre}.png`
        link.href = dataUrl
        link.click()
      })
    } else {
      QRCode.toString(url, { type: 'svg', width: 600, margin: 2, color: { dark: '#1A1A18', light: '#FFFFFF' } }, (err: any, svgString: string) => {
        if (err) return
        const blob = new Blob([svgString], { type: 'image/svg+xml' })
        const link = document.createElement('a')
        link.download = `${nombre}.svg`
        link.href = URL.createObjectURL(blob)
        link.click()
      })
    }
  }

  function compartirEnlace(red: string) {
    if (!hayQR) return
    const texto = `Mira el menú de ${restaurante.nombre}: ${urlCompleta}`

    // Marcar como compartido en el onboarding (fire-and-forget)
    marcarMenuComoCompartido()

    if (red === 'WhatsApp') {
      window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, '_blank')
    } else if (red === 'Facebook') {
      window.open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(urlCompleta)}`, '_blank')
    } else {
      navigator.share?.({ title: restaurante.nombre, text: texto, url: urlCompleta })
        .catch(() => { navigator.clipboard.writeText(urlCompleta) })
    }
  }

  useEffect(() => {
    if (!cargando && !usuario) {
      router.push('/login')
    }
  }, [cargando, usuario, router])

  function copiarEnlace() {
    if (!hayQR) return
    try {
      navigator.clipboard.writeText(urlCompleta)
    } catch {
      const input = document.createElement('input')
      input.value = urlCompleta
      document.body.appendChild(input)
      input.select()
      document.execCommand('copy')
      document.body.removeChild(input)
    }

    // Copiar el enlace cuenta como compartir (intención clara del usuario)
    marcarMenuComoCompartido()

    setCopiado(true)
    setTimeout(() => setCopiado(false), 2000)
  }
  if (usuario && errorRestaurante) {
    return (
      <ErrorCarga
        titulo="No pudimos cargar tu restaurante"
        detalle="Revisa tu conexión e intenta de nuevo."
        onReintentar={() => mutateRestaurante()}
      />
    )
  }

  if (cargando) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-primary)' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: '24px', fontWeight: 500, fontFamily: 'var(--font-display)' }}>Menu<span style={{ color: 'var(--color-accent)' }}>App</span></div>
          <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '8px' }}>Cargando...</div>
        </div>
      </div>
    )
  }

  if (!usuario) return null
  return (
    <div style={{ background: 'var(--bg-primary)', minHeight: '100vh' }}>
      <div style={{ maxWidth: '500px', minWidth: '320px', margin: '0 auto', paddingBottom: '80px' }}>

        {/* Header */}
        <div style={{ padding: '16px 20px 12px' }}>
          <div style={{ fontSize: '18px', fontWeight: 500 }}>Mi QR</div>
        </div>

        {/* QR grande */}
        <div style={{ padding: '0 20px', marginBottom: '16px' }}>
          <div className="card" style={{ padding: '24px', textAlign: 'center' }}>
            {hayQR ? (
              <div style={{ width: '200px', height: '200px', margin: '0 auto 16px', borderRadius: '12px', overflow: 'hidden', background: 'white', padding: '8px' }}>
                <canvas ref={qrCanvasRef} style={{ width: '100%', height: '100%' }} />
              </div>
            ) : (
              <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
                No pudimos encontrar tu restaurante. Revisa tu conexión y recarga la página.
              </div>
            )}

            <div style={{ fontSize: '15px', fontWeight: 500, marginBottom: '4px' }}>{restaurante.nombre}</div>
            <div style={{ fontSize: '13px', color: 'var(--color-accent)', marginBottom: '16px' }}>{urlMenu}</div>

            {/* Copiar enlace */}
            <div
              onClick={copiarEnlace}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: '6px',
                padding: '10px 20px', borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-light)', cursor: 'pointer',
                background: copiado ? 'var(--color-green-light)' : 'var(--bg-secondary)',
                color: copiado ? 'var(--color-green)' : 'var(--text-primary)',
                fontSize: '13px', fontWeight: 500, transition: 'all 0.2s',
              }}
            >
              {copiado ? <><Icono icono={Check} size={14} /> Enlace copiado</> : 'Copiar enlace'}
            </div>
          </div>
        </div>

        {/* URL personalizada */}
        <div style={{ padding: '0 20px', marginBottom: '16px' }}>
          <div className="card" style={{ padding: '14px' }}>
            <div style={{ fontSize: '13px', fontWeight: 500, marginBottom: '8px' }}>URL de tu menú</div>
            <div style={{
              display: 'flex', alignItems: 'center', gap: '0',
              border: '1px solid var(--border-light)', borderRadius: 'var(--radius-sm)', overflow: 'hidden',
            }}>
              <div style={{
                padding: '10px 12px', background: 'var(--bg-tertiary)',
                fontSize: '13px', color: 'var(--text-secondary)', whiteSpace: 'nowrap',
              }}>
                {PUBLIC_HOST}/
              </div>
              <input
                className="input"
                value={restaurante.slug}
                readOnly
                style={{ border: 'none', borderRadius: 0, fontSize: '13px', fontWeight: 500 }}
              />
            </div>
            <div style={{ fontSize: '11px', color: 'var(--text-tertiary)', marginTop: '6px' }}>
              Este es el enlace que compartes con tus clientes
            </div>
          </div>
        </div>

        {/* Tabs: QR para mesas / Enlace web */}
        <div style={{ padding: '0 20px', marginBottom: '12px' }}>
          <div style={{ display: 'flex', gap: 0 }}>
            {['mesa', 'enlace'].map((tab) => (
              <div key={tab} onClick={() => setTabFormato(tab as 'mesa' | 'enlace')}
                style={{
                  flex: 1, padding: '10px', textAlign: 'center', fontSize: '13px', cursor: 'pointer',
                  fontWeight: tabFormato === tab ? 500 : 400,
                  color: tabFormato === tab ? 'var(--color-accent)' : 'var(--text-tertiary)',
                  borderBottom: `2px solid ${tabFormato === tab ? 'var(--color-accent)' : 'var(--border-light)'}`,
                }}>
                {tab === 'mesa' ? 'QR para mesas' : 'Enlace web'}
              </div>
            ))}
          </div>
        </div>

        {/* QR para mesas */}
        {tabFormato === 'mesa' && (
          <div style={{ padding: '0 20px' }}>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '12px' }}>
              Cada mesa tiene su propio QR. El comensal escanea y ve el menú sin WhatsApp.
            </div>

            {/* Lista de mesas */}
            {Array.from({ length: mesas }).map((_, i) => (
              <div key={i} className="card" style={{
                padding: '12px 14px', display: 'flex', justifyContent: 'space-between',
                alignItems: 'center', marginBottom: '8px',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div style={{
                    width: '36px', height: '36px', borderRadius: '8px',
                    background: 'var(--bg-tertiary)', display: 'flex',
                    alignItems: 'center', justifyContent: 'center',
                    fontSize: '14px', fontWeight: 500, color: 'var(--text-secondary)',
                  }}>
                    {i + 1}
                  </div>
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 500 }}>Mesa {i + 1}</div>
                    <div style={{ fontSize: '11px', color: 'var(--text-tertiary)' }}>{urlMenu}?qr=mesa{i + 1}</div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '4px' }}>
                  <Boton variante="terciario" tamano="sm" disabled={!hayQR} onClick={() => descargarQR('png', `${urlCompleta}?qr=mesa${i + 1}`, `mesa-${i + 1}-${restaurante.slug}`)} style={{ padding: '0 8px' }}>PNG</Boton>
                  <Boton variante="terciario" tamano="sm" disabled={!hayQR} onClick={() => descargarQR('svg', `${urlCompleta}?qr=mesa${i + 1}`, `mesa-${i + 1}-${restaurante.slug}`)} style={{ padding: '0 8px' }}>SVG</Boton>
                </div>
              </div>
            ))}

            {/* Agregar mesa */}
            <div style={{ display: 'flex', gap: '8px', marginBottom: '14px' }}>
              <div onClick={() => setMesas(mesas + 1)} style={{
                flex: 1, border: '1px dashed var(--border-medium)', borderRadius: 'var(--radius-md)',
                padding: '14px', textAlign: 'center', cursor: 'pointer',
              }}>
                <span style={{ fontSize: '13px', color: 'var(--color-accent)' }}>+ Agregar mesa</span>
              </div>
              {mesas > 1 && (
                <div onClick={() => setMesas(mesas - 1)} style={{
                  flex: 1, border: '1px dashed var(--border-medium)', borderRadius: 'var(--radius-md)',
                  padding: '14px', textAlign: 'center', cursor: 'pointer',
                }}>
                  <span style={{ fontSize: '13px', color: 'var(--color-danger)' }}>- Quitar mesa</span>
                </div>
              )}
            </div>

            {/* Descargar todos */}
            <div onClick={async () => {
              if (!hayQR) return
              for (let i = 0; i < mesas; i++) {
                await new Promise(r => setTimeout(r, 300))
                descargarQR('png', `${urlCompleta}?qr=mesa${i + 1}`, `mesa-${i + 1}-${restaurante.slug}`)
              }
            }} style={{
              background: 'var(--text-primary)', borderRadius: 'var(--radius-md)',
              padding: '14px', display: 'flex', justifyContent: 'space-between',
              alignItems: 'center', cursor: 'pointer', marginBottom: '14px',
            }}>
              <div>
                <div style={{ fontSize: '13px', fontWeight: 500, color: 'var(--bg-secondary)' }}>Descargar todos los QR</div>
                <div style={{ fontSize: '11px', color: 'var(--bg-secondary)', opacity: 0.6, marginTop: '2px' }}>{mesas} mesas en PNG</div>
              </div>
              <span style={{ fontSize: '16px', color: 'var(--bg-secondary)' }}>↓</span>
            </div>

            {/* Tip */}
            <div style={{
              background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)',
              padding: '12px', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '14px',
            }}>
              Imprime los QR y pégalos en cada mesa. Cuando el comensal escanea, llega directo al menú y el pedido le aparece al mesero.
            </div>
          </div>
        )}

        {/* Enlace web */}
        {tabFormato === 'enlace' && (
          <div style={{ padding: '0 20px' }}>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '12px' }}>
              Comparte este enlace por redes sociales o WhatsApp. El cliente ve la presentación del restaurante y puede pedir por WhatsApp.
            </div>

            {/* Preview del enlace */}
            <div className="card" style={{ padding: '14px', marginBottom: '14px' }}>
              <div style={{ fontSize: '13px', fontWeight: 500, marginBottom: '8px' }}>Vista previa</div>
              <div style={{
                background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-sm)',
                padding: '12px',
              }}>
                <div style={{ fontSize: '12px', color: 'var(--color-accent)', marginBottom: '4px' }}>{urlCompleta}</div>
                <div style={{ fontSize: '14px', fontWeight: 500, marginBottom: '2px' }}>{restaurante.nombre}</div>
                <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Menú digital · Ve los platos y pide por WhatsApp</div>
              </div>
            </div>

            {/* Compartir */}
            <div style={{ fontSize: '13px', fontWeight: 500, marginBottom: '10px' }}>Compartir por</div>
            <div style={{ display: 'flex', gap: '10px', marginBottom: '14px' }}>
              {[
                { icono: MessageCircle, label: 'WhatsApp' },
                { icono: Camera, label: 'Instagram' },
                { icono: ThumbsUp, label: 'Facebook' },
                { icono: ExternalLink, label: 'Otro' },
              ].map((red, i) => (
                <div key={i} onClick={() => compartirEnlace(red.label)} className="card" style={{
                  flex: 1, padding: '14px', textAlign: 'center', cursor: 'pointer',
                }}>
                  <div style={{ marginBottom: '4px', color: 'var(--text-secondary)' }}><Icono icono={red.icono} size={24} /></div>
                  <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>{red.label}</div>
                </div>
              ))}
            </div>

            {/* Descargar QR general */}
            <div style={{ fontSize: '13px', fontWeight: 500, marginBottom: '10px' }}>Descargar QR del enlace</div>
            <div style={{ display: 'flex', gap: '10px', marginBottom: '14px' }}>
              {[
                { formato: 'PNG', desc: 'Para redes sociales' },
                { formato: 'SVG', desc: 'Alta calidad' },
              ].map((f, i) => (
                <div key={i} onClick={() => descargarQR(f.formato.toLowerCase() as 'png' | 'svg', urlCompleta, `qr-${restaurante.slug}`)} className="card" style={{
                  flex: 1, padding: '14px', textAlign: 'center', cursor: 'pointer',
                }}>
                  <div style={{ fontSize: '14px', fontWeight: 500, marginBottom: '2px' }}>{f.formato}</div>
                  <div style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>{f.desc}</div>
                </div>
              ))}
            </div>

            {/* Tip */}
            <div style={{
              background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)',
              padding: '12px', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '14px',
            }}>
              Pon este enlace en tu bio de Instagram, en tu página de Facebook, o envíalo por WhatsApp a tus clientes frecuentes.
            </div>
          </div>
        )}

        <BottomNav />

      </div>
    </div>
  )
}