'use client'

import { useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase-browser'
import { parseCartKey, precioEfectivo } from '@/lib/cart'
import { fechaColombia } from '@/lib/fechas'
import { getSessionId } from '@/lib/analytics'
import {
  clavesNoDisponibles, leerEstadoMenu, nombresDeClaves, sinClaves, type EstadoMenu,
} from '@/lib/pedidoDisponible'
import {
  LIMITE_REVISION_MS, abrirPestana, cerrarPestana, conLimite, guardarPedido, irAWhatsApp,
  mensajePedido, olvidarPedido, recuperarPedido,
} from '@/lib/envioWhatsApp'

// listo = se puede pedir; revisando = confirmando disponibilidad (el pedido queda
// quieto); sin-confirmar = la revisión falló y el comensal decide.
export type EstadoEnvio = 'listo' | 'revisando' | 'sin-confirmar'

// ── useCart — estado y operaciones del pedido del menú público ──
// Única fuente del carrito: lo consumen tarjetas, héroes día/ganador, modal de
// combo, modal de detalle, bandeja flotante, modal de pedido y WhatsApp.
//
// preciosPromo significa exactamente "specials CONGELADOS (keys con source
// dia/ganador)": precio capturado al agregar, nunca recalculado. Las líneas SIN
// source no escriben aquí — re-derivan su promo en vivo en itemsPedido (BL.27).
export function useCart({
  todosLosPlatos,
  estadoMenu,
  ahora,
  refrescarMenu,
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
  /** Vuelve a leer plan, platos y combos para que el menú en pantalla coincida. */
  refrescarMenu: () => void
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
  const [preciosPromo, setPreciosPromo] = useState<Record<string, { precioUnitario: number; etiqueta: string }>>({})
  // Nombre de cada línea al agregarla: un plato borrado ya no está en los datos y
  // aun así hay que decirle al comensal cuál salió.
  const [nombres, setNombres] = useState<Record<string, string>>({})
  const [nota, setNota] = useState('')
  const [quitados, setQuitados] = useState<{ nombres: string[]; alEnviar: boolean }>({ nombres: [], alEnviar: false })
  const [estadoEnvio, setEstadoEnvio] = useState<EstadoEnvio>('listo')

  // Último valor para lo que corre DESPUÉS de esperar la red (un closure tendría
  // el del momento del toque).
  const vivo = useRef({ pedido, nombres, estadoMenu })
  vivo.current = { pedido, nombres, estadoMenu }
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
    // PIEZA 3c-ii: parsear ANTES del incremento para poder consultar el índice 2x1.
    // En el PRIMER add de un 2x1 la entrada de preciosPromo aún no existe, así que
    // el incremento debe derivarse del ÍNDICE (has2x1) → primer add ya suma de a 2
    // (qty par desde el inicio).
    // BL.28: el stepping consulta SOLO el índice vivo (antes también miraba el tag
    // congelado de preciosPromo, que quedaba viejo si la promo se eliminaba en el
    // admin). Edge aceptado: una línea agregada como 2x1 cuya promo luego se elimina
    // pasa a step ±1 — consistente con itemsPedido, que ya la cobra como N unidades
    // a precio normal (BL.27). Guard !source: las líneas día/ganador NUNCA step ±2
    // (su precio es congelado; un 2x1 vigente sobre el mismo plato no las afecta).
    const parsed = parseCartKey(cartKey)
    const es2x1 = !parsed.source && has2x1(parsed.platoId, parsed.varianteId ?? null)
    const incremento = es2x1 ? 2 : 1
    setPedido({ ...pedido, [cartKey]: (pedido[cartKey] || 0) + incremento })
    const plato = todosLosPlatos.find((p: any) => p.id === parsed.platoId)
    if (plato) {
      const variante = plato.variantes?.find((v: any) => v.id === parsed.varianteId)
      setNombres({ ...nombres, [cartKey]: variante ? `${plato.nombre} (${variante.nombre})` : plato.nombre })
    }
    // F8.7: si la key es de plato del día, registrar el precio especial (idempotente).
    // PIEZA 3b-ii-A / 3c-ii: para keys CON source (specials congelados), registrar el
    // precio aplicable. MUTUAMENTE EXCLUYENTE y ordenado: día → descuento → 2x1. Día
    // gana siempre (source==='dia' nunca debe sobrescribirse); 3a garantiza que
    // descuento y 2x1 no coexisten por variante.
    // BL.28: las keys SIN source ya NO escriben en preciosPromo — tras quitar las
    // lecturas del tag congelado no les queda ningún lector (itemsPedido re-deriva
    // en vivo, BL.27). preciosPromo queda solo para specials congelados.
    if (parsed.source === 'dia' && platoDia && parsed.platoId === platoDia.id) {
      setPreciosPromo({
        ...preciosPromo,
        [cartKey]: { precioUnitario: platoDia.precioEspecial, etiqueta: 'Plato del día' }
      })
    } else if (parsed.source) {
      const pct = effDiscount(parsed.platoId, parsed.varianteId ?? null)
      if (pct > 0 && plato) {
        const base = precioEfectivo(plato, parsed.varianteId)
        const precioDesc = Math.round(base * (1 - pct / 100))
        setPreciosPromo({
          ...preciosPromo,
          [cartKey]: { precioUnitario: precioDesc, etiqueta: `${pct}% OFF` }
        })
      } else if (has2x1(parsed.platoId, parsed.varianteId ?? null) && plato) {
        const base = precioEfectivo(plato, parsed.varianteId)
        setPreciosPromo({
          ...preciosPromo,
          [cartKey]: { precioUnitario: Math.round(base / 2), etiqueta: '2x1' }
        })
      }
    }
  }

  function quitarDelPedido(cartKey: string) {
    if (enviando.current) return
    // Si el plato tiene promo 2x1 VIGENTE, restar de 2 en 2 para mantener múltiplos.
    // BL.28: consulta el índice vivo (antes leía el tag congelado de preciosPromo,
    // que seguía diciendo '2x1' tras eliminar la promo en el admin, o decía nada
    // para una promo creada con la línea ya en el carrito). Mismo es2x1 que
    // agregarAlPedido, así +/- siempre step igual.
    const parsed = parseCartKey(cartKey)
    const es2x1 = !parsed.source && has2x1(parsed.platoId, parsed.varianteId ?? null)
    const decremento = es2x1 ? 2 : 1
    const c = (pedido[cartKey] || 0) - decremento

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

  // SIN useMemo a propósito (BL.27): re-deriva contra los índices vivos en cada
  // render para que editar/eliminar una promo en el admin se refleje al instante.
  const itemsPedido = Object.entries(pedido).map(([cartKey, cantidad]) => {
    const { platoId, varianteId, source } = parseCartKey(cartKey)
    const plato = todosLosPlatos.find((p: any) => p.id === platoId)
    if (!plato) return null
    const variante = varianteId
      ? (plato as any).variantes?.find((v: any) => v.id === varianteId)
      : undefined
    // Defensive: si la cartKey referencia una variante que ya no existe, descartar el item
    if (varianteId && !variante) return null
    // Promo cart-sync: día/ganador son specials congelados (precio capturado al
    // agregar; NUNCA recalcular, ver comentario de día en agregarAlPedido). Para
    // líneas normales, RE-DERIVAR descuento/2x1 contra los índices vivos
    // (effDiscount/has2x1) en vez de leer preciosPromo congelado, para que editar o
    // eliminar una promo en el admin se refleje en el carrito (precio, total,
    // WhatsApp, productos). Mismo orden y cómputo que agregarAlPedido: descuento → 2x1.
    // Si ninguna promo aplica ahora (eliminada, fuera de día/hora, promos off) →
    // promo undefined → la línea cae al precio normal del plato/variante. La cantidad
    // NO se toca: una promo revertida queda como N unidades a precio normal.
    let promo: { precioUnitario: number; etiqueta: string } | undefined
    if (source === 'dia' || source === 'ganador') {
      promo = preciosPromo[cartKey]
    } else {
      const base = precioEfectivo(plato, varianteId)
      const pct = effDiscount(platoId, varianteId ?? null)
      if (pct > 0) {
        promo = { precioUnitario: Math.round(base * (1 - pct / 100)), etiqueta: `${pct}% OFF` }
      } else if (has2x1(platoId, varianteId ?? null)) {
        promo = { precioUnitario: Math.round(base / 2), etiqueta: '2x1' }
      } else {
        promo = undefined
      }
    }
    return { plato, variante, cantidad, promo, cartKey }
  }).filter((i: any) => i !== null) as Array<{
    plato: any
    variante?: any
    cantidad: number
    promo?: { precioUnitario: number; etiqueta: string }
    cartKey: string
  }>
  const totalPedido = itemsPedido.reduce((sum, i) => {
    const unitPrice = i.promo
      ? i.promo.precioUnitario
      : (i.variante ? i.variante.precio : i.plato.precio)
    return sum + unitPrice * i.cantidad
  }, 0)
  const totalProductos = itemsPedido.reduce((sum, i) => sum + i.cantidad, 0)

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
    setQuitados(prev => ({ nombres: [...new Set([...prev.nombres, ...nuevos])], alEnviar }))
    refrescarMenu()
    return true
  }

  const leerFresco = () =>
    conLimite(signal => leerEstadoMenu(createClient(), restaurante.id, signal, restaurante.slug), LIMITE_REVISION_MS)

  // Al abrir "Tu pedido". Cubre también QR y caja, donde nada se envía. Si la
  // lectura falla, usa lo que el menú ya sabía.
  async function revisarAlAbrir() {
    if (enviando.current) return
    setEstadoEnvio('listo')
    const miTurno = ++turno.current
    const fresco = await leerFresco()
    if (miTurno !== turno.current) return
    quitarSegun(fresco ?? vivo.current.estadoMenu, false)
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
          // Precio efectivamente cobrado (promo-aware): misma expresión que la línea del
          // mensaje de WhatsApp, para que sum(precio*cantidad) coincida con total.
          precio: i.promo ? i.promo.precioUnitario : (i.variante ? i.variante.precio : i.plato.precio),
          etiqueta: i.promo ? i.promo.etiqueta : null,
        })),
      })
      if (error) console.error('No se pudo registrar el pedido:', error)
    } catch (e) {
      console.error('No se pudo registrar el pedido:', e)
    }
  }

  async function enviar(pestana: Window | null, sinConfirmar: boolean) {
    const registro = registrarPedido() // sin await: WhatsApp no espera a la base
    const msg = mensajePedido({
      restauranteNombre: restaurante.nombre,
      lineas: itemsPedido.map(i => ({
        nombre: i.variante ? `${i.plato.nombre} (${i.variante.nombre})` : i.plato.nombre,
        cantidad: i.cantidad,
        precioUnitario: i.promo ? i.promo.precioUnitario : (i.variante ? i.variante.precio : i.plato.precio),
        etiqueta: i.promo ? i.promo.etiqueta : null,
      })),
      nota,
      total: totalPedido,
      sinConfirmar,
    })
    olvidarQuitados()
    await irAWhatsApp(pestana, `https://wa.me/57${restaurante.whatsapp}?text=${encodeURIComponent(msg)}`, async () => {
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
      } else if (!quitarSegun(fresco, true, clavesSinItem)) {
        enviado = true
        await enviar(pestana, false)
      }
    } finally {
      if (!enviado) cerrarPestana(pestana)
      enviando.current = false
      setEstadoEnvio(siguiente)
    }
  }

  // Tras una revisión fallida. No vuelve a consultar, pero lo que el menú YA sabe
  // que está agotado igual sale antes de enviar.
  async function enviarSinConfirmar() {
    if (enviando.current || itemsPedido.length === 0) return
    if (quitarSegun(estadoMenu, true, clavesSinItem)) {
      setEstadoEnvio('listo')
      return
    }
    enviando.current = true
    turno.current++
    try {
      await enviar(abrirPestana(), true)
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
