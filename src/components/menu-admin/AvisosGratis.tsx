'use client'

import type { ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import Boton from '@/components/ui/Boton'
import { useCategoriasYPlatos } from '@/hooks/data/useCategoriasYPlatos'
import { fechaLargaColombia } from '@/lib/fechas'
import { TEXTO_CUPO, TEXTO_LIMITE, finDeGracia, menuVisible } from '@/lib/limiteGratis'

// Avisos del plan Gratis para el dueño (CIERRE 8b-2): qué ven sus clientes y por
// qué no puede crear más. Los números y la regla salen de lib/limiteGratis.

function Franja({ titulo, texto, boton, onCerrar }: {
  titulo: string
  texto: string
  boton: string
  onCerrar?: () => void
}) {
  const router = useRouter()
  return (
    <div role="status" style={{
      background: 'var(--color-warning-light)',
      borderRadius: 'var(--radius-sm)',
      padding: '12px 14px',
      fontSize: '13px',
      lineHeight: 1.5,
      color: 'var(--text-primary)',
    }}>
      <div style={{ fontWeight: 500 }}>{titulo}</div>
      <div style={{ marginTop: '2px' }}>{texto}</div>
      <div style={{ display: 'flex', gap: '8px', marginTop: '10px', flexWrap: 'wrap' }}>
        <Boton tamano="sm" onClick={() => router.push('/suscripcion')}>{boton}</Boton>
        {onCerrar && <Boton tamano="sm" variante="secundario" onClick={onCerrar}>Cerrar</Boton>}
      </div>
    </div>
  )
}

/** En lugar del formulario, al intentar crear estando en el límite. */
export function AvisoLimite({ que, onCerrar }: { que: 'categorias' | 'platos'; onCerrar: () => void }) {
  return <Franja titulo={TEXTO_LIMITE[que]} texto="Para crear más, activa un plan." boton="Ver planes" onCerrar={onCerrar} />
}

/** Qué está oculto, o qué se va a ocultar y cuándo. Nada si el menú cabe en el
 *  límite, si el plan es pago o si aún no hay datos. */
export function AvisoMenuGratis({ restaurante, donde, envolver }: {
  restaurante: { id: string; plan?: string | null; fue_pago?: boolean | null; plan_expira?: string | null } | null | undefined
  donde: 'menu' | 'dashboard'
  /** Margen de la página, solo si hay algo que mostrar. */
  envolver: (aviso: ReactNode) => ReactNode
}) {
  const esGratis = restaurante?.plan === 'gratis'
  const { data } = useCategoriasYPlatos(esGratis ? restaurante.id : null)
  if (!esGratis || !data) return null

  const visible = menuVisible({ ...data, plan: 'gratis', enGracia: false })
  const ocultos = data.platos.length - visible.platos.length
  const horario = visible.categorias.some(c => c.hora_inicio && c.hora_fin)
  const gracia = finDeGracia(restaurante)

  if (gracia) {
    return ocultos > 0 && envolver(
      <Franja
        titulo="Tu plan venció."
        texto={`Hasta el ${fechaLargaColombia(gracia)} tus clientes ven todos tus platos. Después verán ${TEXTO_CUPO}.`}
        boton="Renovar mi plan"
      />
    )
  }
  if (ocultos === 0 && !horario) return null
  return envolver(
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {ocultos > 0 && (
        <Franja
          titulo={`Tu plan Gratis muestra ${TEXTO_CUPO}.`}
          texto={`${ocultos === 1 ? 'Tienes 1 plato oculto' : `Tienes ${ocultos} platos ocultos`}. No borramos nada: vuelven cuando actives un plan. ${donde === 'menu' ? 'Usa las flechas' : 'Usa las flechas de Mi menú'} para elegir cuáles se ven.`}
          boton="Ver planes"
        />
      )}
      {horario && (
        <div role="status" style={{ background: 'var(--color-warning-light)', borderRadius: 'var(--radius-sm)', padding: '12px 14px', fontSize: '13px', lineHeight: 1.5 }}>
          Tu única categoría visible tiene horario. Fuera de esas horas tus clientes no pueden pedir.
        </div>
      )}
    </div>
  )
}
