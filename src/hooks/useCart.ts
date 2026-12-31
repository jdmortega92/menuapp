'use client'

import { useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase-browser'
import { parseCartKey } from '@/lib/cart'
import { fechaColombia } from '@/lib/fechas'
import { getSessionId } from '@/lib/analytics'
import {
  clavesNoDisponibles, nombresDeClaves, sinClaves, type EstadoMenu,
} from '@/lib/pedidoDisponible'
import { leerMenuVivo, type MenuVivo } from '@/lib/lecturasMenu'
import {
  lineasPedido, pasoDeCantidad, precioUnitario, promoDeLinea, subtotalDe, totalDe, type LineaPedido, type PromoLinea,
} from '@/lib/precioPedido'
import { revisarPedido } from '@/lib/revisarPedido'
import {
  LIMITE_REVISION_MS, abrirPestana, cerrarPestana, conLimite, guardarPedido, irAWhatsApp,
  mensajePedido, olvidarPedido, recuperarPedido,
} from '@/lib/envioWhatsApp'

// listo = se puede pedir; revisando = confirmando precios y disponibilidad (el pedido queda
// quieto); sin-confirmar = la revisión falló y el comensal decide. sin-revisar = falló
// la de apertura: solo lo muestran QR y caja, porque al enviar se revisa otra vez.
export type EstadoEnvio = 'listo' | 'revisando' | 'sin-confirmar' | 'sin-revisar'

/** Lo que una revisión le cambió al pedido, hasta "Entendido". `alEnviar` = pasó al
 *  tocar "Pedir por WhatsApp" y el pedido NO se envió. */
export interface CambiosPedido {
  nombres: string[]
  alEnviar: boolean
  /** Algún precio no era el que se veía (CIERRE 10). */
  precios?: boolean
}

// ── useCart — estado y operaciones del pedido del menú público ──
// Única fuente del carrito: lo consumen tarjetas, héroes día/ganador, modal de
// combo, modal de detalle, bandeja flotante, modal de pedido y WhatsApp.
//
// preciosPromo significa exactamente "specials CONGELADOS (keys con source
// dia/ganador)": precio capturado al agregar. Se vuelve a calcular SOLO contra una
// lectura directa de la base, al abrir "Tu pedido" y al enviar (CIERRE 10): el menú
// puede venir de una copia vieja. Las líneas SIN source no escriben aquí —
// re-derivan su promo en vivo en itemsPedido (BL.27).
export function useCart({
  todosLosPlatos,
  estadoMenu,
  ahora,
  aplicarMenuVivo,
  platoDia,
  effDiscount,
  has2x1,
  restaurante,
  esQR,
  qrMesa,
  pedidoAbierto,
}: {
  todosLosPlatos: any[]
  /** Disponibilidad según lo que el menú tiene cargado (puede estar vieja). */
  estadoMenu: EstadoMenu
  ahora: Date
  /** Pone en pantalla lo recién leído, para que el menú coincida con el pedido. */
  aplicarMenuVivo: (m: MenuVivo) => void
  platoDia: any
  effDiscount: (platoId: string, varianteId: string | null) => number
  has2x1: (platoId: string, varianteId: string | null) => boolean
  restaurante: any
  esQR: boolean
  qrMesa: string | null
  /** "Tu pedido" está en pantalla. */
  pedidoAbierto: boolean
}) {
  const [pedido, setPedido] = useState<Record<string, number>>({})
  const [preciosPromo, setPreciosPromo] = useState<Record<string, PromoLinea>>({})
  // Nombre de cada línea al agregarla: un plato borrado ya no está en los datos y
  // aun así hay que decirle al comensal cuál salió.
  const [nombres, setNombres] = useState<Record<string, string>>({})
  const [nota, setNota] = useState('')
  const [quitados, setQuitados] = useState<CambiosPedido>({ nombres: [], alEnviar: false })
  const [estadoEnvio, setEstadoEnvio] = useState<EstadoEnvio>('listo')

  // SIN useMemo a propósito (BL.27): se re-deriva con lo que hay en pantalla en cada
  // render para que editar o eliminar una promo se refleje al instante.
  const precios = { platos: todosLosPlatos, platoDia, effDiscount, has2x1 }
  const itemsPedido = lineasPedido(pedido, preciosPromo, precios)
  const totalPedido = totalDe(itemsPedido)
  const totalProductos = itemsPedido.reduce((sum, i) => sum + i.cantidad, 0)

  // Último valor para lo que corre DESPUÉS de esperar la red (un closure tendría
  // el del momento del toque).
  const vivo = useRef({ pedido, nombres, estadoMenu, preciosPromo, itemsPedido })
  vivo.current = { pedido, nombres, estadoMenu, preciosPromo, itemsPedido }
  // Hay un envío en curso: bloquea el doble toque y los cambios al pedido, para
  // que lo que se envía sea lo que el comensal ve.
  const enviando = useRef(false)
  // Un envío deja sin efecto la revisión de apertura que aún no haya respondido.
  const turno = useRef(0)
  const respaldado = useRef(false)

  // Al volver de WhatsApp por la misma pestaña (ver irAWhatsApp), recuperar el pedido.
  const restauranteId: string | undefined = restaurante?.id
  useEffect(() => {
    if (!restauranteId) return
    const guardado = recuperarPedido(restauranteId)
    if (!guardado) return
    setPedido(guardado.pedido)
    setPreciosPromo(guardado.preciosPromo)
    setNombres(guardado.nombres)
    setNota(guardado.nota)
  }, [restauranteId])

  // Si la página siguió viva y el pedido cambió, el respaldo ya no vale.
  useEffect(() => {
    if (!respaldado.current || !restauranteId) return
    respaldado.current = false
    olvidarPedido(restauranteId)
  }, [pedido, nota, restauranteId])

  function agregarAlPedido(cartKey: string) {
    if (enviando.current) return
    // El paso consulta el índice VIVO (BL.28), no una etiqueta congelada: si la promo se
    // elimina, la línea vuelve a ±1 y se cobra a precio normal (BL.27). Las líneas
    // día/ganador van siempre de a una; si al ganador le aplica un 2x1, "Tu pedido"
    // avisa que la siguiente sale gratis.
    const parsed = parseCartKey(cartKey)
    const actual = pedido[cartKey] || 0
    const es2x1 = !parsed.source && has2x1(parsed.platoId, parsed.varianteId ?? null)
    setPedido({ ...pedido, [cartKey]: actual + pasoDeCantidad(actual, es2x1) })
    const plato = todosLosPlatos.find((p: any) => p.id === parsed.platoId)
    if (plato) {
      const variante = plato.variantes?.find((v: any) => v.id === parsed.varianteId)
      setNombres({ ...nombres, [cartKey]: variante ? `${plato.nombre} (${variante.nombre})` : plato.nombre })
    }
    // Solo las keys CON source (día/ganador) guardan su precio; las demás derivan la
    // promo en vivo (BL.27/BL.28). `desde` es el de la primera vez: agregar otra
    // unidad no puede alargar el horario del plato del día.
    if (parsed.source) {
      const promo = promoDeLinea(cartKey, precios, preciosPromo[cartKey]?.desde ?? Date.now())
      const resto = sinClaves(preciosPromo, [cartKey])
      setPreciosPromo(promo ? { ...resto, [cartKey]: promo } : resto)
    }
  }

  function quitarDelPedido(cartKey: string) {
    if (enviando.current) return
    // Mismo paso que agregarAlPedido, así + y − siempre se deshacen.
    const parsed = parseCartKey(cartKey)
    const actual = pedido[cartKey] || 0
    const es2x1 = !parsed.source && has2x1(parsed.platoId, parsed.varianteId ?? null)
    const c = actual - pasoDeCantidad(actual, es2x1)

    if (c <= 0) {
      const n = { ...pedido }
      delete n[cartKey]
      // Si se elimina totalmente, limpiar también el precio promo asociado
      const p = { ...preciosPromo }
      delete p[cartKey]
      setPedido(n)
      setPreciosPromo(p)
    } else {
      setPedido({ ...pedido, [cartKey]: c })
    }
  }

  // ── Disponibilidad (C-07) ──
  // Líneas que, con lo ya cargado, no se pueden servir (aviso en la página).
  const clavesAgotadas = clavesNoDisponibles(Object.keys(pedido), estadoMenu, ahora)
  const nombresNoDisponibles = nombresDeClaves(clavesAgotadas, nombres)

  function borrarLineas(claves: string[]) {
    setPedido(prev => sinClaves(prev, claves))
    setPreciosPromo(prev => sinClaves(prev, claves))
  }

  // Quita del pedido lo que `estado` dice que no se puede servir, más
  // `clavesPerdidas`, y lo anota para el aviso. true = quitó algo.
  function quitarSegun(estado: EstadoMenu, alEnviar: boolean, clavesPerdidas: string[] = []): boolean {
    const actuales = Object.keys(vivo.current.pedido)
    return quitarLineas([...new Set([...clavesNoDisponibles(actuales, estado, new Date()), ...clavesPerdidas])], alEnviar)
  }

  function quitarLineas(claves: string[], alEnviar: boolean): boolean {
    if (claves.length === 0) return false
    const nuevos = nombresDeClaves(claves, vivo.current.nombres)
    borrarLineas(claves)
    // Se acumulan hasta "Entendido": un aviso sin leer no se pierde.
    setQuitados(prev => ({ ...prev, nombres: [...new Set([...prev.nombres, ...nuevos])], alEnviar }))
    return true
  }

  const leerFresco = () =>
    conLimite(signal => leerMenuVivo(createClient(), restaurante.id, restaurante.slug, signal), LIMITE_REVISION_MS)

  // Compara `vistas` (lo que el comensal tiene en pantalla) con lo recién leído, y
  // deja pantalla y pedido al día. true = nada cambió: se puede enviar tal cual.
  function revisarContra(fresco: MenuVivo, vistas: LineaPedido[], alEnviar: boolean): boolean {
    const { pedido: actual, preciosPromo: congelados } = vivo.current
    const r = revisarPedido({ fresco, pedido: actual, congelados, vistas, ahora: new Date() })
    aplicarMenuVivo(fresco)
    setPreciosPromo(r.congelados)
    quitarLineas(r.fuera, alEnviar)
    if (r.cambioPrecio) setQuitados(prev => ({ ...prev, alEnviar, precios: true }))
    return r.seEnvia
  }

  // Al abrir "Tu pedido". Cubre también QR y caja, donde nada se envía. Si la
  // lectura falla, usa lo que el menú ya sabía.
  async function revisarAlAbrir() {
    if (enviando.current) return
    setEstadoEnvio('listo')
    const miTurno = ++turno.current
    const fresco = await leerFresco()
    if (miTurno !== turno.current) return
    if (fresco) revisarContra(fresco, vivo.current.itemsPedido, false)
    else {
      quitarSegun(vivo.current.estadoMenu, false)
      setEstadoEnvio('sin-revisar')
    }
  }

  function limpiarNoDisponibles() {
    if (!enviando.current) borrarLineas(clavesAgotadas)
  }

  function olvidarQuitados() {
    setQuitados({ nombres: [], alEnviar: false })
  }

  // Líneas del pedido que el menú en memoria no puede mostrar ni cobrar (plato
  // borrado): sin esto saldrían del mensaje en silencio.
  const clavesSinItem = Object.keys(pedido).filter(k => !itemsPedido.some(i => i.cartKey === k))
  // Con "Tu pedido" abierto, un refresco del menú puede llevarse una línea (plato
  // borrado, u oculto al vencer el plan): se quita con su aviso, no en silencio.
  // En QR y caja nada se envía, así que ninguna otra revisión lo diría. Durante un
  // envío espera a que termine (estadoEnvio vuelve a disparar el efecto).
  const sinItemFirma = clavesSinItem.join('|')
  useEffect(() => {
    if (!pedidoAbierto || !sinItemFirma || enviando.current) return
    quitarLineas(sinItemFirma.split('|'), false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedidoAbierto, sinItemFirma, estadoEnvio])

  // ── Envío ──
  // Guarda el pedido en la base. NUNCA lanza ni rechaza: un fallo aquí no puede
  // impedir que se abra WhatsApp. La nota NO se guarda (CIERRE 8): es texto libre
  // del comensal (nombre, dirección, teléfono) y va solo en el mensaje.
  async function registrarPedido(): Promise<void> {
    try {
      const { error } = await createClient().from('pedidos_whatsapp').insert({
        restaurante_id: restaurante.id,
        origen: esQR ? 'qr' : 'enlace',
        mesa: qrMesa || null,
        fecha: fechaColombia(),
        total: totalPedido,
        session_id: getSessionId(),
        productos: itemsPedido.map(i => ({
          nombre: i.variante ? `${i.plato.nombre} (${i.variante.nombre})` : i.plato.nombre,
          cantidad: i.cantidad,
          // Con 2x1, precio*cantidad no es lo que se cobra: la suma de subtotal es el total.
          precio: precioUnitario(i),
          subtotal: subtotalDe(i),
          etiqueta: i.promo ? i.promo.etiqueta : null,
        })),
      })
      if (error) console.error('No se pudo registrar el pedido:', error)
    } catch (e) {
      console.error('No se pudo registrar el pedido:', e)
    }
  }

  async function enviar(pestana: Window | null, sinConfirmar: boolean, whatsapp: string) {
    const registro = registrarPedido() // sin await: WhatsApp no espera a la base
    const msg = mensajePedido({
      restauranteNombre: restaurante.nombre,
      lineas: itemsPedido.map(i => ({
        nombre: i.variante ? `${i.plato.nombre} (${i.variante.nombre})` : i.plato.nombre,
        cantidad: i.cantidad,
        precioUnitario: precioUnitario(i),
        etiqueta: i.promo ? i.promo.etiqueta : null,
        dosPorUno: i.promo?.dosPorUno,
      })),
      nota,
      total: totalPedido,
      sinConfirmar,
    })
    olvidarQuitados()
    await irAWhatsApp(pestana, `https://wa.me/57${whatsapp}?text=${encodeURIComponent(msg)}`, async () => {
      // Se sale por esta misma pestaña: respaldar el pedido y darle un momento al
      // registro, que la navegación cancelaría.
      guardarPedido(restaurante.id, { pedido, preciosPromo, nombres, nota })
      respaldado.current = true
      await Promise.race([registro, new Promise<void>(resolve => setTimeout(resolve, 2000))])
    })
  }

  async function pedirPorWhatsApp() {
    if (enviando.current || itemsPedido.length === 0) return
    enviando.current = true
    turno.current++
    const pestana = abrirPestana() // en el toque, antes de esperar la red
    let enviado = false
    let siguiente: EstadoEnvio = 'listo'
    setEstadoEnvio('revisando')
    try {
      const fresco = await leerFresco()
      if (!fresco) {
        siguiente = 'sin-confirmar'
      } else if (revisarContra(fresco, itemsPedido, true)) {
        // Se envía itemsPedido, lo que el comensal vio al tocar: se acaba de comprobar
        // que sus precios son los de la base.
        enviado = true
        await enviar(pestana, false, fresco.restaurante!.whatsapp!)
      }
    } finally {
      if (!enviado) cerrarPestana(pestana)
      enviando.current = false
      setEstadoEnvio(siguiente)
    }
  }

  // Tras una revisión fallida. No vuelve a consultar, pero lo que el menú YA sabe
  // que está agotado igual sale antes de enviar. El mensaje dice que los precios y la
  // disponibilidad van sin confirmar.
  async function enviarSinConfirmar() {
    if (enviando.current || itemsPedido.length === 0) return
    if (quitarSegun(estadoMenu, true, clavesSinItem)) {
      setEstadoEnvio('listo')
      return
    }
    enviando.current = true
    turno.current++
    try {
      await enviar(abrirPestana(), true, restaurante.whatsapp)
    } finally {
      enviando.current = false
      setEstadoEnvio('listo')
    }
  }

  return {
    pedido,
    nota,
    setNota,
    agregarAlPedido,
    quitarDelPedido,
    itemsPedido,
    totalPedido,
    totalProductos,
    estadoEnvio,
    pedirPorWhatsApp,
    enviarSinConfirmar,
    revisarAlAbrir,
    quitados,
    olvidarQuitados,
    nombresNoDisponibles,
    limpiarNoDisponibles,
  }
}
