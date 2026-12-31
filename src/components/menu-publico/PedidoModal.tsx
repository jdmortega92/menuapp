'use client'

import type { CSSProperties } from 'react'
import { Plus, Minus } from 'lucide-react'
import Icono from '@/components/ui/Icono'
import Modal from '@/components/ui/Modal'
import ErrorCarga from '@/components/ui/ErrorCarga'
import AvisoQuitados from '@/components/menu-publico/AvisoQuitados'
import { formatoPesos } from '@/lib/precio'
import { faltaUnoDelDosPorUno, subtotalDe, type LineaPedido } from '@/lib/precioPedido'
import { textoSobre } from '@/lib/temaColor'
import type { CambiosPedido, EstadoEnvio } from '@/hooks/useCart'

// Botón de ancho completo del pie, con los colores del tema.
const estiloBotonPie: CSSProperties = {
  width: '100%',
  border: 'none',
  background: 'var(--theme-text)',
  color: 'var(--theme-bg)',
  borderRadius: 'var(--theme-radius-button)',
  padding: '16px',
  fontSize: '15px',
  fontWeight: 500,
  fontFamily: 'inherit',
  cursor: 'pointer',
}

// Modal "Tu pedido" del menú público. El estado mostrarPedido vive en la página
// (llega como isOpen). CTA según contexto: pedido vacío → volver al menú; QR →
// mostrar al mesero; web con la configuración sin cargar → reintentar; web con
// WhatsApp activo → pedir por WhatsApp (onPedir NO cierra el modal, igual que
// siempre); web sin WhatsApp → mostrar en caja.
/** Al mesero y en caja nada se envía: si no se pudo leer la base, el total en pantalla
 *  puede ser viejo y hay que decirlo ahí mismo (CIERRE 10). */
function PreciosSinConfirmar() {
  return (
    <div role="alert" style={{ fontSize: '13px', color: 'var(--theme-text)', marginBottom: '12px' }}>
      No pudimos confirmar los precios. Pregunta el total antes de pagar.
    </div>
  )
}

export default function PedidoModal({
  isOpen,
  onClose,
  itemsPedido,
  totalPedido,
  nota,
  setNota,
  onAgregar,
  onQuitar,
  onPedir,
  esQR,
  qrMesa,
  color,
  themeClass,
  themeStyle,
  whatsappActivo,
  errorWhatsapp,
  onReintentarWhatsapp,
  estadoEnvio,
  onEnviarSinConfirmar,
  quitados,
  onEntendido,
}: {
  isOpen: boolean
  onClose: () => void
  itemsPedido: LineaPedido[]
  totalPedido: number
  nota: string
  setNota: (v: string) => void
  onAgregar: (cartKey: string) => void
  onQuitar: (cartKey: string) => void
  onPedir: () => void
  esQR: boolean
  qrMesa: string | null
  color: string
  themeClass: string
  themeStyle: CSSProperties
  whatsappActivo: boolean | undefined
  /** No se pudo leer si el restaurante recibe pedidos por WhatsApp. */
  errorWhatsapp: boolean
  onReintentarWhatsapp: () => Promise<unknown>
  estadoEnvio: EstadoEnvio
  onEnviarSinConfirmar: () => void
  /** Lo que salió del pedido o cambió de precio, hasta "Entendido". */
  quitados: CambiosPedido
  onEntendido: () => void
}) {
  const vacio = itemsPedido.length === 0
  const revisando = estadoEnvio === 'revisando'
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Tu pedido"
      maxWidth={500}
      noPadding
      themeClass={themeClass}
      themeStyle={themeStyle}
    >
      {esQR && !vacio && (
        <div style={{ padding: '12px 20px', background: 'var(--tema-info-fondo)', fontSize: '12px', color: 'var(--tema-info)' }}>
          {`Mesa ${qrMesa?.replace('mesa', '') ?? ''} · Muéstrale este resumen al mesero`}
        </div>
      )}
      {vacio ? (
        <div style={{ padding: '24px 20px', textAlign: 'center', fontFamily: 'var(--theme-font-body)' }}>
          {quitados.nombres.length > 0 && (
            <div role="alert" style={{ marginBottom: '20px' }}>
              <div style={{ fontSize: '15px', fontWeight: 500, color: 'var(--theme-text)' }}>Ya no queda nada disponible en tu pedido</div>
              <div style={{ fontSize: '13px', color: 'var(--theme-text-muted)', marginTop: '6px', overflowWrap: 'break-word' }}>{quitados.nombres.join(', ')}</div>
              <div style={{ fontSize: '13px', color: 'var(--theme-text-muted)', marginTop: '6px' }}>Vuelve al menú y elige otra cosa.</div>
            </div>
          )}
          <button type="button" onClick={() => { onEntendido(); onClose() }} className="tap-cta" style={estiloBotonPie}>Volver al menú</button>
        </div>
      ) : (
      <div style={{ padding: '16px 20px' }}>
        {(quitados.nombres.length > 0 || quitados.precios) && (
          <AvisoQuitados nombres={quitados.nombres} alEnviar={quitados.alEnviar} precios={quitados.precios} onEntendido={onEntendido} />
        )}
        {itemsPedido.map((item) => (
          <div key={item.cartKey} style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '10px 0',
            borderBottom: '1px solid var(--theme-border)',
          }}>
            <div style={{ flex: 1 }}>
              <div style={{
                fontSize: '13px',
                fontWeight: 500,
                color: 'var(--theme-text)',
                fontFamily: 'var(--theme-font-body)',
              }}>
                {`${item.plato.nombre}${item.variante ? ` · ${item.variante.nombre}` : ''}`}
              </div>
              <div style={{
                fontSize: '12px',
                color: 'var(--theme-text-muted)',
                fontFamily: 'var(--theme-font-body)',
              }}>
                {item.promo?.dosPorUno ? (
                  <><span style={{ marginRight: '4px' }}>{`${formatoPesos(item.promo.precioUnitario)} c/u`}</span><span style={{ fontSize: '10px', color: 'var(--tema-ok)' }}>{`(${item.promo.etiqueta})`}</span></>
                ) : item.promo ? (
                  <><span style={{ textDecoration: 'line-through', marginRight: '4px' }}>{formatoPesos(item.variante ? item.variante.precio : item.plato.precio)}</span><span style={{ color: color, fontWeight: 500, marginRight: '4px' }}>{`${formatoPesos(item.promo.precioUnitario)} c/u`}</span><span style={{ fontSize: '10px', color: 'var(--tema-ok)' }}>{`(${item.promo.etiqueta})`}</span></>
                ) : <span>{`${formatoPesos(item.variante ? item.variante.precio : item.plato.precio)} c/u`}</span>}
              </div>
              {faltaUnoDelDosPorUno(item.cantidad, item.promo?.dosPorUno) && (
                <div style={{ fontSize: '12px', fontWeight: 500, color: 'var(--tema-ok)', marginTop: '2px' }}>Agrega otro y llevas 2 por el precio de 1</div>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <button type="button" onClick={() => onQuitar(item.cartKey)} aria-label="Quitar uno" className="tap-control tap-target-44" style={{
                width: '26px',
                height: '26px',
                borderRadius: '50%',
                border: '1px solid var(--theme-border)',
                background: 'transparent',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                color: 'var(--theme-text-muted)',
              }}><Icono icono={Minus} size={14} /></button>
              <span style={{
                fontSize: '14px',
                fontWeight: 500,
                minWidth: '16px',
                textAlign: 'center',
                color: 'var(--theme-text)',
                fontFamily: 'var(--theme-font-body)',
              }}>
                {item.cantidad}
              </span>
              <button type="button" onClick={() => onAgregar(item.cartKey)} aria-label="Agregar uno" className="tap-control tap-target-44" style={{ width: '26px', height: '26px', borderRadius: '50%', border: 'none', background: color, display: 'flex', alignItems: 'center', justifyContent: 'center', color: textoSobre(color), cursor: 'pointer' }}><Icono icono={Plus} size={14} /></button>
            </div>
            <div style={{
              fontSize: '13px',
              fontWeight: 500,
              minWidth: '70px',
              textAlign: 'right',
              color: 'var(--theme-text)',
              fontFamily: 'var(--theme-font-body)',
            }}>
              {formatoPesos(subtotalDe(item))}
            </div>
          </div>
        ))}
        <div style={{ marginTop: '14px' }}>
          <input value={nota} disabled={revisando} onChange={(e) => setNota(e.target.value)} placeholder={esQR ? 'Nota para el mesero (opcional)' : 'Nota para el restaurante (opcional)'}
            style={{
              width: '100%',
              padding: '10px 12px',
              border: '1px solid var(--theme-border)',
              borderRadius: 'var(--theme-radius-image)',
              fontSize: '13px',
              fontFamily: 'var(--theme-font-body)',
              background: 'var(--theme-surface)',
              color: 'var(--theme-text)',
              outline: 'none',
            }} />
        </div>
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginTop: '16px',
          paddingTop: '14px',
          borderTop: '1px solid var(--theme-border)',
        }}>
          <span style={{ fontSize: '15px', fontWeight: 500, color: 'var(--theme-text)', fontFamily: 'var(--theme-font-body)' }}>Total</span>
          <span style={{ fontSize: '20px', fontWeight: 500, color: 'var(--theme-text)', fontFamily: 'var(--theme-font-body)' }}>{formatoPesos(totalPedido)}</span>
        </div>
        {esQR ? (
          <div style={{ marginTop: '16px', textAlign: 'center' }}>
            {estadoEnvio === 'sin-revisar' && <PreciosSinConfirmar />}
            <div style={{
              background: 'var(--theme-text)',
              color: 'var(--theme-bg)',
              borderRadius: 'var(--theme-radius-button)',
              padding: '16px',
              fontSize: '15px',
              fontWeight: 500,
              cursor: 'pointer',
            }}>
              Mostrar al mesero
            </div>
            <div style={{ fontSize: '11px', color: 'var(--theme-text-subtle)', marginTop: '8px' }}>El mesero tomará tu pedido desde esta pantalla</div>
          </div>
        ) : errorWhatsapp ? (
          <div style={{ marginTop: '16px' }}>
            <ErrorCarga publico forma="aviso" titulo="No pudimos cargar el WhatsApp del restaurante." onReintentar={onReintentarWhatsapp} />
          </div>
        ) : whatsappActivo && estadoEnvio === 'sin-confirmar' ? (
          <div role="alert" style={{ marginTop: '16px', textAlign: 'center' }}>
            <div style={{ fontSize: '13px', color: 'var(--theme-text)', marginBottom: '12px' }}>No pudimos confirmar los precios ni si todo está disponible.</div>
            <button type="button" onClick={onPedir} className="tap-cta" style={estiloBotonPie}>Reintentar</button>
            <button type="button" onClick={onEnviarSinConfirmar} className="tap-cta" style={{
              ...estiloBotonPie,
              marginTop: '8px',
              background: 'transparent',
              color: 'var(--theme-text)',
              border: '1px solid var(--theme-border-strong)',
            }}>Enviar de todos modos</button>
          </div>
        ) : whatsappActivo ? (
          <div style={{ marginTop: '16px', textAlign: 'center' }}>
            <button type="button" onClick={onPedir} disabled={revisando} className="tap-cta" style={{
              ...estiloBotonPie,
              background: '#25D366',
              // Verde de WhatsApp intacto; texto oscuro (~8.8:1) en vez de blanco (1.98:1).
              color: textoSobre('#25D366'),
              cursor: revisando ? 'default' : 'pointer',
              opacity: revisando ? 0.6 : 1,
            }}>
              {revisando ? 'Confirmando disponibilidad y precios...' : 'Pedir por WhatsApp'}
            </button>
            <div style={{ fontSize: '11px', color: 'var(--theme-text-subtle)', marginTop: '8px' }}>Se abrirá WhatsApp con tu pedido listo</div>
          </div>
        ) : (
          <div style={{ marginTop: '16px', textAlign: 'center' }}>
            {estadoEnvio === 'sin-revisar' && <PreciosSinConfirmar />}
            <div style={{
              background: 'var(--theme-text)',
              color: 'var(--theme-bg)',
              borderRadius: 'var(--theme-radius-button)',
              padding: '16px',
              fontSize: '15px',
              fontWeight: 500,
            }}>
              Muestra este resumen en caja
            </div>
          </div>
        )}
      </div>
      )}
    </Modal>
  )
}
