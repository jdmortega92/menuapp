'use client'

import { MessageCircle } from 'lucide-react'
import Icono from '@/components/ui/Icono'
import type { estadoHorario } from '@/lib/horarioRestaurante'
import { formato12h } from '@/lib/time'
import { textoSobre } from '@/lib/temaColor'
import { textoTipoNegocio } from '@/lib/tiposNegocio'

// Presentación/landing del restaurante (solo origen enlace web; en QR se entra
// directo al menú). El gate (!mostrarMenu) vive en la página. `estado` llega como
// prop: es el mismo abierto/cerrado que muestra el encabezado del menú.
export default function RestaurantLanding({
  restaurante,
  horariosRest,
  fallaHorarios = false,
  esBasicoPublico,
  color,
  estado,
  whatsappActivo,
  onVerMenu,
}: {
  restaurante: any
  horariosRest: any[]
  fallaHorarios?: boolean
  esBasicoPublico: boolean
  color: string
  estado: ReturnType<typeof estadoHorario>
  whatsappActivo: boolean | undefined
  onVerMenu: () => void
}) {
  // Label con tildes (o el detalle de 'otro'); '' = se omite junto con su "·".
  const tipoTexto = textoTipoNegocio(restaurante.tipo, restaurante.tipo_detalle)
  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      {/* Portada: banner sin texto encima (banner solo desde plan Básico) */}
      <div style={{
        height: '200px',
        background: (esBasicoPublico && restaurante.banner_url)
          ? `url(${restaurante.banner_url}) center/cover`
          : 'var(--marca-gradiente)',
        position: 'relative',
      }}>
        {esBasicoPublico && restaurante.banner_url && (
          <div style={{
            position: 'absolute',
            inset: 0,
            background: 'linear-gradient(to bottom, transparent 50%, rgba(0,0,0,0.15) 100%)',
          }} />
        )}
      </div>

      {/* Identidad del restaurante: logo + nombre + estado */}
      <div style={{
        padding: '0 20px',
        marginTop: '-36px',
        position: 'relative',
      }}>
        {/* Logo circular sobre fondo claro */}
        <div style={{
          width: '80px',
          height: '80px',
          borderRadius: '50%',
          background: 'var(--theme-surface)',
          border: '4px solid var(--theme-bg)',
          boxShadow: 'var(--theme-shadow-card)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: '24px',
          fontWeight: 600,
          color: color,
          marginBottom: '14px',
          overflow: 'hidden',
        }}>
          {esBasicoPublico && restaurante.logo_url ? (
            <img
              src={restaurante.logo_url}
              alt={restaurante.nombre}
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          ) : (
            restaurante.nombre.split(' ').map((w: string) => w[0]).join('').slice(0, 2).toUpperCase()
          )}
        </div>

        {/* Nombre */}
        <div style={{
          fontSize: '22px',
          fontWeight: 'var(--theme-title-weight)' as any,
          fontFamily: 'var(--theme-font-display)',
          letterSpacing: 'var(--theme-title-letter-spacing)',
          textTransform: 'var(--theme-title-transform)' as any,
          lineHeight: 1.2,
          color: 'var(--theme-text)',
          marginBottom: '6px',
        }}>
          {restaurante.nombre}
        </div>

        {/* Meta: estado + tipo + ciudad */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          flexWrap: 'wrap',
          fontSize: '12px',
          color: 'var(--theme-text-muted)',
          marginBottom: estado?.detalle ? '4px' : '0',
        }}>
          {estado && (
            <>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontWeight: 500, color: estado.abierto ? 'var(--tema-ok)' : 'var(--theme-text-subtle)' }}>
                <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: 'currentColor' }} />
                <span>{estado.abierto ? 'Abierto' : 'Cerrado'}</span>
              </span>
              <span>·</span>
            </>
          )}
          {tipoTexto && <span>{tipoTexto}</span>}
          {tipoTexto && <span>·</span>}
          <span>{restaurante.ciudad}</span>
        </div>
        {estado?.detalle && (
          <div style={{ fontSize: '11px', color: 'var(--theme-text-subtle)' }}>{estado.detalle}</div>
        )}
      </div>

      {/* Info */}
      <div style={{ padding: '20px', flex: 1 }}>
        {/* Descripción */}
        <div style={{
          fontSize: '14px',
          color: 'var(--theme-text-muted)',
          lineHeight: 1.6,
          marginBottom: '20px',
          overflowWrap: 'break-word',
        }}>
          {restaurante?.descripcion || ''}
        </div>

        {/* Horario. No poder leerlo no es "no tiene horario" (CIERRE 9). */}
        {fallaHorarios && (
          <div style={{ fontSize: '13px', color: 'var(--theme-text-muted)', marginBottom: '20px' }}>
            No pudimos cargar el horario. Revisa tu conexión.
          </div>
        )}
        {horariosRest.length > 0 && (
          <div style={{ marginBottom: '20px' }}>
            <div style={{
              fontSize: '13px',
              fontWeight: 500,
              marginBottom: '10px',
              color: 'var(--theme-text)',
            }}>
              Horario
            </div>
            <div style={{
              background: 'var(--theme-surface)',
              border: '1px solid var(--theme-border)',
              borderRadius: 'var(--theme-radius-card)',
              boxShadow: 'var(--theme-shadow-card)',
              overflow: 'hidden',
            }}>
              {['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'].map((dia: string, i: number) => {
                const h = horariosRest.find((x: any) => x.dia === dia)
                if (!h) return null
                return (
                  <div key={dia} style={{
                    padding: '10px 14px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    borderBottom: i < 6 ? '1px solid var(--theme-border)' : 'none',
                    fontSize: '13px',
                    color: 'var(--theme-text)',
                  }}>
                    <span>{dia}</span>
                    <span style={{ color: h.cerrado ? 'var(--tema-peligro)' : 'var(--theme-text-muted)' }}>
                      {h.cerrado ? 'Cerrado' : `${formato12h(h.hora_apertura)} — ${formato12h(h.hora_cierre)}`}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Dirección. Sin ella tampoco va el título. */}
        {restaurante.direccion && (
          <div style={{ marginBottom: '20px' }}>
            <div style={{
              fontSize: '13px',
              fontWeight: 500,
              marginBottom: '10px',
              color: 'var(--theme-text)',
            }}>
              Ubicación
            </div>
            <div onClick={() => window.open(`https://maps.google.com/?q=${encodeURIComponent(restaurante.direccion + ', ' + restaurante.ciudad)}`, '_blank')}
              className="tap-cta"
              style={{
                background: 'var(--theme-surface)',
                border: '1px solid var(--theme-border)',
                borderRadius: 'var(--theme-radius-card)',
                boxShadow: 'var(--theme-shadow-card)',
                padding: '14px',
                cursor: 'pointer',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}>
              <div>
                <div style={{ fontSize: '13px', color: 'var(--theme-text)' }}>{restaurante.direccion}</div>
                <div style={{ fontSize: '12px', color: 'var(--theme-text-muted)', marginTop: '2px' }}>{restaurante.ciudad}</div>
              </div>
              <span style={{ fontSize: '12px', color: color, fontWeight: 500 }}>Ver mapa →</span>
            </div>
          </div>
        )}

        {/* WhatsApp info */}
        {whatsappActivo && (
          <div style={{ marginBottom: '24px' }}>
            <div style={{
              background: 'var(--theme-surface)',
              border: '1px solid var(--theme-border)',
              borderRadius: 'var(--theme-radius-card)',
              boxShadow: 'var(--theme-shadow-card)',
              padding: '14px',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
            }}>
              <span style={{ color: 'var(--theme-text-muted)', display: 'inline-flex', flexShrink: 0 }}><Icono icono={MessageCircle} size={20} /></span>
              <div>
                <div style={{ fontSize: '13px', fontWeight: 500, color: 'var(--theme-text)' }}>Pedidos por WhatsApp</div>
                <div style={{ fontSize: '12px', color: 'var(--theme-text-muted)' }}>Arma tu pedido en el menú y envíalo directo</div>
              </div>
            </div>
          </div>
        )}

        {/* Botón ver menú */}
        <div onClick={onVerMenu} className="tap-cta" style={{
          background: color,
          color: textoSobre(color),
          borderRadius: 'var(--theme-radius-button)',
          padding: '16px',
          textAlign: 'center',
          fontSize: '16px',
          fontWeight: 500,
          cursor: 'pointer',
          boxShadow: 'var(--marca-glow)',
        }}>
          Ver menú
        </div>

        {/* Powered by */}
        <div style={{ textAlign: 'center', marginTop: '20px', fontSize: '11px', color: 'var(--theme-text-subtle)' }}>
          Menú creado con <span style={{ fontWeight: 500 }}>MenuApp</span>
        </div>
      </div>
    </div>
  )
}
