-- PARCHE 1: permisos de tabla para el rol del profesor (authenticated).
-- Los proyectos nuevos de Supabase ya no dan acceso automático a las tablas creadas por SQL;
-- sin estos permisos, las reglas RLS ni siquiera llegan a evaluarse.
-- Es seguro y repetible. Las reglas RLS siguen limitando todo a is_teacher().
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.courses, public.sections, public.challenges,
  public.requests, public.snapshots, public.events, public.comments to authenticated;
grant select (code, section_id, active, created_at, last_seen) on public.students to authenticated;
grant select on public.teachers to authenticated;
grant usage, select on all sequences in schema public to authenticated;
