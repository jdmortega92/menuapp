import { describe, it, expect } from 'vitest'
import { PUBLIC_BASE_URL, PUBLIC_HOST, urlMenuPublico, urlRegistroRef } from './urls'

// Los QR se imprimen en papel: un dominio equivocado no se puede corregir.
describe('urls públicas', () => {
  it('dominio único: https://menuapp.com.co', () => {
    expect(PUBLIC_BASE_URL).toBe('https://menuapp.com.co')
    expect(PUBLIC_HOST).toBe('menuapp.com.co')
  })

  it('menú público y QR de mesa', () => {
    expect(urlMenuPublico('ejemplo')).toBe('https://menuapp.com.co/ejemplo')
    expect(`${urlMenuPublico('ejemplo')}?qr=mesa1`).toBe('https://menuapp.com.co/ejemplo?qr=mesa1')
  })

  it('enlace de referido', () => {
    expect(urlRegistroRef('ABC123')).toBe('https://menuapp.com.co/registro?ref=ABC123')
  })

  it('nunca emite menuapp.co ni vercel.app', () => {
    for (const url of [PUBLIC_BASE_URL, urlMenuPublico('x'), urlRegistroRef('y')]) {
      expect(url).not.toMatch(/menuapp\.co(\/|$)/)
      expect(url).not.toContain('vercel.app')
    }
  })
})
