'use client'

import { memo, useEffect, useRef, useState } from 'react'
import { Camera, Check } from 'lucide-react'
import Icono from '@/components/ui/Icono'
import Boton from '@/components/ui/Boton'
import { useRouter } from 'next/navigation'
import { useCierreDiferido } from '@/hooks/useCierreDiferido'
import { createClient } from '@/lib/supabase-browser'
import { LIMITE_FOTOS_GRATIS } from '@/lib/fotosGate'
import CampoTexto from '@/components/ui/CampoTexto'
import Modal from '@/components/ui/Modal'
import VarianteEditor, { construirTextoVinculaciones } from './VarianteEditor'
import { validarPlato, MAX_DESC } from './PlatoForm'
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

type EditDraft = {
  nombre: string
  precio: string
  descripcion: string
  hasVariantes: boolean
  // _pendingDelete: variante persistida marcada para quitar al guardar (sigue visible,
  // tachada, con Undo). Solo aplica a variantes con id; las frescas se quitan directo.
  // idNuevo: id que tendrá en la base una fresca que ya se intentó guardar.
  variantes: { id?: string; idNuevo?: string; nombre: string; precio: string; _pendingDelete?: boolean }[]
}

type FilaVariante = { id: string; plato_id: string; nombre: string; precio: number; orden: number }

const NO_GUARDO = 'No pudimos guardar los cambios. Revisa tu conexión e intenta de nuevo.'

// ── PlatoEditPanel — panel expandido de edición de plato (Fase 3) ──
// Fresh-mount: la página conserva solo el puntero platoExpandido y monta
// {platoExpandido === plato.id && <PlatoEditPanel/>}; el borrador y el snapshot
// enBase se siembran UNA vez por montaje desde la prop `plato` (lo que
// antes hacía el click de expandir). Lleva su propia maquinaria de flush completa
// (registro + espejo en ref + commits + guardado en el mismo componente).
// cascadeWarning vive AQUÍ: se setea en guardar() y su onConfirm reanuda doSave()
// — la continuación nunca cruza el límite del componente. Nota: Modal no usa
// portal (position: fixed in situ) y este panel entra con animation fadeInUp
// (transform); es seguro porque el modal solo puede abrirse tras un click en
// Guardar, mucho después de que el transform de los 0.2s de animación terminó
// (un ancestro con transform re-anclaría el fixed).
// El pipeline de foto sigue siendo de la página (hasta la extracción de
// CropModal): aquí solo se renderiza la UI y la selección sube por onSelectFoto.
function PlatoEditPanel({
  plato,
  categoriaId,
  combos,
  promos,
  diaVarianteId,
  ganadorVarianteId,
  esBasico,
  fuePago,
  fotosUsadas,
  puedeSubirFoto,
  subiendoFoto,
  onSelectFoto,
  mutateCategoriasYPlatos,
  onCascadeCleanup,
  onClose,
}: {
  plato: PlatoRow
  categoriaId: string
  combos: any[]
  promos: any[]
  diaVarianteId: string | null
  ganadorVarianteId: string | null
  esBasico: boolean
  fuePago: boolean
  fotosUsadas: number
  puedeSubirFoto: boolean
  subiendoFoto: boolean
  onSelectFoto: (platoId: string, categoriaId: string, file: File) => void
  mutateCategoriasYPlatos: () => Promise<unknown>
  onCascadeCleanup: () => Promise<void>
  onClose: () => void
}) {
  const router = useRouter()
  const [draft, setDraft] = useState<EditDraft>(() => {
    const variantesSorted = (plato.variantes || []).slice().sort((a, b) => a.orden - b.orden)
    return {
      nombre: plato.nombre,
      precio: plato.precio.toString(),
      descripcion: plato.descripcion || '',
      hasVariantes: variantesSorted.length > 0,
      variantes: variantesSorted.map(v => ({
        id: v.id,
        nombre: v.nombre,
        precio: v.precio.toString(),
      })),
    }
  })
  // Variantes que están (o pudieron quedar) en la base: las que había al abrir más
  // las que este panel intentó escribir. La que ya no esté en el borrador se borra.
  const enBase = useRef<{ id: string; nombre: string }[]>(plato.variantes || [])
  /** El plato estaba disponible y este panel lo puso Agotado para guardar. */
  const reactivar = useRef(false)
  const [fallo, setFallo] = useState('')
  const cerrarLuego = useCierreDiferido(onClose)
  const [intento, setIntento] = useState(false)
  const [touched, setTouched] = useState<Record<string, boolean>>({})
  const [guardando, setGuardando] = useState(false)
  const [guardado, setGuardado] = useState(false)
  // Disponible y sin guardar: no hay nada pendiente de reactivar. Si después el dueño
  // toca "Agotar", el próximo guardado lo respeta.
  useEffect(() => {
    if (plato.disponible && !guardando) reactivar.current = false
  }, [plato.disponible, guardando])
  const panel = useRef<HTMLDivElement>(null)
  const [cascadeWarning, setCascadeWarning] = useState<{
    rowsToDelete: { id: string; nombre: string }[];
    combosCount: number;
    destacadosCount: number;
    promosCount: number;
    onConfirm: () => void;
    onCancel: () => void;
  } | null>(null)

  // ── Infra de inputs con borrador local (CampoTexto) — anti-lag de tecleo ──
  // Registro de flush + espejo en ref + commits: ver nota en PlatoForm. guardar()
  // llama flushCampos() y lee el espejo SINCRÓNICAMENTE antes de validar.
  const camposFlushRef = useRef<Set<() => void>>(new Set())
  function flushCampos() { camposFlushRef.current.forEach(f => f()) }
  const draftRef = useRef(draft)
  draftRef.current = draft
  function commitDraft(patch: Partial<EditDraft>) {
    const next = { ...draftRef.current, ...patch }
    draftRef.current = next
    setDraft(next)
  }
  function commitVariante(i: number, patch: Partial<{ nombre: string; precio: string }>) {
    const variantes = [...draftRef.current.variantes]
    variantes[i] = { ...variantes[i], ...patch }
    commitDraft({ variantes })
  }

  async function guardar() {
    // Confirmar borradores pendientes (tecleo sin blur) y leer el snapshot sincrónico.
    flushCampos()
    setIntento(true)
    setTouched({ nombre: true, precio: true })

    const errores = validarPlato(draftRef.current)
    if (Object.keys(errores).length > 0) return
    // El id de cada variante nueva nace aquí y queda en el borrador: reintentar
    // escribe la misma fila en vez de crear otra.
    commitDraft({ variantes: draftRef.current.variantes.map(v => v.id || v.idNuevo ? v : { ...v, idNuevo: crypto.randomUUID() }) })
    const editPlato = draftRef.current

    let precioParaUpdate: number
    if (editPlato.hasVariantes) {
      // El "desde $X" del plato = min sobre las variantes que SOBREVIVEN (no marcadas).
      const precios = editPlato.variantes.filter(v => !v._pendingDelete).map(v => parseInt(v.precio))
      precioParaUpdate = Math.min(...precios)
    } else {
      precioParaUpdate = parseInt(editPlato.precio)
    }

    // Las variantes que sobreviven (no marcadas para quitar), en orden de render y con
    // `orden` contiguo. Apagar el interruptor = no sobrevive ninguna.
    const filas: FilaVariante[] = !editPlato.hasVariantes ? [] : editPlato.variantes
      .filter(v => !v._pendingDelete)
      .map((v, orden) => ({
        id: v.id ?? v.idNuevo!,
        plato_id: plato.id,
        nombre: v.nombre.trim(),
        precio: parseInt(v.precio),
        orden,
      }))
    const seConservan = new Set(filas.map(f => f.id))
    const rowsToDelete = enBase.current.filter(o => !seConservan.has(o.id))

    setFallo('')
    setGuardando(true)
    if (rowsToDelete.length > 0) {
      const idsToDelete = rowsToDelete.map(r => r.id)
      const supabase = createClient()
      const [combosQ, dia, ganador, promosQ] = await Promise.all([
        supabase.from('combo_platos').select('*', { count: 'exact', head: true }).in('variante_id', idsToDelete),
        supabase.from('plato_del_dia').select('*', { count: 'exact', head: true }).in('variante_id', idsToDelete),
        supabase.from('plato_ganador').select('*', { count: 'exact', head: true }).in('variante_id', idsToDelete),
        supabase.from('promo_platos').select('*', { count: 'exact', head: true }).in('variante_id', idsToDelete),
      ])
      // Sin saber qué está vinculado no se borra: se perdería el aviso.
      const errorVinculos = [combosQ, dia, ganador, promosQ].find(q => q.error)?.error
      if (errorVinculos) {
        console.error('Error al revisar los vínculos de las variantes:', errorVinculos)
        setGuardando(false)
        setFallo(NO_GUARDO)
        return
      }
      const combosCount = combosQ.count || 0
      const destacadosCount = (dia.count || 0) + (ganador.count || 0)
      const promosCount = promosQ.count || 0
      const refCount = combosCount + destacadosCount + promosCount
      if (refCount > 0) {
        setGuardando(false)
        setCascadeWarning({
          rowsToDelete: rowsToDelete.map(r => ({ id: r.id, nombre: r.nombre })),
          combosCount,
          destacadosCount,
          promosCount,
          onConfirm: () => {
            doSave(precioParaUpdate, filas, rowsToDelete.map(r => r.id))
          },
          onCancel: () => {},
        })
        return
      }
    }

    await doSave(precioParaUpdate, filas, rowsToDelete.map(r => r.id))
  }

  async function doSave(precioParaUpdate: number, filas: FilaVariante[], idsABorrar: string[]) {
    setGuardando(true)
    const problema = await escribir(precioParaUpdate, filas, idsABorrar)
    await mutateCategoriasYPlatos()
    // Si se borraron variantes, su cascada en promo_platos/combo_platos pudo dejar promos
    // sin platos o combos incompletos — la limpieza (y su aviso) es de la página.
    if (idsABorrar.length > 0) {
      await onCascadeCleanup()
    }
    setGuardando(false)
    if (problema) {
      setFallo(problema)
      // El panel se cerró durante el guardado: el aviso de aquí ya no se vería.
      if (!panel.current) alert(problema.replace('Toca Guardar otra vez para activarlo.', 'Actívalo desde la lista.'))
      return
    }
    setGuardado(true)
    cerrarLuego()
  }

  // Los pasos en orden; el primero que falla corta y devuelve qué decir ('' = todo se
  // guardó). Todos se pueden repetir: "Guardar" otra vez termina lo que faltó sin
  // duplicar variantes.
  async function escribir(precio: number, filas: FilaVariante[], idsABorrar: string[]): Promise<string> {
    const editPlato = draftRef.current
    const supabase = createClient()
    const falla = (paso: string, error: unknown, texto: string) => {
      console.error(`Error al guardar el plato (${paso}):`, error)
      return texto
    }

    // Con variantes, el plato queda Agotado mientras se escriben: nadie pide a medias.
    // Se recuerda en un ref porque tras un fallo la fila ya llega como Agotado.
    if (editPlato.hasVariantes && (plato.disponible ?? true)) reactivar.current = true
    const incompleto = reactivar.current ? `${NO_GUARDO} Mientras tanto, el plato puede aparecer Agotado.` : NO_GUARDO

    // .select: con la sesión vencida la base no da error, solo cambia cero filas.
    const p = await supabase.from('platos').update({
      nombre: editPlato.nombre.trim(),
      precio,
      descripcion: editPlato.descripcion.trim() || null,
      ...(editPlato.hasVariantes && { disponible: false }),
    }).eq('id', plato.id).select('id')
    if (p.error || !p.data?.length) return falla('plato', p.error, incompleto)

    if (idsABorrar.length > 0) {
      const { error } = await supabase.from('plato_variantes').delete().in('id', idsABorrar)
      if (error) return falla('quitar variantes', error, incompleto)
    }

    if (filas.length > 0) {
      // Anotar ANTES de escribir: si se guardan y se pierde la respuesta, quitarlas
      // después del formulario tiene que borrarlas también de la base.
      const ids = new Set(filas.map(f => f.id))
      enBase.current = [...enBase.current.filter(o => !ids.has(o.id)), ...filas]
      const { error } = await supabase.from('plato_variantes').upsert(filas, { onConflict: 'id' })
      if (error) return falla('variantes', error, incompleto)
    }

    if (reactivar.current) {
      const a = await supabase.from('platos').update({ disponible: true }).eq('id', plato.id).select('id')
      if (a.error || !a.data?.length) {
        return falla('activar', a.error, 'Los cambios se guardaron, pero el plato quedó Agotado. Toca Guardar otra vez para activarlo.')
      }
      reactivar.current = false
    }
    return ''
  }

  const errores = validarPlato(draft)
  const valido = Object.keys(errores).length === 0
  return (
    <div ref={panel} style={{
      padding: '0 12px 14px', borderTop: '1px solid var(--border-light)',
      paddingTop: '14px', animation: 'fadeInUp 0.2s ease',
    }}>
      <div style={{ fontSize: '12px', fontWeight: 500, color: 'var(--text-secondary)', marginBottom: '10px' }}>Editar plato</div>
      <CampoTexto className="input" placeholder="Nombre"
        value={draft.nombre}
        onCommit={(val) => commitDraft({ nombre: val })}
        flushRegistry={camposFlushRef}
        maxLength={60}
        onBlur={() => setTouched(prev => ({ ...prev, nombre: true }))}
        style={{
          marginBottom: intento && touched.nombre && errores.nombre ? '4px' : '8px',
          borderColor: intento && touched.nombre && errores.nombre ? 'var(--color-danger)' : undefined,
        }} />
      {intento && touched.nombre && errores.nombre && (
        <div style={{ fontSize: '11px', color: 'var(--color-danger)', marginBottom: '8px' }}>
          {errores.nombre}
        </div>
      )}
      {!draft.hasVariantes && (
        <>
          <CampoTexto className="input" type="number" inputMode="numeric" placeholder="Precio"
            value={draft.precio}
            onCommit={(val) => commitDraft({ precio: val })}
            flushRegistry={camposFlushRef}
            onBlur={() => setTouched(prev => ({ ...prev, precio: true }))}
            style={{
              marginBottom: intento && touched.precio && errores.precio ? '4px' : '8px',
              borderColor: intento && touched.precio && errores.precio ? 'var(--color-danger)' : undefined,
            }} />
          {intento && touched.precio && errores.precio && (
            <div style={{ fontSize: '11px', color: 'var(--color-danger)', marginBottom: '8px' }}>
              {errores.precio}
            </div>
          )}
        </>
      )}
      <div style={{ position: 'relative', marginBottom: '10px' }}>
        <CampoTexto className="input" placeholder="Descripción"
          value={draft.descripcion}
          onCommit={(val) => commitDraft({ descripcion: val })}
          flushRegistry={camposFlushRef}
          showCounter maxLength={MAX_DESC}
          style={{ paddingRight: '50px' }} />
      </div>

      {/* Toggle hasVariantes */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px', marginBottom: '8px' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '13px' }}>
          <input
            type="checkbox"
            className="casilla"
            checked={draft.hasVariantes}
            onChange={(e) => {
              const turningOff = !e.target.checked && draft.hasVariantes
              if (turningOff && draft.variantes.length > 0) {
                const precios = draft.variantes
                  .map(v => parseInt(v.precio))
                  .filter(p => !isNaN(p))
                const minPrecio = precios.length > 0 ? Math.min(...precios).toString() : ''
                setDraft({
                  ...draft,
                  hasVariantes: false,
                  precio: minPrecio,
                })
              } else {
                setDraft({ ...draft, hasVariantes: e.target.checked })
              }
            }}
          />
          <span>Este plato tiene variantes (ej: tamaños, sabores)</span>
        </label>
      </div>

      {/* Variantes editor — visible only when hasVariantes */}
      {draft.hasVariantes && (
        <VarianteEditor
          variantes={draft.variantes}
          intento={intento}
          errores={errores}
          onFieldCommit={commitVariante}
          onRowsChange={(variantes) => setDraft({ ...draft, variantes })}
          flushRegistry={camposFlushRef}
          allowPendingDelete
          pendingMeta={{
            combos,
            promos,
            diaVarianteId,
            ganadorVarianteId,
          }}
        />
      )}

      {/* Foto (STRATEGIC.2): ya no es exclusiva de Básico. Tres estados en gratis:
          (1) nunca-pago con cupo (o reemplazando la existente: upsert, no consume) →
          control activo + contador; (2) nunca-pago en el límite y ESTE plato sin
          foto → control deshabilitado + upsell; (3) fue_pago (downgrade) → sin
          control; el preview sigue visible (la foto es data del dueño) con el aviso
          de que en el público está oculta. En Básico/Pro: idéntico a antes. */}
      {(() => {
        const bloqueadoPorLimite = !esBasico && !fuePago && !puedeSubirFoto && plato.foto_url == null
        const inhabilitado = subiendoFoto || bloqueadoPorLimite
        const sinControl = !esBasico && fuePago
        return (
          <div style={{ marginBottom: '10px' }}>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '6px' }}>Foto del plato</div>
            {plato.foto_url && (
              // Foto COMPLETA en su proporcion natural (CIERRE P1): conviven fotos
              // viejas 16:9 y nuevas 4:3, y la caja fija 16:9 recortaba las 4:3.
              <div style={{ width: '100%', borderRadius: 'var(--radius-sm)', overflow: 'hidden', marginBottom: '8px', background: 'var(--bg-tertiary)' }}>
                <img src={plato.foto_url} alt={plato.nombre} style={{ display: 'block', width: '100%', height: 'auto', maxHeight: '60vh', objectFit: 'contain' }} />
              </div>
            )}
            {sinControl ? (
              <div onClick={() => router.push('/suscripcion')} className="tap-card" style={{
                background: 'var(--color-warning-light)', borderRadius: 'var(--radius-sm)',
                padding: '10px 12px', fontSize: '11px', color: 'var(--color-warning)',
                lineHeight: 1.4, cursor: 'pointer',
              }}>
                Tus fotos están ocultas en el plan gratis. <span style={{ fontWeight: 500 }}>Vuelve a Básico para mostrarlas →</span>
              </div>
            ) : (
              <>
                <label className="tap-cta" style={{
                  display: 'inline-flex', alignItems: 'center', gap: '6px',
                  padding: '8px 14px', borderRadius: 'var(--radius-sm)', fontSize: '12px',
                  border: '1px solid var(--border-light)', cursor: inhabilitado ? 'not-allowed' : 'pointer',
                  color: inhabilitado ? 'var(--text-tertiary)' : 'var(--color-accent)',
                  opacity: inhabilitado ? 0.6 : 1,
                }}>
                  {subiendoFoto ? 'Subiendo...' : plato.foto_url ? 'Cambiar foto' : <><Icono icono={Camera} size={14} /> Subir foto</>}
                  <input type="file" accept="image/*" style={{ display: 'none' }}
                    disabled={inhabilitado}
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) onSelectFoto(plato.id, categoriaId, file)
                    }} />
                </label>
                <div style={{ fontSize: '10px', color: 'var(--text-tertiary)', marginTop: '4px' }}>JPG o PNG · Máximo 10MB · Se redimensiona a 800px</div>
                {!esBasico && (
                  <div style={{ fontSize: '10px', color: 'var(--text-tertiary)', marginTop: '2px' }}>
                    Fotos: {fotosUsadas} de {LIMITE_FOTOS_GRATIS} (plan gratis)
                  </div>
                )}
                {bloqueadoPorLimite && (
                  <div onClick={() => router.push('/suscripcion')} className="tap-card" style={{
                    background: 'var(--color-warning-light)', borderRadius: 'var(--radius-sm)',
                    padding: '10px 12px', fontSize: '11px', color: 'var(--color-warning)',
                    lineHeight: 1.4, cursor: 'pointer', marginTop: '6px',
                  }}>
                    Alcanzaste las {LIMITE_FOTOS_GRATIS} fotos del plan gratis. <span style={{ fontWeight: 500 }}>Actualiza a Básico para fotos ilimitadas →</span>
                  </div>
                )}
              </>
            )}
          </div>
        )
      })()}
      {fallo && <div role="alert" style={{ fontSize: '12px', color: 'var(--color-danger)', marginBottom: '8px' }}>{fallo}</div>}
      <div style={{ display: 'flex', gap: '8px' }}>
        <Boton onClick={guardar} disabled={guardando || guardado}
          style={{ flex: 1, opacity: valido ? 1 : 0.5, cursor: valido ? 'pointer' : 'default' }}>
          {guardando ? 'Guardando...' : guardado ? <><Icono icono={Check} size={14} /> Guardado</> : 'Guardar'}
        </Boton>
        <Boton variante="secundario" onClick={onClose} style={{ flex: 1 }}>Cancelar</Boton>
      </div>

      {/* Modal aviso cascade (al eliminar variantes vinculadas) */}
      {cascadeWarning && (
        <Modal
          isOpen={!!cascadeWarning}
          onClose={() => {
            cascadeWarning.onCancel()
            setCascadeWarning(null)
          }}
          title="Vas a quitar variantes vinculadas"
          maxWidth={460}
        >
          <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '12px' }}>
            {cascadeWarning.rowsToDelete.length === 1
              ? 'Esta variante tiene referencias activas:'
              : `Estas ${cascadeWarning.rowsToDelete.length} variantes tienen referencias activas:`}
          </div>

          <ul style={{ margin: 0, marginBottom: '14px', paddingLeft: '20px', fontSize: '13px', color: 'var(--text-primary)' }}>
            {cascadeWarning.rowsToDelete.map(r => (
              <li key={r.id} style={{ marginBottom: '4px' }}>{r.nombre || '(sin nombre)'}</li>
            ))}
          </ul>

          {(() => {
            // Frase dinámica (helper compartido): solo cláusulas con count > 0.
            const texto = construirTextoVinculaciones([
              { n: cascadeWarning.combosCount, sing: 'combo', plur: 'combos' },
              { n: cascadeWarning.destacadosCount, sing: 'destacado', plur: 'destacados' },
              { n: cascadeWarning.promosCount, sing: 'promo', plur: 'promos' },
            ])
            if (texto === null) return null
            return (
              <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '10px' }}>
                Vinculadas a {texto}.
              </div>
            )
          })()}

          <div style={{ fontSize: '12px', color: 'var(--color-danger)', marginBottom: '16px' }}>
            Si continuás, esas vinculaciones se eliminarán automáticamente.
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            <Boton
              variante="peligro"
              onClick={() => {
                const cb = cascadeWarning.onConfirm
                setCascadeWarning(null)
                cb()
              }}
              style={{ flex: 1 }}
            >
              Sí, continuar
            </Boton>
            <Boton
              variante="secundario"
              onClick={() => {
                const cb = cascadeWarning.onCancel
                setCascadeWarning(null)
                cb()
              }}
              style={{ flex: 1 }}
            >
              Cancelar
            </Boton>
          </div>
        </Modal>
      )}
    </div>
  )
}

export default memo(PlatoEditPanel)
