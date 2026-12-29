-- SECCION 0a / 2 - CHECK, solo lectura. Correr ANTES y DESPUES.
-- Antes:   versiones=1, tiene_guarda=false
-- Despues: versiones=1, tiene_guarda=true
-- Siempre: anon=false, authenticated=false, service_role=true, security_definer=false
SELECT p.oid::regprocedure AS firma,
       count(*) OVER () AS versiones,
       position('plan_programado IS NULL OR p_numero NOT LIKE' IN p.prosrc) > 0 AS tiene_guarda,
       has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
       has_function_privilege('service_role', p.oid, 'EXECUTE')  AS service_role,
       p.prosecdef AS security_definer,
       p.proconfig AS config
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'aplicar_pago_aprobado';

-- SECCION 0b - Cuerpo actual. Debe ser igual al de 20261020000002. Si no, PARAR.
SELECT p.prosrc
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'aplicar_pago_aprobado';

-- SECCION 0c - Planes ya vencidos con la renovacion armada. Esperado: 0.
SELECT count(*) AS gratis_con_cobro_armado
FROM public.restaurantes
WHERE plan = 'gratis' AND cobro_automatico IS TRUE;

-- SECCION 0d - CHECKs de la bitacora. Ninguno debe limitar "motivo".
SELECT conname, pg_get_constraintdef(oid) AS definicion
FROM pg_constraint
WHERE conrelid = 'public.consentimientos_pago'::regclass AND contype = 'c';


-- SECCION 1 - FIX (todo o nada, re-ejecutable)
BEGIN;

CREATE OR REPLACE FUNCTION public.aplicar_pago_aprobado(
  p_restaurante_id    uuid,
  p_numero            text,
  p_monto             integer,
  p_metodo_pago       text,
  p_periodo_mes       integer,
  p_periodo_ano       integer,
  p_fecha_pago        timestamptz,
  p_plan              text,
  p_periodo           text,
  p_plan_expira       timestamptz,
  p_prev_plan         text,
  p_prev_periodo      text,
  p_prev_plan_expira  timestamptz
) RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_factura uuid;
  v_filas   int;
BEGIN
  INSERT INTO public.facturas
    (restaurante_id, numero, monto, metodo_pago, periodo_mes, periodo_ano, fecha_pago, estado)
  VALUES
    (p_restaurante_id, p_numero, p_monto, p_metodo_pago, p_periodo_mes, p_periodo_ano, p_fecha_pago, 'aprobada')
  ON CONFLICT (numero) DO NOTHING
  RETURNING id INTO v_factura;

  IF v_factura IS NULL THEN
    RETURN 'duplicado';
  END IF;

  -- Un pago manual cancela la bajada agendada. Un cobro automatico no (C-5).
  UPDATE public.restaurantes
     SET plan                    = p_plan,
         periodo_plan            = p_periodo,
         fue_pago                = true,
         plan_expira             = p_plan_expira,
         plan_programado         = NULL,
         fecha_cambio_programado = NULL
   WHERE id = p_restaurante_id
     AND plan         IS NOT DISTINCT FROM p_prev_plan
     AND periodo_plan IS NOT DISTINCT FROM p_prev_periodo
     AND plan_expira  IS NOT DISTINCT FROM p_prev_plan_expira
     AND (plan_programado IS NULL OR p_numero NOT LIKE 'sub\_%\_auto%');
  GET DIAGNOSTICS v_filas = ROW_COUNT;

  IF v_filas = 0 THEN
    RAISE EXCEPTION 'aplicar_pago_aprobado: la fila % cambio entre la lectura y la escritura', p_restaurante_id
      USING ERRCODE = 'MA409';
  END IF;

  RETURN 'aplicado';
END
$fn$;

REVOKE ALL ON FUNCTION public.aplicar_pago_aprobado(
  uuid, text, integer, text, integer, integer, timestamptz, text, text, timestamptz, text, text, timestamptz
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.aplicar_pago_aprobado(
  uuid, text, integer, text, integer, integer, timestamptz, text, text, timestamptz, text, text, timestamptz
) TO service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';


-- SECCION 2 - Repetir 0a.


-- SECCION 3 - PROBE. Termina SIEMPRE en error: ese error es el resultado y revierte todo.
DO $probe$
DECLARE
  v_id   uuid := 'c8a8c0d2-5887-4dd2-a37a-266fe4b856bf';
  v_suf  text := substr(md5(random()::text), 1, 8);
  v_auto text;
  v_man  text;
  r      record;
  r_a text; r_b text; r_c text; r_d text;
BEGIN
  v_auto := 'sub_' || v_id || '_pro_mensual_auto' || v_suf;
  v_man  := 'sub_' || v_id || '_pro_mensual_' || v_suf;

  -- a. automatico con cancelacion agendada
  UPDATE public.restaurantes SET plan_programado = 'gratis' WHERE id = v_id;
  SELECT plan, periodo_plan, plan_expira INTO r FROM public.restaurantes WHERE id = v_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'PROBE: no existe el restaurante %', v_id; END IF;
  BEGIN
    r_a := public.aplicar_pago_aprobado(v_id, v_auto, 29000, 'PROBE', 1, 2027, now(),
      'pro', 'mensual', now() + interval '30 days', r.plan, r.periodo_plan, r.plan_expira);
  EXCEPTION WHEN OTHERS THEN r_a := SQLSTATE; END;

  -- b. automatico sin cancelacion
  UPDATE public.restaurantes SET plan_programado = NULL WHERE id = v_id;
  BEGIN
    r_b := public.aplicar_pago_aprobado(v_id, v_auto, 29000, 'PROBE', 1, 2027, now(),
      'pro', 'mensual', now() + interval '30 days', r.plan, r.periodo_plan, r.plan_expira);
  EXCEPTION WHEN OTHERS THEN r_b := SQLSTATE; END;

  -- c. manual con cancelacion agendada: aplica y la limpia
  UPDATE public.restaurantes SET plan_programado = 'gratis' WHERE id = v_id;
  SELECT plan, periodo_plan, plan_expira INTO r FROM public.restaurantes WHERE id = v_id;
  BEGIN
    r_c := public.aplicar_pago_aprobado(v_id, v_man, 29000, 'PROBE', 1, 2027, now(),
      'pro', 'mensual', now() + interval '60 days', r.plan, r.periodo_plan, r.plan_expira);
  EXCEPTION WHEN OTHERS THEN r_c := SQLSTATE; END;
  SELECT coalesce(plan_programado, 'NULL') INTO r_d FROM public.restaurantes WHERE id = v_id;

  RAISE EXCEPTION '%', format(
    E'PROBE (todo revertido)\n'
    'a. automatico + cancelacion: esperado MA409,    fue %s\n'
    'b. automatico normal:        esperado aplicado, fue %s\n'
    'c. manual + cancelacion:     esperado aplicado, fue %s\n'
    'd. plan_programado tras c:   esperado NULL,     fue %s', r_a, r_b, r_c, r_d);
END
$probe$;


-- SECCION 4 - ROLLBACK (solo emergencia)
-- Correr la SECCION 1 completa de 20261020000002_aplicar_pago_aprobado.sql.
-- Misma firma: reemplaza el cuerpo y repite los grants. NO hacer DROP:
-- sin la funcion, todo pago aprobado responde 500.
