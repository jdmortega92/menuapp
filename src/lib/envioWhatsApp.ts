import { formatoPrecio } from '@/lib/precio'
import { aCobrar, type PromoLinea } from '@/lib/precioPedido'

// ── Piezas del envío por WhatsApp (CIERRE 7b) ──
// Sin React, para poder probarlas: límite de tiempo, texto del mensaje, pestaña
// y respaldo del pedido. La secuencia completa vive en useCart.

export const LIMITE_REVISION_MS = 5000

/** Corre la tarea con un tope de tiempo. null = falló o se venció. */
export async function conLimite<T>(tarea: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T | null> {
  const control = new AbortController()
  let reloj: ReturnType<typeof setTimeout> | undefined
  const vencido = new Promise<null>(resolve => {
    reloj = setTimeout(() => { resolve(null); control.abort() }, ms)
  })
  try {
    return await Promise.race([tarea(control.signal), vencido])
  } catch (e) {
    console.error('Error revisando disponibilidad:', e)
    return null
  } finally {
    clearTimeout(reloj)
  }
}

export interface LineaMensaje {
  nombre: string
  cantidad: number
  precioUnitario: number
  etiqueta: string | null
  dosPorUno?: boolean
}

export function mensajePedido({ restauranteNombre, lineas, nota, total, sinConfirmar }: {
  restauranteNombre: string
  lineas: LineaMensaje[]
  nota: string
  total: number
  sinConfirmar: boolean
}): string {
  const detalle = lineas.map(l => {
    // Una sola unidad de un 2x1 se cobra completa: decir "2x1" ahí confundiría.
    const etiqueta = l.dosPorUno && l.cantidad < 2 ? null : l.etiqueta
    return `- ${l.cantidad} ${l.nombre}${etiqueta ? ` (${etiqueta})` : ''} $${formatoPrecio(aCobrar(l.precioUnitario, l.cantidad, l.dosPorUno))}`
  })
  let msg = `Hola! Vi tu menú en ${restauranteNombre} y quiero pedir:\n${detalle.join('\n')}`
  if (nota) msg += `\nNota: ${nota}`
  msg += `\nTotal: $${formatoPrecio(total)}`
  if (sinConfirmar) msg += '\n(Precios y disponibilidad sin confirmar)'
  return msg
}

// La pestaña se abre EN el toque: tras esperar la red, el teléfono la bloquearía.
// Sin 'noopener' a propósito: con él window.open devuelve null y no se podría
// ni dirigir ni cerrar. null = el navegador la bloqueó (o es un navegador
// embebido, como el de Instagram).
export function abrirPestana(): Window | null {
  let pestana: Window | null = null
  try {
    pestana = window.open('', '_blank')
  } catch {
    return null
  }
  try {
    if (pestana) {
      const { body, head } = pestana.document
      body.textContent = 'Abriendo WhatsApp...'
      body.style.cssText = 'margin:0;height:100vh;display:flex;align-items:center;justify-content:center;font:18px sans-serif'
      // Sin viewport, el teléfono dibuja la página a ancho de escritorio y el texto sale diminuto.
      const viewport = pestana.document.createElement('meta')
      viewport.name = 'viewport'
      viewport.content = 'width=device-width, initial-scale=1'
      head.appendChild(viewport)
    }
  } catch { /* cosmético: la pestaña sirve igual en blanco */ }
  return pestana
}

export function cerrarPestana(pestana: Window | null): void {
  try { pestana?.close() } catch { /* ya no existe */ }
}

/** Lleva la pestaña a WhatsApp. Si no hay pestaña, usa esta misma página; en ese
 *  caso antes corre `antesDeSalir`, porque el estado de React se puede perder. */
export async function irAWhatsApp(
  pestana: Window | null,
  url: string,
  antesDeSalir: () => Promise<void>,
): Promise<void> {
  if (pestana && !pestana.closed) {
    try {
      pestana.location.href = url
      return
    } catch { /* cae al respaldo */ }
  }
  try { await antesDeSalir() } catch (e) { console.error('Error antes de abrir WhatsApp:', e) }
  window.location.href = url
}

// ── Respaldo del pedido ──
// Solo se escribe justo antes de salir por esta misma pestaña, para que el
// comensal encuentre su pedido al volver. Vence: un precio de plato del día va
// congelado y no debe reaparecer al otro día.
export interface PedidoGuardado {
  pedido: Record<string, number>
  preciosPromo: Record<string, PromoLinea>
  nombres: Record<string, string>
  nota: string
}

const VIGENCIA_MS = 60 * 60 * 1000
const clave = (restauranteId: string) => `menuapp_pedido_${restauranteId}`

export function guardarPedido(restauranteId: string, datos: PedidoGuardado, ahora = Date.now()): void {
  try {
    window.sessionStorage.setItem(clave(restauranteId), JSON.stringify({ ...datos, guardadoEn: ahora }))
  } catch (e) {
    console.error('No se pudo respaldar el pedido:', e)
  }
}

export function olvidarPedido(restauranteId: string): void {
  try { window.sessionStorage.removeItem(clave(restauranteId)) } catch { /* sin almacenamiento */ }
}

/** Devuelve el respaldo una sola vez (lo borra al leerlo). */
export function recuperarPedido(restauranteId: string, ahora = Date.now()): PedidoGuardado | null {
  try {
    const crudo = window.sessionStorage.getItem(clave(restauranteId))
    if (!crudo) return null
    olvidarPedido(restauranteId)
    const { guardadoEn, pedido, preciosPromo, nombres, nota } = JSON.parse(crudo)
    if (!pedido || ahora - guardadoEn > VIGENCIA_MS) return null
    return { pedido, preciosPromo: preciosPromo ?? {}, nombres: nombres ?? {}, nota: nota ?? '' }
  } catch {
    return null
  }
}
