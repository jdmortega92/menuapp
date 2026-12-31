-- =====================================================================
-- CIERRE 9 - pagos listos para el primer cobro
-- Convenciones de 20261020000000 en adelante.
--
-- COMO CORRERLO: en el Supabase SQL Editor, UNA SECCION A LA VEZ.
-- Orden: 0 -> 1 -> 2 (cada SELECT por separado). La 3 es solo emergencia.
--
-- ORDEN DE DESPLIEGUE: ANTES del deploy. Solo AGREGA (dos tablas y una funcion);
-- no toca ninguna tabla, columna, politica ni funcion que use el codigo que hoy
-- esta en produccion. El codigo nuevo SI la necesita: sin intentos_pago el
-- checkout responde 500.
--
-- Se puede correr dos veces sin efecto.
-- =====================================================================


-- =====================================================================
-- SECCION 0 - PRE-CHECK, solo lectura.
-- Esperado: restaurantes_id=uuid, fuentes_id=uuid, periodo_es=date,
--           ya_existen=0 (2 si es la segunda vez).
-- =====================================================================
SELECT
  (SELECT data_type FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'restaurantes' AND column_name = 'id') AS restaurantes_id,
  (SELECT data_type FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'fuentes_pago' AND column_name = 'id') AS fuentes_id,
  (SELECT data_type FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'fuentes_pago' AND column_name = 'ultimo_cobro_periodo') AS periodo_es,
  (SELECT count(*) FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name IN ('intentos_pago', 'avisos_plan')) AS ya_existen;


-- =====================================================================
-- SECCION 1 - CAMBIO (todo o nada, re-ejecutable)
-- =====================================================================
BEGIN;

-- 1a. Un pago manual que salio hacia Wompi. Lo escribe /api/wompi/checkout y lo
--     cierran el webhook, /api/wompi/confirmar-pago y el cron, siempre con
--     service role. ON DELETE CASCADE: al borrar la cuenta se va con ella.
CREATE TABLE IF NOT EXISTS public.intentos_pago (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referencia      text NOT NULL,
  restaurante_id  uuid NOT NULL REFERENCES public.restaurantes (id) ON DELETE CASCADE,
  plan            text NOT NULL,
  periodo         text NOT NULL,
  monto_centavos  bigint NOT NULL,
  estado          text NOT NULL DEFAULT 'ABIERTO',
  tx_id           text,
  creado_en       timestamptz NOT NULL DEFAULT now(),
  cerrado_en      timestamptz,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT intentos_pago_referencia_unica UNIQUE (referencia),
  CONSTRAINT intentos_pago_plan_check       CHECK (plan IN ('basico', 'pro')),
  CONSTRAINT intentos_pago_periodo_check    CHECK (periodo IN ('mensual', 'anual')),
  CONSTRAINT intentos_pago_monto_check      CHECK (monto_centavos > 0),
  CONSTRAINT intentos_pago_estado_check
    CHECK (estado IN ('ABIERTO', 'APROBADO', 'RECHAZADO', 'SIN_APLICAR', 'VENCIDO')),
  -- Cerrado si y solo si tiene fecha de cierre: de ella depende el borrado a 90 dias.
  CONSTRAINT intentos_pago_cierre_coherente CHECK ((estado = 'ABIERTO') = (cerrado_en IS NULL))
);

CREATE INDEX IF NOT EXISTS ix_intentos_pago_abiertos
  ON public.intentos_pago (creado_en) WHERE estado = 'ABIERTO';
CREATE INDEX IF NOT EXISTS ix_intentos_pago_restaurante
  ON public.intentos_pago (restaurante_id, creado_en);

ALTER TABLE public.intentos_pago ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.intentos_pago FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.intentos_pago TO service_role;

-- 1b. Correos ya enviados antes de vencer. La clave unica es lo que impide
--     mandar dos veces el mismo aviso del mismo periodo.
CREATE TABLE IF NOT EXISTS public.avisos_plan (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurante_id  uuid NOT NULL REFERENCES public.restaurantes (id) ON DELETE CASCADE,
  periodo_fin     date NOT NULL,
  tipo            text NOT NULL,
  creado_en       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT avisos_plan_tipo_check CHECK (tipo IN ('vence', 'renueva')),
  CONSTRAINT avisos_plan_unico      UNIQUE (restaurante_id, periodo_fin, tipo)
);

ALTER TABLE public.avisos_plan ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.avisos_plan FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.avisos_plan TO service_role;

-- 1c. Cierra a mano un cobro automatico en REVISION. La corre el admin en el SQL
--     Editor con la linea que trae el correo de alerta.
--     NO_COBRADO:   en Wompi no hubo cobro.
--     REEMBOLSADO:  hubo cobro y se devolvio.
--     Los dos dejan FALLIDO, que desbloquea el pago manual. NO se toca
--     ultimo_cobro_periodo: el periodo sigue reclamado y el cron no lo cobra
--     otra vez. No cambia el plan ni las facturas. El texto de
--     ultimo_cobro_error lo lee lib/pagos/cobroFallido (MARCA_REEMBOLSADO).
CREATE OR REPLACE FUNCTION public.resolver_cobro_revision(p_fuente uuid, p_resultado text)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_estado  text;
  v_periodo text;
BEGIN
  IF p_resultado IS NULL OR p_resultado NOT IN ('NO_COBRADO', 'REEMBOLSADO') THEN
    RAISE EXCEPTION 'p_resultado debe ser NO_COBRADO o REEMBOLSADO';
  END IF;

  SELECT ultimo_cobro_estado, ultimo_cobro_periodo::text
    INTO v_estado, v_periodo
    FROM public.fuentes_pago
   WHERE id = p_fuente
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No existe la fuente de pago %', p_fuente;
  END IF;
  IF v_estado IS DISTINCT FROM 'REVISION' THEN
    RAISE EXCEPTION 'La fuente % no esta en REVISION (esta en %). No se cambio nada.',
      p_fuente, COALESCE(v_estado, 'NULL');
  END IF;

  UPDATE public.fuentes_pago
     SET ultimo_cobro_estado = 'FALLIDO',
         ultimo_cobro_error  = 'resuelto: ' || p_resultado,
         updated_at          = now()
   WHERE id = p_fuente;

  RETURN format('Resuelto como %s. Periodo %s: ya puede pagar a mano y no se le cobra de nuevo.',
                p_resultado, v_periodo);
END
$fn$;

REVOKE ALL ON FUNCTION public.resolver_cobro_revision(uuid, text) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;


-- =====================================================================
-- SECCION 2 - POST-CHECK (solo lectura, un SELECT a la vez)
-- =====================================================================
-- 2a. Esperado: 2 filas, rls=true y politicas=0 en las dos.
SELECT c.relname AS tabla,
       c.relrowsecurity AS rls,
       (SELECT count(*) FROM pg_policies p
         WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS politicas
FROM pg_class c
WHERE c.oid IN ('public.intentos_pago'::regclass, 'public.avisos_plan'::regclass)
ORDER BY c.relname;

-- 2b. Esperado: 6 filas. anon y authenticated: todo false. service_role: todo true.
SELECT t.tabla, r.rol,
       has_table_privilege(r.rol, t.tabla, 'SELECT') AS sel,
       has_table_privilege(r.rol, t.tabla, 'INSERT') AS ins,
       has_table_privilege(r.rol, t.tabla, 'UPDATE') AS upd,
       has_table_privilege(r.rol, t.tabla, 'DELETE') AS del
FROM (VALUES ('public.intentos_pago'), ('public.avisos_plan')) AS t(tabla)
CROSS JOIN (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rol)
ORDER BY t.tabla, r.rol;

-- 2c. Esperado: 2 filas, las dos con ON DELETE CASCADE (la eliminacion de cuenta
--     borra el restaurante y estas filas se van con el).
SELECT conrelid::regclass AS tabla, pg_get_constraintdef(oid) AS llave
FROM pg_constraint
WHERE contype = 'f'
  AND conrelid IN ('public.intentos_pago'::regclass, 'public.avisos_plan'::regclass)
ORDER BY 1;

-- 2d. Esperado: 1 fila. anon=false, authenticated=false, security_definer=false,
--     config={"search_path=public, pg_temp"}.
SELECT p.oid::regprocedure AS firma,
       has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
       p.prosecdef AS security_definer,
       p.proconfig AS config
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'resolver_cobro_revision';

-- 2e. Esperado: ERROR "No existe la fuente de pago 00000000-...". No cambia nada.
SELECT public.resolver_cobro_revision('00000000-0000-0000-0000-000000000000', 'NO_COBRADO');


-- =====================================================================
-- SECCION 3 - ROLLBACK (SOLO EMERGENCIA, todo comentado)
-- OJO: primero revertir el codigo. Sin intentos_pago el checkout nuevo responde
-- 500 y el cron nuevo no cobra a nadie.
-- Se pierde el registro de los pagos manuales sin cerrar: mirar antes
--   SELECT * FROM public.intentos_pago WHERE estado = 'ABIERTO';
-- =====================================================================
-- BEGIN;
-- DROP FUNCTION IF EXISTS public.resolver_cobro_revision(uuid, text);
-- DROP TABLE IF EXISTS public.avisos_plan;
-- DROP TABLE IF EXISTS public.intentos_pago;
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;
