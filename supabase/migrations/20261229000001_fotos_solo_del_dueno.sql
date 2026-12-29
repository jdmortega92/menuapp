-- Ya se ejecuto en produccion el 2026-12-29.
BEGIN;

DROP POLICY IF EXISTS imagenes_subir_autenticado ON storage.objects;
DROP POLICY IF EXISTS imagenes_actualizar_autenticado ON storage.objects;
DROP POLICY IF EXISTS imagenes_borrar_autenticado ON storage.objects;
DROP POLICY IF EXISTS imagenes_subir_propias ON storage.objects;
DROP POLICY IF EXISTS imagenes_actualizar_propias ON storage.objects;
DROP POLICY IF EXISTS imagenes_borrar_propias ON storage.objects;

CREATE POLICY imagenes_subir_propias ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'imagenes'
  AND (storage.foldername(name))[1] IN (
    SELECT r.id::text FROM public.restaurantes r WHERE r.usuario_id = (SELECT auth.uid())
  )
);

CREATE POLICY imagenes_actualizar_propias ON storage.objects
FOR UPDATE TO authenticated
USING (
  bucket_id = 'imagenes'
  AND (storage.foldername(name))[1] IN (
    SELECT r.id::text FROM public.restaurantes r WHERE r.usuario_id = (SELECT auth.uid())
  )
)
WITH CHECK (
  bucket_id = 'imagenes'
  AND (storage.foldername(name))[1] IN (
    SELECT r.id::text FROM public.restaurantes r WHERE r.usuario_id = (SELECT auth.uid())
  )
);

CREATE POLICY imagenes_borrar_propias ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id = 'imagenes'
  AND (storage.foldername(name))[1] IN (
    SELECT r.id::text FROM public.restaurantes r WHERE r.usuario_id = (SELECT auth.uid())
  )
);

COMMIT;
