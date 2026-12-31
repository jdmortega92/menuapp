import { leerClaimsAceptacion, type ClaimsAceptacion, type WompiTransaction } from './wompi'
import { entornoWompiActual } from './wompiEntorno'
import { esIdTransaccionValido } from './pagos/transaccion'

// ── Llamadas HTTP a la API de Wompi (F4.c-4) ─────────────────────────────
// SEPARADO de lib/wompi.ts A PROPOSITO: ese modulo es puro y unit-testeable
// (firmas, fechas, parsers) y debe seguir siendolo. Aqui vive todo lo que hace
// red y todo lo que toca las credenciales.
//
// QUE LLAVE USA CADA ENDPOINT — esto NO es intercambiable y confundirlo da 401:
//   GET  /v1/merchants/{public_key}  -> NINGUNA cabecera. La llave publica va en
//        el PATH; mandar Authorization aqui no aporta nada.
//   POST /v1/tokens/nequi            -> PUBLICA. La tokenizacion es la operacion
//        pensada para ser segura desde el cliente (por eso el Widget puede
//        tokenizar una tarjeta sin exponer nada). Mandar la privada da 401.
//   POST /v1/tokens/cards            -> PUBLICA (mismo motivo). F4.c-6.
//   POST /v1/payment_sources         -> PRIVADA. Probado en el spike F4.c-2/Q1:
//        sin auth -> 401 INVALID_ACCESS_TOKEN; con pub_test_ -> 401 "Solicitud
//        no autorizada"; con prv_test_ -> 201. Igual el GET de la fuente.
//   GET  /v1/tokens/nequi/{token}    -> PUBLICA, como su POST (CIERRE 9).
//   GET  /v1/payment_sources/{id}    -> PRIVADA (CIERRE 9).
//   POST /v1/transactions            -> PRIVADA. El cobro automatico del cron.
//   GET  /v1/transactions?reference= -> PRIVADA. SIN CONFIRMAR en la doc de Wompi
//        (CIERRE 9): ver buscarTransaccionesPorReferencia.
//   GET  /v1/transactions/{id}       -> PRIVADA (consulta de una transaccion; el
//        retorno del checkout, CIERRE 5a). Sin llave o con la publica Wompi
//        responde 404 NOT_FOUND_ERROR aun si la transaccion existe (smoke 5a).
//
// La regla de fondo: TOKENIZAR es publico, GUARDAR y COBRAR son privados.
//
// WOMPI_PRIVATE_KEY no lleva prefijo NEXT_PUBLIC_, asi que Next jamas la
// inlinea en el bundle del navegador; y este modulo solo lo importan route
// handlers (server). El enrolamiento con Nequi, de hecho, NO necesita la llave
// privada en ningun momento: la usa solo el webhook, al crear la fuente.

// ENTORNO (CIERRE 4, W-1): la base de la API ya no sale de WOMPI_API_URL con
// sandbox por defecto. La resuelve lib/wompiEntorno a partir del prefijo de las
// llaves, y si no cuadra NO SE MANDA NINGUNA PETICION (ver pedir).

/** Que credencial viaja en la cabecera Authorization de una llamada. */
export type Llave = 'publica' | 'privada' | 'ninguna'

function valorDe(llave: Llave): string {
  if (llave === 'publica') return (process.env.NEXT_PUBLIC_WOMPI_PUBLIC_KEY ?? '').trim()
  if (llave === 'privada') return (process.env.WOMPI_PRIVATE_KEY ?? '').trim()
  return ''
}

/** Verifica SOLO las credenciales que la operacion necesita de verdad. Solo se
 *  loguea CUALES faltan (S-1, CIERRE 5a): ni el valor ni su longitud — la
 *  longitud de un secreto tambien es informacion sobre el secreto. */
export function credencialesListas(etiqueta: string, necesita: Llave[]): boolean {
  const faltan = necesita.filter((l) => valorDe(l).length === 0)
  if (faltan.length > 0) console.error(`[${etiqueta}] falta la llave: ${faltan.join(', ')}`)
  return faltan.length === 0
}

/** Resultado uniforme: las rutas deciden que responder, nadie lanza. */
export type ResultadoWompi<T> =
  | { ok: true; datos: T }
  | {
      ok: false
      status: number
      mensaje: string
      /** Un 422 por referencia ya usada, o que no dice por que (CIERRE 9). */
      referenciaRepetida?: true
    }

/** true si un 422 habla de la referencia o si no se puede saber de que habla.
 *  Wompi responde error.messages = { reference: ["La referencia ya ha sido
 *  usada"] }. Ante la duda es true: tratar una referencia repetida como rechazo
 *  le diria al dueno "no se te cobro nada" cuando quiza si se le cobro. Los
 *  mensajes se miran, nunca se loguean: pueden traer datos del usuario. */
function hablaDeLaReferencia(cuerpo: unknown): boolean {
  const mensajes = (cuerpo as { error?: { messages?: unknown } } | null)?.error?.messages
  if (!mensajes || typeof mensajes !== 'object' || Object.keys(mensajes).length === 0) return true
  return 'reference' in mensajes || /referencia|reference/i.test(JSON.stringify(mensajes))
}

// LIMITE DE TIEMPO (CIERRE 6b, N7) de cada peticion, cuerpo de la respuesta
// incluido. Al vencer se devuelve status 0, igual que una red caida: en un cobro
// eso es "resultado desconocido", nunca "fallido".
export const LIMITE_WOMPI_MS = 10_000
/** El cobro espera mas: cortarlo antes de tiempo manda la fila a REVISION. */
export const LIMITE_COBRO_MS = 30_000

async function pedir<T>(p: {
  metodo: 'GET' | 'POST'
  /** Ruta para el LOG (sin ids ni llaves), no la URL real. */
  ruta: string
  /** Ruta REAL bajo la base de la API (puede llevar ids), p.ej. '/transactions'. */
  path: string
  llave: Llave
  cuerpo?: unknown
  limiteMs?: number
  etiqueta: string
}): Promise<ResultadoWompi<T>> {
  // Fail-closed: sin entorno coherente no sale nada hacia Wompi.
  const entorno = entornoWompiActual()
  if (!entorno.ok) {
    console.error(`[${p.etiqueta}] ${p.metodo} ${p.ruta} NO enviado: entorno de Wompi no resuelto`)
    return { ok: false, status: 500, mensaje: 'Entorno de Wompi no configurado' }
  }
  const url = `${entorno.apiBase}${p.path}`

  const credencial = valorDe(p.llave)
  if (p.llave !== 'ninguna' && !credencial) {
    console.error(`[${p.etiqueta}] ${p.metodo} ${p.ruta} SIN llave ${p.llave} configurada`)
    return { ok: false, status: 500, mensaje: `Falta la llave ${p.llave}` }
  }

  // Este sello es la linea que hace diagnosticable un 401 de un vistazo: dice
  // QUE llave se uso en QUE ruta — el bug de la primera version fue firmar la
  // tokenizacion con la privada. Sin longitudes (S-1, CIERRE 5a).
  const sello = `${p.metodo} ${p.ruta} llave=${p.llave}`

  const headers: Record<string, string> = {}
  if (p.cuerpo !== undefined) headers['Content-Type'] = 'application/json'
  if (p.llave !== 'ninguna') headers.Authorization = `Bearer ${credencial}`

  const corte = new AbortController()
  const reloj = setTimeout(() => corte.abort(), p.limiteMs ?? LIMITE_WOMPI_MS)
  let res: Response
  let cuerpo: unknown = null
  try {
    res = await fetch(url, {
      method: p.metodo,
      headers,
      body: p.cuerpo === undefined ? undefined : JSON.stringify(p.cuerpo),
      cache: 'no-store',
      signal: corte.signal,
    })
    try {
      cuerpo = await res.json()
    } catch (err) {
      // Un cuerpo que no es JSON se trata como vacio. Un 2xx que se corto a
      // mitad del cuerpo NO: se pidio algo y no se sabe que contesto. Un 4xx/5xx
      // ya dijo lo que importa con el status.
      if (res.ok && (corte.signal.aborted || !(err instanceof SyntaxError))) throw err
    }
  } catch (err) {
    // Red caida o sin respuesta a tiempo: status 0 para que el llamador lo trate
    // como transitorio (y un cobro, como desconocido).
    console.error(
      `[${p.etiqueta}] ${sello} -> ${corte.signal.aborted ? 'sin respuesta a tiempo' : 'fallo de red'}:`,
      err instanceof Error ? err.message : 'desconocido'
    )
    return { ok: false, status: 0, mensaje: 'Sin conexion con la pasarela' }
  } finally {
    clearTimeout(reloj)
  }

  if (!res.ok) {
    // El cuerpo de error de Wompi puede traer datos del usuario: se loguea el
    // STATUS y el TIPO de error, jamas el payload completo.
    const tipo = (cuerpo as { error?: { type?: string } } | null)?.error?.type ?? 'sin tipo'
    console.error(`[${p.etiqueta}] ${sello} -> ${res.status} (${tipo})`)
    return {
      ok: false,
      status: res.status,
      mensaje: tipo,
      ...(res.status === 422 && hablaDeLaReferencia(cuerpo) ? { referenciaRepetida: true as const } : {}),
    }
  }

  console.info(`[${p.etiqueta}] ${sello} -> ${res.status}`)
  return { ok: true, datos: (cuerpo as { data?: T })?.data as T }
}

// ── Acceptance tokens ────────────────────────────────────────────────────
// SIEMPRE FRESCOS. El spike probo dos cosas: son de UN SOLO USO (reusar el par
// -> 422 "El token de aceptacion ya fue usado") y el END_USER_POLICY expira en
// EXACTAMENTE 1 hora. Cachearlos romperia el siguiente enrolamiento; por eso
// no hay memoizacion aqui y no debe agregarse.

export interface ParAceptacion {
  politicaToken: string
  datosToken: string
  politica: ClaimsAceptacion
  datos: ClaimsAceptacion
}

interface MerchantResponse {
  presigned_acceptance?: { acceptance_token?: string; permalink?: string }
  presigned_personal_data_auth?: { acceptance_token?: string; permalink?: string }
}

export async function obtenerParAceptacion(etiqueta: string): Promise<ResultadoWompi<ParAceptacion>> {
  const pub = valorDe('publica')
  if (!pub) return { ok: false, status: 500, mensaje: 'Falta la llave publica' }

  // La llave publica va en el PATH; NO se manda cabecera Authorization.
  const res = await pedir<MerchantResponse>({
    metodo: 'GET',
    ruta: '/merchants/{public_key}',
    path: `/merchants/${pub}`,
    llave: 'ninguna',
    etiqueta,
  })
  if (!res.ok) return res

  const politicaToken = res.datos?.presigned_acceptance?.acceptance_token ?? ''
  const datosToken = res.datos?.presigned_personal_data_auth?.acceptance_token ?? ''
  if (!politicaToken || !datosToken) {
    return { ok: false, status: 502, mensaje: 'Wompi no devolvio el par de aceptacion' }
  }

  // El permalink se prefiere del CUERPO de la respuesta y se cae a los claims
  // del JWT. El spike verifico que los permalinks reales NO son los que muestra
  // la doc, asi que jamas se cablean aqui: siempre salen de la respuesta viva.
  const politica = leerClaimsAceptacion(politicaToken)
  const datos = leerClaimsAceptacion(datosToken)
  return {
    ok: true,
    datos: {
      politicaToken,
      datosToken,
      politica: {
        ...politica,
        permalink: res.datos?.presigned_acceptance?.permalink ?? politica.permalink,
      },
      datos: {
        ...datos,
        permalink: res.datos?.presigned_personal_data_auth?.permalink ?? datos.permalink,
      },
    },
  }
}

// ── Token de Nequi ───────────────────────────────────────────────────────
// LLAVE PUBLICA: tokenizar es la operacion pensada para ser segura desde el
// cliente. Con la PRIVADA responde 401 (bug de la primera version de F4.c-4).
// Devuelve HTTP 200 (no 201) con status "PENDING": el usuario todavia tiene que
// aprobar en su app. La respuesta trae phone Y phone_number duplicados y NO
// trae "name" (difiere de la doc; spike F4.c-2/Q4).

export interface TokenNequi {
  id: string
  status: string
}

export async function crearTokenNequi(
  telefono: string,
  etiqueta: string
): Promise<ResultadoWompi<TokenNequi>> {
  return pedir<TokenNequi>({
    metodo: 'POST',
    ruta: '/tokens/nequi',
    path: '/tokens/nequi',
    llave: 'publica',
    cuerpo: { phone_number: telefono },
    etiqueta,
  })
}

/** Consulta un token que ya creamos (CIERRE 9): sirve cuando el webhook de la
 *  aprobacion no llego. El token va en el path, asi que se valida antes. */
export async function consultarTokenNequi(
  tokenId: string,
  etiqueta: string
): Promise<ResultadoWompi<TokenNequi>> {
  if (!/^[A-Za-z0-9_-]{8,200}$/.test(tokenId)) {
    return { ok: false, status: 400, mensaje: 'Token invalido' }
  }
  return pedir<TokenNequi>({
    metodo: 'GET',
    ruta: '/tokens/nequi/{token}',
    path: `/tokens/nequi/${tokenId}`,
    llave: 'publica',
    etiqueta,
  })
}

// ── Fuente de pago ───────────────────────────────────────────────────────
// LLAVE PRIVADA, sin alternativa: probado en el spike (F4.c-2/Q1). Es lo que
// obliga a que el enrolamiento sea 100% server-side.
//
// El par de aceptacion que se consume aqui tiene que ser DISTINTO del que se
// capturo al enrolar: aquel ya cumplio su papel (evidencia de lo que el usuario
// acepto) y, si se reusara, Wompi responderia 422 "ya fue usado".

export interface FuenteWompi {
  id: number
  status: string
  public_data?: { phone_number?: string; phone?: string; type?: string }
}

export async function crearFuenteNequi(
  p: { tokenId: string; email: string; par: ParAceptacion },
  etiqueta: string
): Promise<ResultadoWompi<FuenteWompi>> {
  return pedir<FuenteWompi>({
    metodo: 'POST',
    ruta: '/payment_sources',
    path: '/payment_sources',
    llave: 'privada',
    cuerpo: {
      type: 'NEQUI',
      token: p.tokenId,
      customer_email: p.email,
      acceptance_token: p.par.politicaToken,
      accept_personal_auth: p.par.datosToken,
    },
    etiqueta,
  })
}

/** Estado actual de una fuente ya creada (CIERRE 9). */
export async function consultarFuente(id: number, etiqueta: string): Promise<ResultadoWompi<FuenteWompi>> {
  if (!Number.isSafeInteger(id) || id <= 0) return { ok: false, status: 400, mensaje: 'Id de fuente invalido' }
  return pedir<FuenteWompi>({
    metodo: 'GET',
    ruta: '/payment_sources/{id}',
    path: `/payment_sources/${id}`,
    llave: 'privada',
    etiqueta,
  })
}

// ── Cobro contra una fuente guardada (F4.c-5) ────────────────────────────
// LLAVE PRIVADA. Es la UNICA funcion de todo el repo que mueve dinero sin un
// humano delante, y por eso su contrato es deliberadamente angosto:
//
//   NO decide a quien cobrar (eso es debeCobrarse, puro y testeado).
//   NO interpreta el resultado como autorizacion. Devuelve 201 con status
//   "PENDING" (verificado en el spike: pasa a APPROVED ~3s despues), asi que un
//   "ok" AQUI no significa cobrado y JAMAS puede otorgar un plan. Quien otorga
//   es el webhook, que es el unico que ve el estado final.
//
// Lo que Wompi exige, medido en el spike (F4.c-2/Q2), no leido en la doc:
//   - signature: OBLIGATORIA (sin ella -> 422 "Firma de integridad requerida no
//     enviada"). La calcula firmaIntegridad TAL CUAL, sin variante nueva.
//   - acceptance_token: NO hace falta (201 sin el). Por eso el cron hace UNA
//     sola llamada por cobro y no necesita releer /merchants.
//   - reference repetida -> 422. Es una FUNCION, no un fallo: ver
//     construirReferenciaAutomatica.
// recurrent:true declara el cobro como recurrente (COF). Es de TARJETAS: con
// Nequi la clave no viaja (CIERRE 9). El sandbox lo acepta pero no lo refleja
// (procesador CARD_SANDBOX, no RBM): eso solo se verifica en produccion.

export interface TransaccionWompi {
  id: string
  status: string
  reference?: string
}

export async function cobrarConFuente(
  p: {
    amountInCents: number
    reference: string
    customerEmail: string
    paymentSourceId: number
    signature: string
    /** Solo true si la fuente es una tarjeta. */
    recurrente?: boolean
  },
  etiqueta: string
): Promise<ResultadoWompi<TransaccionWompi>> {
  return pedir<TransaccionWompi>({
    metodo: 'POST',
    ruta: '/transactions',
    path: '/transactions',
    llave: 'privada',
    cuerpo: {
      amount_in_cents: p.amountInCents,
      currency: 'COP',
      customer_email: p.customerEmail,
      reference: p.reference,
      payment_source_id: p.paymentSourceId,
      ...(p.recurrente === true ? { recurrent: true } : {}),
      signature: p.signature,
    },
    limiteMs: LIMITE_COBRO_MS,
    etiqueta,
  })
}

// ── Consulta de una transaccion (CIERRE 5a) ──────────────────────────────
// LLAVE PRIVADA. Wompi ya no sirve GET /transactions/{id} sin llave ni con la
// publica: responde 404 NOT_FOUND_ERROR aun para transacciones que existen
// (verificado en el smoke de 5a contra sandbox con 12147249-1792514092-65778,
// APPROVED en el dashboard). La usa el retorno del checkout para no depender de
// que el webhook llegue a tiempo, y solo desde route handlers (server).
// El id se valida ANTES de armar la URL (va en el path): solo
// '<digitos>-<digitos>-<digitos>'. La ruta del log no lleva el id. Sin llave
// privada no se llama a Wompi y solo se loguea cual falta (S-1).

export async function obtenerTransaccion(
  id: string,
  etiqueta: string
): Promise<ResultadoWompi<WompiTransaction>> {
  if (!esIdTransaccionValido(id)) {
    return { ok: false, status: 400, mensaje: 'Id de transaccion invalido' }
  }
  if (!credencialesListas(etiqueta, ['privada'])) {
    return { ok: false, status: 500, mensaje: 'Falta la llave privada' }
  }
  return pedir<WompiTransaction>({
    metodo: 'GET',
    ruta: '/transactions/{id}',
    path: `/transactions/${id}`,
    llave: 'privada',
    etiqueta,
  })
}

// ── Busqueda por referencia (CIERRE 9) ───────────────────────────────────
// SIN CONFIRMAR en la documentacion de Wompi (scripts/probar-wompi.mjs lo mide
// en sandbox). Por eso vive en UNA sola funcion y desconfia de todo:
//   - 'encontradas': solo las que traen EXACTAMENTE la referencia pedida;
//   - 'ninguna': respondio 200 con una lista VACIA;
//   - 'no_sirve': cualquier otra cosa. Incluye una lista llena de OTRAS
//     referencias: quiere decir que Wompi ignoro el filtro y su silencio sobre
//     la nuestra no prueba nada. Quien llama no hace nada con esto.

export type BusquedaPorReferencia =
  | { tipo: 'encontradas'; transacciones: WompiTransaction[] }
  | { tipo: 'ninguna' }
  | { tipo: 'no_sirve'; status: number }

export async function buscarTransaccionesPorReferencia(
  referencia: string,
  etiqueta: string
): Promise<BusquedaPorReferencia> {
  if (!referencia || !credencialesListas(etiqueta, ['privada'])) return { tipo: 'no_sirve', status: 0 }
  const res = await pedir<unknown>({
    metodo: 'GET',
    ruta: '/transactions?reference=',
    path: `/transactions?reference=${encodeURIComponent(referencia)}`,
    llave: 'privada',
    etiqueta,
  })
  if (!res.ok) return { tipo: 'no_sirve', status: res.status }
  if (!Array.isArray(res.datos)) return { tipo: 'no_sirve', status: 200 }
  if (res.datos.length === 0) return { tipo: 'ninguna' }
  const propias = (res.datos as (WompiTransaction | null)[]).filter(
    (t): t is WompiTransaction => t?.reference === referencia && esIdTransaccionValido(t.id)
  )
  return propias.length > 0 ? { tipo: 'encontradas', transacciones: propias } : { tipo: 'no_sirve', status: 200 }
}
