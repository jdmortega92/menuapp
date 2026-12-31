import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  abrirPestana, cerrarPestana, conLimite, guardarPedido, irAWhatsApp, mensajePedido, olvidarPedido, recuperarPedido,
} from './envioWhatsApp'

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('conLimite', () => {
  it('devuelve el resultado si llega a tiempo', async () => {
    expect(await conLimite(async () => 'ok', 5000)).toBe('ok')
  })
  it('devuelve null si la tarea falla', async () => {
    expect(await conLimite(async () => { throw new Error('sin red') }, 5000)).toBeNull()
  })
  it('a los 5 segundos se rinde y cancela la lectura', async () => {
    vi.useFakeTimers()
    let signal!: AbortSignal
    let resultado: unknown = 'pendiente'
    const p = conLimite(s => { signal = s; return new Promise(() => {}) }, 5000).then(r => { resultado = r })
    await vi.advanceTimersByTimeAsync(4999)
    expect(resultado).toBe('pendiente')
    await vi.advanceTimersByTimeAsync(1)
    await p
    expect(resultado).toBeNull()
    expect(signal.aborted).toBe(true)
  })
})

describe('mensajePedido', () => {
  const base = {
    restauranteNombre: 'La Fogata',
    lineas: [
      { nombre: 'Ajiaco', cantidad: 2, precioUnitario: 500, etiqueta: null },
      { nombre: 'Limonada (Grande)', cantidad: 1, precioUnitario: 300, etiqueta: '20% OFF' },
    ],
    nota: 'sin cebolla',
    total: 1300 - 400,
  }
  it('confirmado: mismo formato de siempre, sin la línea extra', () => {
    const msg = mensajePedido({ ...base, sinConfirmar: false })
    expect(msg.startsWith('Hola! Vi tu menú en La Fogata y quiero pedir:\n- 2 Ajiaco $')).toBe(true)
    expect(msg).toContain('\n- 1 Limonada (Grande) (20% OFF) $300\nNota: sin cebolla\nTotal: $900')
    expect(msg).not.toContain('sin confirmar')
  })
  it('sin confirmar: la línea va al final', () => {
    expect(mensajePedido({ ...base, sinConfirmar: true }).endsWith('\nTotal: $900\n(Precios y disponibilidad sin confirmar)')).toBe(true)
  })
})

describe('pestaña de WhatsApp', () => {
  const URL_WA = 'https://wa.me/57300?text=x'
  const ventana = (open: () => any) => {
    const w = { open: vi.fn(open), location: { href: 'menu' } }
    vi.stubGlobal('window', w)
    return w
  }

  it('usa la pestaña abierta en el toque y no mueve el menú', async () => {
    const pestana: any = { closed: false, document: { body: {} }, location: { href: '' } }
    const w = ventana(() => pestana)
    const antes = vi.fn(async () => {})
    await irAWhatsApp(abrirPestana(), URL_WA, antes)
    expect(pestana.location.href).toBe(URL_WA)
    expect(w.location.href).toBe('menu')
    expect(antes).not.toHaveBeenCalled()
  })
  it('mientras se revisa, la pestaña dice "Abriendo WhatsApp..." centrado', () => {
    const body: any = { style: {} }
    const appendChild = vi.fn()
    ventana(() => ({ document: { body, head: { appendChild }, createElement: () => ({}) } }))
    abrirPestana()
    expect(body.textContent).toBe('Abriendo WhatsApp...')
    expect(body.style.cssText).toContain('align-items:center;justify-content:center')
    expect(appendChild).toHaveBeenCalledWith({ name: 'viewport', content: 'width=device-width, initial-scale=1' })
  })
  it('si no se puede escribir en la pestaña, el pedido sale igual', async () => {
    const pestana: any = { closed: false, get document() { throw new Error('sin acceso') }, location: { href: '' } }
    ventana(() => pestana)
    const abierta = abrirPestana()
    expect(abierta).toBe(pestana)
    await irAWhatsApp(abierta, URL_WA, async () => {})
    expect(pestana.location.href).toBe(URL_WA)
  })
  it('window.open null: respalda el pedido ANTES de salir por la misma página', async () => {
    const w = ventana(() => null)
    const antes = vi.fn(async () => { expect(w.location.href).toBe('menu') })
    await irAWhatsApp(abrirPestana(), URL_WA, antes)
    expect(antes).toHaveBeenCalledOnce()
    expect(w.location.href).toBe(URL_WA)
  })
  it('pestaña cerrada por el comensal, o window.open que lanza: usa la misma página', async () => {
    const w = ventana(() => { throw new Error('bloqueada') })
    expect(abrirPestana()).toBeNull()
    await irAWhatsApp({ closed: true } as any, URL_WA, async () => {})
    expect(w.location.href).toBe(URL_WA)
  })
  it('un fallo al respaldar no impide abrir WhatsApp', async () => {
    const w = ventana(() => null)
    await irAWhatsApp(null, URL_WA, async () => { throw new Error('sin espacio') })
    expect(w.location.href).toBe(URL_WA)
  })
  it('cerrarPestana cierra, y tolera null', () => {
    const close = vi.fn()
    cerrarPestana({ close } as any)
    expect(close).toHaveBeenCalledOnce()
    expect(() => cerrarPestana(null)).not.toThrow()
  })
})

describe('respaldo del pedido', () => {
  const datos = { pedido: { a: 2 }, preciosPromo: {}, nombres: { a: 'Ajiaco' }, nota: 'hola' }
  beforeEach(() => {
    const m = new Map<string, string>()
    vi.stubGlobal('window', { sessionStorage: {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => { m.set(k, v) },
      removeItem: (k: string) => { m.delete(k) },
    } })
  })

  it('se recupera completo y una sola vez', () => {
    guardarPedido('r1', datos)
    expect(recuperarPedido('r1')).toEqual(datos)
    expect(recuperarPedido('r1')).toBeNull()
  })
  it('es por restaurante y se puede olvidar', () => {
    guardarPedido('r1', datos)
    expect(recuperarPedido('r2')).toBeNull()
    olvidarPedido('r1')
    expect(recuperarPedido('r1')).toBeNull()
  })
  it('vence a la hora', () => {
    guardarPedido('r1', datos, 0)
    expect(recuperarPedido('r1', 60 * 60 * 1000 + 1)).toBeNull()
  })
  it('sin almacenamiento no lanza', () => {
    vi.stubGlobal('window', { get sessionStorage() { throw new Error('bloqueado') } })
    expect(() => guardarPedido('r1', datos)).not.toThrow()
    expect(recuperarPedido('r1')).toBeNull()
  })
})
