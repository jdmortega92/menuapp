'use client'

import Boton from '@/components/ui/Boton'
import { CONTACTO_EMAIL } from '@/lib/contacto'

// Pantalla de app/error.tsx y app/global-error.tsx. Sin datos, sesion ni router:
// puede ser justo eso lo que fallo. Recarga completa, no reset(): si algo ajeno a
// React cambio el DOM, volver a pintar encima falla otra vez.
export default function AlgoFallo() {
  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-primary)', padding: '20px' }}>
      <div role="alert" style={{ textAlign: 'center', maxWidth: '340px' }}>
        <div style={{ fontSize: '18px', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '8px' }}>Algo falló en esta página</div>
        <div style={{ fontSize: '13px', color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: '20px' }}>
          {`Recarga para continuar. Si vuelve a pasar, escríbenos a ${CONTACTO_EMAIL}.`}
        </div>
        <Boton onClick={() => window.location.reload()}>Recargar</Boton>
      </div>
    </div>
  )
}
