'use client'

// Aviso dentro de "Tu pedido": qué salió del pedido por no estar disponible
// (CIERRE 7b, C-07) y si algún precio no era el que se veía (CIERRE 10). `alEnviar` = pasó al tocar "Pedir por WhatsApp": el pedido
// NO se envió y el comensal debe ver el nuevo total y tocar otra vez.
export default function AvisoQuitados({ nombres, alEnviar, precios = false, onEntendido }: {
  nombres: string[]
  alEnviar: boolean
  precios?: boolean
  onEntendido: () => void
}) {
  return (
    <div role="alert" style={{
      background: 'var(--theme-surface)',
      border: '1px solid var(--tema-aviso)',
      borderLeft: '3px solid var(--tema-aviso)',
      borderRadius: 'var(--theme-radius-card)',
      padding: '12px',
      marginBottom: '12px',
      fontFamily: 'var(--theme-font-body)',
    }}>
      {nombres.length > 0 && (
        <div style={{ marginBottom: precios ? '8px' : 0 }}>
          <div style={{ fontSize: '12px', fontWeight: 500, color: 'var(--tema-aviso)', marginBottom: '4px' }}>
            Quitamos de tu pedido lo que ya no está disponible:
          </div>
          <div style={{ fontSize: '13px', color: 'var(--theme-text)', overflowWrap: 'break-word' }}>{nombres.join(', ')}</div>
        </div>
      )}
      {precios && (
        <div style={{ fontSize: '12px', fontWeight: 500, color: 'var(--tema-aviso)' }}>
          Los precios cambiaron. Ya ves los de ahora.
        </div>
      )}
      {alEnviar && (
        <div style={{ fontSize: '12px', color: 'var(--theme-text-muted)', marginTop: '6px' }}>
          Revisa el nuevo total y vuelve a tocar &quot;Pedir por WhatsApp&quot;.
        </div>
      )}
      <button type="button" onClick={onEntendido} style={{
        background: 'transparent',
        border: 'none',
        padding: '8px 0 0',
        fontSize: '12px',
        fontWeight: 500,
        fontFamily: 'inherit',
        color: 'var(--tema-aviso)',
        cursor: 'pointer',
      }}>Entendido</button>
    </div>
  )
}
