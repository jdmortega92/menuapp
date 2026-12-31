import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

// CIERRE 8: reglas que viven en componentes y hooks, sin entorno de DOM para
// probarlos. Se vigila el codigo fuente. Que la nota SI llega a WhatsApp lo prueba
// envioWhatsApp.test.ts.
const fuente = (ruta: string) => readFileSync(new URL(`../../${ruta}`, import.meta.url), 'utf8')

describe('datos personales', () => {
  it('el pedido se guarda sin la nota, y el mensaje la lleva', () => {
    const src = fuente('hooks/useCart.ts')
    const guardar = src.slice(src.indexOf(".from('pedidos_whatsapp').insert("), src.indexOf('async function enviar('))
    expect(guardar).toContain('session_id')
    expect(guardar).not.toMatch(/\bnota\b/)
    const mensaje = src.slice(src.indexOf('mensajePedido({'), src.indexOf('sinConfirmar,\n'))
    expect(mensaje).toMatch(/\bnota,/)
  })

  it.each(['app/registro/page.tsx', 'app/completa-perfil/page.tsx'])('%s crea restaurantes y muestra la aceptacion', (ruta) => {
    const src = fuente(ruta)
    // CIERRE 9: el insert vive en lib/crearRestaurante; la pagina lo llama.
    expect(src).toMatch(/await crearRestaurante\(/)
    expect(fuente('lib/crearRestaurante.ts')).toMatch(/\.from\('restaurantes'\)\s*\.insert\(/)
    expect(src).toContain('<AceptacionLegal />')
  })

  // El clic en Google ya crea el usuario: la frase va pegada al boton.
  it.each(['app/registro/page.tsx', 'app/login/page.tsx'])('%s muestra la aceptacion junto al boton de Google', (ruta) => {
    expect(fuente(ruta)).toMatch(/con Google\s*<\/button>\s*<AceptacionLegal /)
  })
})
