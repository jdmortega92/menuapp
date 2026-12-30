-- =====================================================================
-- CIERRE 8 (1 de 2) - Archivo de cuentas eliminadas + borrado atomico
-- Fecha: 2026-12-30  |  Convenciones de 20261020000000..20261229000001.
--
-- COMO CORRERLO: en el Supabase SQL Editor, UNA SECCION A LA VEZ.
-- Orden: 0a -> 0b -> 0c -> 1 -> 2a -> 2b -> 3.  La 4 es solo emergencia.
--
-- ORDEN DE DESPLIEGUE: esta migracion va ANTES del deploy. La ruta
-- /api/cuenta/eliminar y el cron usan la funcion y la tabla: sin ellas ningun
-- borrado avanza. La migracion 20261230000001 va DESPUES del deploy.
--
-- QUE HACE:
--  - archivo_cuentas: evidencia minima de pagos y consentimientos que sobrevive
--    al borrado. Solo service_role. 10 anos si hubo pagos, consentimientos o
--    metodo guardado; 30 dias si no (solo para terminar un borrado a medias).
--  - eliminar_restaurante_con_archivo: archiva y borra en UNA transaccion. Se
--    niega si hay un cobro INICIADO o en REVISION. Si algo falla, no cambia nada.
--  - restaurantes.terminos_version: que texto legal acepto cada cuenta. Aqui
--    nace en NULL; el default lo pone la segunda migracion.
-- =====================================================================


-- =====================================================================
-- SECCION 0a - PRE-CHECK: nada de esto existe todavia (esperado: null, null, 0)
-- =====================================================================
SELECT to_regclass('public.archivo_cuentas') AS tabla,
       to_regproc('public.eliminar_restaurante_con_archivo') AS funcion,
       (SELECT count(*) FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'restaurantes'
           AND column_name = 'terminos_version') AS columna;


-- =====================================================================
-- SECCION 0b - PRE-CHECK: el trigger de consentimientos (esperado: solo
-- BEFORE UPDATE) y las filas de datos_facturacion (esperado: 0; si hay filas,
-- PARAR: tambien habria que archivarlas).
-- =====================================================================
SELECT tgname,
       pg_get_triggerdef(oid) AS definicion,
       (SELECT count(*) FROM public.datos_facturacion) AS datos_facturacion
FROM pg_trigger
WHERE tgrelid = 'public.consentimientos_pago'::regclass AND NOT tgisinternal;


-- =====================================================================
-- SECCION 0c - PRE-CHECK: cobros abiertos. Cada fila es un restaurante que hoy
-- no podria eliminar su cuenta (informativo).
-- =====================================================================
SELECT restaurante_id, ultimo_cobro_estado, ultimo_cobro_en
FROM public.fuentes_pago
WHERE ultimo_cobro_estado IN ('INICIADO', 'REVISION');


-- =====================================================================
-- SECCION 1 - FIX (todo o nada)
-- =====================================================================
BEGIN;

-- ---- 1.1 version de los terminos ------------------------------------------
-- Desde AUD-2 una columna nueva de restaurantes nace SIN permiso de escritura
-- para el navegador; el REVOKE lo deja explicito.
ALTER TABLE public.restaurantes ADD COLUMN terminos_version text;
REVOKE INSERT (terminos_version), UPDATE (terminos_version)
  ON public.restaurantes FROM anon, authenticated;

-- ---- 1.2 archivo ----------------------------------------------------------
CREATE TABLE public.archivo_cuentas (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- SIN foreign keys a proposito: tiene que sobrevivir al restaurante y al usuario.
  restaurante_id  uuid NOT NULL,
  usuario_id      uuid NOT NULL,
  tipo            text NOT NULL CHECK (tipo IN
                    ('cuenta', 'factura', 'consentimiento', 'fuente', 'revocacion')),
  origen_id       text NOT NULL,
  datos           jsonb NOT NULL,
  archivado_en    timestamptz NOT NULL DEFAULT now(),
  conservar_hasta date NOT NULL,
  -- Solo la usa tipo = 'cuenta': NULL = faltan fotos o el usuario de Auth.
  terminado_en    timestamptz,
  UNIQUE (tipo, origen_id)
);
CREATE INDEX archivo_cuentas_usuario_idx   ON public.archivo_cuentas (usuario_id);
CREATE INDEX archivo_cuentas_conservar_idx ON public.archivo_cuentas (conservar_hasta);

-- RLS activo y CERO politicas: nadie mas que service_role.
ALTER TABLE public.archivo_cuentas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.archivo_cuentas FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.archivo_cuentas TO service_role;

-- ---- 1.3 borrado atomico --------------------------------------------------
-- Devuelve: 'eliminado' | 'sin_restaurante' | 'cobro_iniciado' | 'cobro_revision'.
CREATE FUNCTION public.eliminar_restaurante_con_archivo(p_usuario_id uuid, p_email text)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  r       public.restaurantes%ROWTYPE;
  v_hasta date;
BEGIN
  IF p_usuario_id IS NULL OR coalesce(p_email, '') = '' THEN
    RAISE EXCEPTION 'faltan datos del usuario';
  END IF;

  SELECT * INTO r FROM restaurantes WHERE usuario_id = p_usuario_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'sin_restaurante'; END IF;

  -- El reclamo del cron es un UPDATE sobre esta misma fila: o lo vemos INICIADO
  -- y nos negamos, o el cron espera, no encuentra la fila y no cobra.
  PERFORM 1 FROM fuentes_pago WHERE restaurante_id = r.id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM fuentes_pago
             WHERE restaurante_id = r.id AND ultimo_cobro_estado = 'REVISION') THEN
    RETURN 'cobro_revision';
  END IF;
  IF EXISTS (SELECT 1 FROM fuentes_pago
             WHERE restaurante_id = r.id AND ultimo_cobro_estado = 'INICIADO') THEN
    RETURN 'cobro_iniciado';
  END IF;

  -- 10 anos solo si hay evidencia que guardar.
  IF EXISTS (SELECT 1 FROM facturas WHERE restaurante_id = r.id)
     OR EXISTS (SELECT 1 FROM consentimientos_pago WHERE restaurante_id = r.id)
     OR EXISTS (SELECT 1 FROM fuentes_pago WHERE restaurante_id = r.id) THEN
    v_hasta := (current_date + interval '10 years')::date;
  ELSE
    v_hasta := current_date + 30;
  END IF;

  INSERT INTO archivo_cuentas (restaurante_id, usuario_id, tipo, origen_id, datos, conservar_hasta)
  VALUES (r.id, p_usuario_id, 'cuenta', r.id::text, jsonb_build_object(
    'email', p_email, 'nombre', r.nombre, 'plan', r.plan, 'periodo_plan', r.periodo_plan,
    'plan_expira', r.plan_expira, 'cobro_automatico', r.cobro_automatico,
    'terminos_version', r.terminos_version, 'created_at', r.created_at), v_hasta);

  INSERT INTO archivo_cuentas (restaurante_id, usuario_id, tipo, origen_id, datos, conservar_hasta)
  SELECT r.id, p_usuario_id, 'factura', f.id::text, to_jsonb(f) - 'restaurante_id', v_hasta
  FROM facturas f WHERE f.restaurante_id = r.id;

  INSERT INTO archivo_cuentas (restaurante_id, usuario_id, tipo, origen_id, datos, conservar_hasta)
  SELECT r.id, p_usuario_id, 'consentimiento', c.id::text, to_jsonb(c) - 'restaurante_id', v_hasta
  FROM consentimientos_pago c WHERE c.restaurante_id = r.id;

  -- Lo minimo: sin titular, bin ni token de Wompi.
  INSERT INTO archivo_cuentas (restaurante_id, usuario_id, tipo, origen_id, datos, conservar_hasta)
  SELECT r.id, p_usuario_id, 'fuente', f.id::text, jsonb_build_object(
    'wompi_payment_source_id', f.wompi_payment_source_id, 'tipo', f.tipo, 'estado', f.estado,
    'telefono_enmascarado', f.telefono_enmascarado, 'created_at', f.created_at,
    'revocada_en', f.revocada_en, 'motivo_revocacion', f.motivo_revocacion,
    'ultimo_cobro_estado', f.ultimo_cobro_estado,
    'ultimo_cobro_referencia', f.ultimo_cobro_referencia,
    'ultimo_cobro_tx_id', f.ultimo_cobro_tx_id), v_hasta
  FROM fuentes_pago f WHERE f.restaurante_id = r.id;

  -- Evidencia de que dejamos de cobrar. Va directo al archivo.
  INSERT INTO archivo_cuentas (restaurante_id, usuario_id, tipo, origen_id, datos, conservar_hasta)
  SELECT r.id, p_usuario_id, 'revocacion', f.id::text, jsonb_build_object(
    'evento', 'REVOCADO', 'motivo', 'cuenta_eliminada', 'fuente_pago_id', f.id,
    'created_at', now()), v_hasta
  FROM fuentes_pago f WHERE f.restaurante_id = r.id AND f.estado <> 'VOIDED';

  -- Consentimientos primero: asi borrar la fuente no puede disparar un UPDATE
  -- (SET NULL) contra su trigger. plato_ganador y referidos no tienen CASCADE.
  DELETE FROM consentimientos_pago WHERE restaurante_id = r.id;
  DELETE FROM plato_ganador        WHERE restaurante_id = r.id;
  DELETE FROM referidos            WHERE referidor_id = r.id OR referido_id = r.id;
  DELETE FROM restaurantes         WHERE id = r.id;
  RETURN 'eliminado';
END;
$$;

REVOKE ALL ON FUNCTION public.eliminar_restaurante_con_archivo(uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eliminar_restaurante_con_archivo(uuid, text) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;


-- =====================================================================
-- SECCION 2a - POST-CHECK: privilegios (solo lectura)
-- Esperado: anon y authenticated false en todo; service_role true en todo.
-- =====================================================================
SELECT rol,
       has_table_privilege(rol, 'public.archivo_cuentas', 'SELECT') AS lee,
       has_table_privilege(rol, 'public.archivo_cuentas', 'INSERT') AS inserta,
       has_table_privilege(rol, 'public.archivo_cuentas', 'UPDATE') AS actualiza,
       has_table_privilege(rol, 'public.archivo_cuentas', 'DELETE') AS borra,
       has_function_privilege(rol,
         'public.eliminar_restaurante_con_archivo(uuid,text)', 'EXECUTE') AS ejecuta,
       has_column_privilege(rol, 'public.restaurantes', 'terminos_version', 'INSERT') AS terminos_insert,
       has_column_privilege(rol, 'public.restaurantes', 'terminos_version', 'UPDATE') AS terminos_update
FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS rol;


-- =====================================================================
-- SECCION 2b - POST-CHECK: RLS y columna (solo lectura)
-- Esperado: rls true, politicas 0, YES, default null, con_version 0.
-- =====================================================================
SELECT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.archivo_cuentas'::regclass) AS rls,
       (SELECT count(*) FROM pg_policies
         WHERE schemaname = 'public' AND tablename = 'archivo_cuentas') AS politicas,
       c.is_nullable,
       c.column_default,
       (SELECT count(*) FROM public.restaurantes WHERE terminos_version IS NOT NULL) AS con_version
FROM information_schema.columns c
WHERE c.table_schema = 'public' AND c.table_name = 'restaurantes' AND c.column_name = 'terminos_version';


-- =====================================================================
-- SECCION 3 - PROBE con TODOS los restaurantes (rollback garantizado)
-- Corre la funcion real como service_role, uno por uno, y captura cada error.
-- Termina SIEMPRE en RAISE EXCEPTION: nada queda borrado ni archivado.
-- Mientras corre bloquea las filas de restaurantes (un instante).
--
-- Leer cada linea asi: con 'eliminado', fila borrada = si, y facturas,
-- consentimientos y fuentes reales = las del archivo. Con 'cobro_iniciado' o
-- 'cobro_revision', fila borrada = NO y archivo vacio. ERROR = investigar.
-- =====================================================================
DO $probe$
DECLARE
  v         record;
  v_res     text;
  v_borrada text;
  v_reales  text;
  v_archivo text;
  v_salida  text := '';
  v_n       int := 0;
BEGIN
  SET LOCAL ROLE service_role;

  FOR v IN SELECT id, slug, usuario_id FROM public.restaurantes ORDER BY slug LOOP
    v_n := v_n + 1;

    SELECT format('facturas=%s consentimientos=%s fuentes=%s',
      (SELECT count(*) FROM public.facturas             WHERE restaurante_id = v.id),
      (SELECT count(*) FROM public.consentimientos_pago WHERE restaurante_id = v.id),
      (SELECT count(*) FROM public.fuentes_pago         WHERE restaurante_id = v.id))
    INTO v_reales;

    BEGIN
      v_res := public.eliminar_restaurante_con_archivo(v.usuario_id, 'probe@example.com');
    EXCEPTION WHEN OTHERS THEN
      v_res := 'ERROR ' || SQLSTATE || ' ' || SQLERRM;
    END;

    SELECT CASE WHEN EXISTS (SELECT 1 FROM public.restaurantes WHERE id = v.id)
                THEN 'NO' ELSE 'si' END
    INTO v_borrada;

    SELECT coalesce(string_agg(t.tipo || '=' || t.n, ' ' ORDER BY t.tipo), '(vacio)')
    INTO v_archivo
    FROM (SELECT tipo, count(*) AS n FROM public.archivo_cuentas
          WHERE restaurante_id = v.id GROUP BY tipo) t;

    v_salida := v_salida || format(E'\n%s | %s | fila borrada: %s | reales: %s | archivo: %s',
      v.slug, v_res, v_borrada, v_reales, v_archivo);
  END LOOP;

  RAISE EXCEPTION '%', format('PROBE (rollback garantizado) restaurantes=%s', v_n) || v_salida;
END
$probe$;


-- =====================================================================
-- SECCION 4 - ROLLBACK (SOLO EMERGENCIA, todo comentado)
-- OJO: DROP TABLE destruye la evidencia archivada. Exportarla antes.
-- Con el codigo desplegado, sin la funcion nadie puede eliminar su cuenta (la
-- ruta responde error y no cambia nada). DROP COLUMN pierde que version acepto
-- cada cuenta.
-- =====================================================================
-- BEGIN;
-- DROP FUNCTION IF EXISTS public.eliminar_restaurante_con_archivo(uuid, text);
-- DROP TABLE IF EXISTS public.archivo_cuentas;
-- ALTER TABLE public.restaurantes DROP COLUMN IF EXISTS terminos_version;
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;
