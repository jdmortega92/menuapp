'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Boton from '@/components/ui/Boton'
import { diasRestantes } from '@/lib/cambioPlan'
import { CONTACTO_EMAIL } from '@/lib/contacto'
import { fechaColombia, fechaLargaColombia } from '@/lib/fechas'
import { PLANES } from '@/lib/planes'
import { useAnunciarBorrado } from '@/lib/cuenta/borradoEnPantalla'
import type { EstadoBorrado } from '@/lib/cuenta/pedirBorrado'
import type { Restaurante } from '@/types'

// CIERRE 8: lo que se ve al eliminar la cuenta. El pedido y su estado viven en
// /config, no aquí: tras un borrado a medias la página pierde el restaurante y el
// reintento tiene que seguir en pantalla.

const texto = { fontSize: '12px', color: 'var(--text-secondary)', lineHeight: 1.5 } as const
const titulo = { fontSize: '12px', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '4px' } as const
const lista = { ...texto, margin: '0 0 12px', paddingLeft: '18px', listStyle: 'disc' } as const

export function ConfirmarEliminar({ rest, rechazo, onConfirmar, onCancelar }: {
  rest: Restaurante
  /** Por qué el servidor se negó en el intento anterior. */
  rechazo: string | null
  onConfirmar: () => void
  onCancelar: () => void
}) {
  const router = useRouter()
  const [confirmacion, setConfirmacion] = useState('')
  const esPago = rest.plan !== 'gratis'
  const dias = esPago ? diasRestantes(rest.plan_expira, fechaColombia()) : 0

  return (
    <div style={{ padding: '14px', background: 'var(--color-danger-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--color-danger)' }}>
      <div style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-danger)', marginBottom: '8px' }}>¿Eliminar tu cuenta?</div>
      <div style={{ ...texto, marginBottom: '12px' }}>No se puede deshacer.</div>

      <div style={titulo}>Lo que pierdes</div>
      <ul style={lista}>
        {dias > 0 && rest.plan_expira && (
          <li>
            <strong>
              {dias === 1 ? 'El día que te queda' : `Los ${dias} días que te quedan`} del plan {PLANES[rest.plan].nombre},
              pagado hasta el {fechaLargaColombia(rest.plan_expira)}. Eliminar la cuenta no devuelve el dinero.
              Si tienes derecho a una devolución, pídela antes a {CONTACTO_EMAIL}.
            </strong>
          </li>
        )}
        <li>Tu menú con sus fotos, combos, promos y configuración.</li>
        <li>Las calificaciones, los pedidos y las estadísticas.</li>
        <li>Los códigos QR que ya imprimiste dejan de funcionar, y otro negocio podrá usar la dirección de tu menú.</li>
        <li>Tu acceso con este correo.</li>
      </ul>

      <div style={titulo}>Lo que conservamos</div>
      <div style={{ ...texto, marginBottom: '12px' }}>
        Si hiciste pagos o guardaste un método de pago, guardamos durante 10 años los registros de esos pagos y
        autorizaciones, con tu correo y el nombre del negocio. Si no, guardamos solo los datos básicos de la cuenta
        durante 30 días.
      </div>

      <div style={titulo}>Los cobros</div>
      <div style={{ ...texto, marginBottom: '12px' }}>
        Dejamos de cobrarte. Si tienes abierto un enlace de pago, no lo pagues.
      </div>

      {esPago && (
        <div style={{ ...texto, marginBottom: '12px' }}>
          ¿Solo quieres dejar de pagar? Cancela la suscripción y conserva tu menú en el plan Gratis.
          <div>
            <Boton variante="terciario" tamano="sm" onClick={() => router.push('/suscripcion')} style={{ padding: 0 }}>
              Ir a Suscripción
            </Boton>
          </div>
        </div>
      )}

      {rechazo && (
        <div role="alert" style={{ fontSize: '12px', fontWeight: 500, color: 'var(--color-danger)', lineHeight: 1.5, marginBottom: '12px' }}>
          Tu cuenta no se eliminó. {rechazo}
        </div>
      )}

      <label htmlFor="confirmar-eliminar" style={{ ...texto, display: 'block', marginBottom: '8px' }}>
        Escribe <strong>ELIMINAR</strong> para confirmar:
      </label>
      <input id="confirmar-eliminar" className="input" value={confirmacion} onChange={(e) => setConfirmacion(e.target.value)}
        placeholder="Escribe ELIMINAR" autoComplete="off" style={{ marginBottom: '10px' }} />
      <div style={{ display: 'flex', gap: '8px' }}>
        <Boton variante="peligro" tamano="sm" onClick={onConfirmar} disabled={confirmacion !== 'ELIMINAR'} style={{ flex: 1 }}>
          Eliminar mi cuenta
        </Boton>
        <Boton variante="secundario" tamano="sm" onClick={onCancelar}>Cancelar</Boton>
      </div>
    </div>
  )
}

/** Pantalla completa desde que se manda el pedido. */
export function ResultadoEliminar({ estado, onReintentar }: {
  estado: 'enviando' | Exclude<EstadoBorrado, { estado: 'rechazado' }>
  onReintentar: () => void
}) {
  const router = useRouter()
  useAnunciarBorrado()
  const tipo = estado === 'enviando' ? 'enviando' : estado.estado
  const contenido = {
    enviando: { titulo: 'Eliminando tu cuenta...', detalle: 'No cierres esta página.' },
    eliminada: { titulo: 'Tu cuenta se eliminó', detalle: 'Gracias por haber usado MenuApp.' },
    conservada: {
      titulo: 'El restaurante anterior se eliminó',
      detalle: 'Ya tienes un restaurante nuevo con este correo, así que tu cuenta sigue activa.',
    },
    sin_terminar: { titulo: 'No terminamos', detalle: estado !== 'enviando' && 'mensaje' in estado ? estado.mensaje : '' },
  }[tipo]

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-primary)', padding: '20px' }}>
      <div role="status" style={{ textAlign: 'center', maxWidth: '340px' }}>
        <div style={{ fontSize: '18px', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '8px' }}>{contenido.titulo}</div>
        <div style={{ fontSize: '13px', color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: '20px' }}>{contenido.detalle}</div>
        {tipo === 'eliminada' && <Boton onClick={() => router.push('/')}>Ir al inicio</Boton>}
        {tipo === 'conservada' && <Boton onClick={() => router.push('/dashboard')}>Ir a mi restaurante</Boton>}
        {tipo === 'sin_terminar' && (
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
            <Boton variante="peligro" onClick={onReintentar}>Intentar de nuevo</Boton>
            <Boton variante="secundario" onClick={() => router.push('/login')}>Iniciar sesión</Boton>
          </div>
        )}
      </div>
    </div>
  )
}
