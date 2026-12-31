#!/usr/bin/env node
// Sonda de SANDBOX (CIERRE 9): se puede buscar una transaccion por su referencia?
// Wompi no lo documenta y de eso depende el barrido de pagos manuales
// (buscarTransaccionesPorReferencia en src/lib/wompiApi.ts).
//
// USO, desde la raiz del repo, con el id de una transaccion de sandbox:
//   node --env-file=.env.local scripts/probar-wompi.mjs <id-de-transaccion>
//
// Solo hace dos GET. Se niega a correr con llaves de produccion y siempre habla con
// la URL de sandbox. Imprime codigos HTTP, cuantos resultados llegaron y si el id
// coincide; jamas una llave, la referencia ni los datos del pago.

const BASE = 'https://sandbox.wompi.co/v1'

function salir(mensaje) {
  console.error(`[probar-wompi] ${mensaje}`)
  process.exit(1)
}

const llave = (process.env.WOMPI_PRIVATE_KEY ?? '').trim()
const publica = (process.env.NEXT_PUBLIC_WOMPI_PUBLIC_KEY ?? '').trim()
if (!llave) salir('falta WOMPI_PRIVATE_KEY: corre con node --env-file=.env.local')
if (!llave.startsWith('prv_test_') || (publica && !publica.startsWith('pub_test_'))) {
  salir('las llaves no son de sandbox: no se hace nada')
}

const id = process.argv[2]
if (!id || !/^[A-Za-z0-9-]+$/.test(id)) salir('falta el id de la transaccion (o tiene caracteres raros)')

async function pedir(ruta) {
  try {
    const res = await fetch(`${BASE}${ruta}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${llave}` },
      signal: AbortSignal.timeout(15000),
    })
    return { status: res.status, cuerpo: await res.json().catch(() => null) }
  } catch (err) {
    salir(`no hubo respuesta de Wompi (${err?.name ?? 'error'})`)
  }
}

const porId = await pedir(`/transactions/${encodeURIComponent(id)}`)
console.log(`[probar-wompi] 1. por id: HTTP ${porId.status}`)
const referencia = porId.cuerpo?.data?.reference
if (porId.status !== 200 || typeof referencia !== 'string') salir('no se pudo leer esa transaccion')

const porRef = await pedir(`/transactions?reference=${encodeURIComponent(referencia)}`)
const lista = porRef.cuerpo?.data
console.log(`[probar-wompi] 2. por referencia: HTTP ${porRef.status}`)
console.log(`[probar-wompi]    resultados: ${Array.isArray(lista) ? lista.length : 'no es una lista'}`)
const coincide = Array.isArray(lista) && lista.some((t) => t?.id === id)
const todasIguales = Array.isArray(lista) && lista.every((t) => t?.reference === referencia)
console.log(`[probar-wompi]    el id coincide: ${coincide ? 'si' : 'no'}`)
console.log(`[probar-wompi]    todas son de esa referencia: ${todasIguales ? 'si' : 'no'}`)
console.log(
  porRef.status === 200 && coincide && todasIguales
    ? '[probar-wompi] SIRVE: la busqueda por referencia funciona en sandbox.'
    : '[probar-wompi] NO SIRVE: no sueltes el freno todavia.'
)
