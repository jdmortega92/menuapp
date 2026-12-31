import { menuAhora } from '@/lib/armarMenu'
import type { MenuVivo } from '@/lib/lecturasMenu'
import { clavesNoDisponibles } from '@/lib/pedidoDisponible'
import { congelar, lineasPedido, preciosCambiaron, type LineaPedido, type PromoLinea } from '@/lib/precioPedido'

// ── El pedido contra la base (CIERRE 10) ── PURO ──
// Se corre al abrir "Tu pedido" y al tocar "Pedir por WhatsApp", con una lectura
// recién hecha. La pantalla puede venir de una copia vieja: aquí se decide si lo que
// el comensal ve es lo que de verdad cuesta.

export interface Revision {
  /** Líneas que ya no se pueden servir. */
  fuera: string[]
  /** Alguna línea que queda no estaba en pantalla con su precio de ahora. */
  cambioPrecio: boolean
  /** Precios de día y ganador según la base. */
  congelados: Record<string, PromoLinea>
  /** Nada cambió y el restaurante recibe pedidos: sale tal como se ve. */
  seEnvia: boolean
}

export function revisarPedido({ fresco, pedido, congelados: previos, vistas, ahora }: {
  fresco: MenuVivo
  pedido: Record<string, number>
  congelados: Record<string, PromoLinea>
  vistas: LineaPedido[]
  ahora: Date
}): Revision {
  const { estadoMenu, precios } = menuAhora(fresco, ahora)
  const claves = Object.keys(pedido)
  const congelados = congelar(claves, previos, precios, ahora.getTime())
  const frescas = lineasPedido(pedido, congelados, precios)
  const agotadas = clavesNoDisponibles(claves, estadoMenu, ahora)
  const fuera = claves.filter(k => agotadas.includes(k) || !frescas.some(l => l.cartKey === k))
  // Lo que sale tiene su propio aviso; su precio ya no importa.
  const cambioPrecio = preciosCambiaron(vistas, frescas.filter(l => !fuera.includes(l.cartKey)))
  const recibe = !!fresco.config?.whatsapp_activo && !!fresco.restaurante?.whatsapp
  return { fuera, cambioPrecio, congelados, seEnvia: fuera.length === 0 && !cambioPrecio && recibe }
}
