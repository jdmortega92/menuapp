'use client'

import { memo } from 'react'
import { ChevronUp, ChevronDown, X } from 'lucide-react'
import Icono, { estiloBotonIcono } from '@/components/ui/Icono'
import Boton from '@/components/ui/Boton'
import { formatoPrecio } from '@/lib/precio'
import { TEXTO_OCULTO } from '@/lib/limiteGratis'
import type { Variante } from '@/types'

type PlatoRow = {
  id: string
  nombre: string
  precio: number
  descripcion: string
  disponible: boolean
  foto_url: string | null
  variantes?: Variante[]
}

// ── PlatoCard — fila colapsada de plato en el admin (Fase 3, anti-lag BL.13) ──
// React.memo: con N platos esta fila es el ítem caliente de la lista. Todas las
// props son escalares, el objeto plato (identidad estable salvo cambio real de
// datos: el filtro de búsqueda re-crea arrays pero NO clona los platos) o
// callbacks estables (la página los delega vía ref). Un render de página por
// puntero/aviso/búsqueda NO re-renderiza las filas.
// El wrapper .card y el montaje del panel de edición viven en CategoriaSection
// (el panel es hermano de esta fila, no hijo).
function PlatoCard({
  plato,
  categoriaId,
  sube,
  baja,
  oculto,
  onToggleExpand,
  onMoverPlato,
  onToggleDisponible,
  onRequestDeletePlato,
}: {
  plato: PlatoRow
  categoriaId: string
  /** Si se puede mover hacia ese lado (no en la punta, ni mientras se busca). */
  sube: boolean
  baja: boolean
  /** Fuera de lo que muestra el plan Gratis: los clientes no lo ven. */
  oculto: boolean
  onToggleExpand: (platoId: string) => void
  onMoverPlato: (categoriaId: string, platoId: string, direccion: 'arriba' | 'abajo') => void
  onToggleDisponible: (categoriaId: string, platoId: string) => void
  onRequestDeletePlato: (categoriaId: string, platoId: string) => void
}) {
  return (
    <div
      onClick={() => onToggleExpand(plato.id)}
      style={{ padding: '12px', display: 'flex', gap: '12px', cursor: 'pointer' }}
    >
      {/* Agotado atenua foto/nombre/precio AQUI (no el wrapper .card): el badge
          rojo y las acciones conservan peso completo — paridad visual con el
          badge verde "Disponible" de las filas activas. */}
      <div style={{
        width: '52px', height: '52px', borderRadius: 'var(--radius-sm)', background: 'var(--bg-tertiary)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: '18px', fontWeight: 500, color: 'var(--text-tertiary)', flexShrink: 0,
        overflow: 'hidden', opacity: plato.disponible ? 1 : 0.5,
      }}>
        {plato.foto_url ? (
          <img src={plato.foto_url} alt={plato.nombre} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        ) : plato.nombre.charAt(0)}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        {/* Guardas de compresion: las acciones nunca se encogen; el nombre
            (texto del usuario) trunca con ellipsis. */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: '6px' }}>
          <div style={{ fontSize: '13px', fontWeight: 500, opacity: plato.disponible ? 1 : 0.5, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{plato.nombre}</div>
          {/* Nada de aquí abre la fila; tampoco tocar una flecha apagada. */}
          <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex', gap: '4px', alignItems: 'center', flexShrink: 0 }}>
            {/* Flechas mover plato */}
            <button type="button" aria-label="Subir plato" className="tap-target-44 accion-icono"
              onClick={() => onMoverPlato(categoriaId, plato.id, 'arriba')} disabled={!sube}
              style={{ ...estiloBotonIcono, cursor: sube ? 'pointer' : 'default', color: sube ? undefined : 'var(--border-light)' }}>
              <Icono icono={ChevronUp} size={16} />
            </button>
            <button type="button" aria-label="Bajar plato" className="tap-target-44 accion-icono"
              onClick={() => onMoverPlato(categoriaId, plato.id, 'abajo')} disabled={!baja}
              style={{ ...estiloBotonIcono, cursor: baja ? 'pointer' : 'default', color: baja ? undefined : 'var(--border-light)' }}>
              <Icono icono={ChevronDown} size={16} />
            </button>
            {/* Excepcion consciente al gris-en-reposo: la accion de estado por
                fila gana presencia — terciario tono marca (naranja). */}
            <Boton variante="terciario" tamano="sm"
              onClick={() => onToggleDisponible(categoriaId, plato.id)}
              style={{ padding: '0 8px', marginLeft: '4px' }}>
              {plato.disponible ? 'Agotar' : 'Activar'}
            </Boton>
            <button type="button" aria-label="Eliminar plato" className="tap-control tap-target-44 accion-icono-peligro"
              onClick={() => onRequestDeletePlato(categoriaId, plato.id)}
              style={{ ...estiloBotonIcono, cursor: 'pointer' }}>
              <Icono icono={X} size={16} />
            </button>
          </div>
        </div>
        <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px', opacity: plato.disponible ? 1 : 0.5 }}>
          {plato.variantes && plato.variantes.length > 0 ? 'desde ' : ''}${formatoPrecio(plato.precio)}
          {plato.descripcion && <span style={{ marginLeft: '6px', color: 'var(--text-tertiary)' }}>· {plato.descripcion.length > 30 ? plato.descripcion.slice(0, 30) + '...' : plato.descripcion}</span>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '5px' }}>
          <span className={`badge ${plato.disponible ? 'badge-success' : 'badge-danger'}`}>
            {plato.disponible ? 'Disponible' : 'Agotado'}
          </span>
          {oculto && <span className="badge badge-warning">{TEXTO_OCULTO}</span>}
          <span style={{ fontSize: '10px', color: 'var(--text-tertiary)' }}>toca para editar</span>
        </div>
      </div>
    </div>
  )
}

export default memo(PlatoCard)
