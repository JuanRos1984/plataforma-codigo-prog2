-- ============================================================================
-- Plataforma de código — esquema para Supabase (Postgres)
--
-- Cómo se usa: Supabase → SQL Editor → pegar TODO este archivo → Run.
-- Instalación nueva: schema.sql → patch_01_permisos.sql → patch_02_correo_y_desafios.sql.
-- No lo vuelvas a ejecutar sobre una base que ya tiene el parche 02 (reemplazaría
-- funciones con sus versiones antiguas).
--
-- Modelo de acceso:
--   * Profesor: usuario de Supabase Auth registrado en la tabla `teachers`.
--     Accede a las tablas con reglas RLS (solo `is_teacher()`).
--   * Estudiante: SIN cuenta de Supabase. Entra con código + clave mediante
--     `student_login`, que devuelve un token. Todo lo demás pasa por funciones
--     `security definer` que validan el token y solo tocan datos de ese código.
--   * Las tablas no tienen ninguna política para `anon`: con la clave pública
--     nadie puede leerlas ni escribirlas directamente.
--   * El servidor solo guarda códigos anónimos. Nombres y matrículas NO se
--     guardan (la matrícula de una solicitud se borra al aprobarla).
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------- tablas ----------
create table if not exists public.teachers (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table if not exists public.courses (
  id text primary key,
  name text not null,
  language text not null check (language in ('csharp', 'python'))
);

create table if not exists public.sections (
  id text primary key,
  course_id text not null references public.courses(id) on delete cascade,
  name text not null
);

create table if not exists public.challenges (
  id text primary key,
  section_id text not null references public.sections(id) on delete cascade,
  title text not null,
  statement text not null default '',
  starter jsonb,                                -- [{name,text}] archivos iniciales (opcional)
  mode text not null default 'sync',            -- sync | async
  visible boolean not null default false,
  opens_at timestamptz,
  closes_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.students (
  code text primary key,
  section_id text not null references public.sections(id) on delete cascade,
  key_hash text not null,                       -- bcrypt; la clave nunca se guarda
  active boolean not null default true,
  created_at timestamptz not null default now(),
  last_seen timestamptz
);

create table if not exists public.requests (    -- solicitudes de inscripción (la matrícula vive solo hasta aprobar)
  id uuid primary key default gen_random_uuid(),
  ident text not null check (char_length(ident) between 3 and 100),
  requested_at timestamptz not null default now()
);

create table if not exists public.sessions (    -- sesiones de estudiante (solo la huella del token)
  token_hash text primary key,
  code text not null references public.students(code) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);

create table if not exists public.snapshots (
  id bigserial primary key,
  code text not null references public.students(code) on delete cascade,
  challenge_id text not null references public.challenges(id) on delete cascade,
  t timestamptz not null default now(),
  files jsonb not null
);
create index if not exists snapshots_idx on public.snapshots (code, challenge_id, t);

create table if not exists public.events (
  id bigserial primary key,
  code text not null references public.students(code) on delete cascade,
  challenge_id text not null references public.challenges(id) on delete cascade,
  t timestamptz not null default now(),
  kind text not null,
  extra text not null default ''
);
create index if not exists events_idx on public.events (challenge_id, code, t);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  code text not null references public.students(code) on delete cascade,
  challenge_id text not null references public.challenges(id) on delete cascade,
  file text,
  line int,
  text text not null,
  t timestamptz not null default now()
);
create index if not exists comments_idx on public.comments (code, challenge_id, t);

create table if not exists public.login_attempts (   -- limitador de intentos fallidos
  id bigserial primary key,
  code text not null,
  t timestamptz not null default now()
);
create index if not exists login_attempts_idx on public.login_attempts (code, t);

-- ---------- RLS: solo el profesor toca las tablas ----------
create or replace function public.is_teacher() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.teachers where user_id = auth.uid());
$$;

do $$
declare t text;
begin
  foreach t in array array['teachers','courses','sections','challenges','students','requests','sessions','snapshots','events','comments','login_attempts']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists teacher_all on public.%I', t);
  end loop;
  -- el profesor ve y edita todo salvo secretos (sessions, login_attempts: sin política = nadie)
  foreach t in array array['courses','sections','challenges','students','requests','snapshots','events','comments']
  loop
    execute format('create policy teacher_all on public.%I for all to authenticated using (public.is_teacher()) with check (public.is_teacher())', t);
  end loop;
  -- teachers: cada profesor solo puede verse a sí mismo
  drop policy if exists teacher_self on public.teachers;
  create policy teacher_self on public.teachers for select to authenticated using (user_id = auth.uid());
end $$;

-- Defensa en profundidad: ni anon ni el profesor leen/escriben key_hash por la API de tablas
-- (el profesor gestiona claves solo con las funciones reset_key / enroll_bulk / approve_request).
revoke all on public.students, public.sessions, public.login_attempts, public.teachers from anon, authenticated;
grant select (code, section_id, active, created_at, last_seen) on public.students to authenticated;
grant select on public.teachers to authenticated;
revoke all on public.courses, public.sections, public.challenges, public.requests, public.snapshots, public.events, public.comments from anon;

-- Permisos de tabla del profesor (los proyectos nuevos no los dan solos). Las reglas RLS siguen limitando a is_teacher().
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.courses, public.sections, public.challenges,
  public.requests, public.snapshots, public.events, public.comments to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- ---------- utilidades internas ----------
create or replace function public._rand_code(n int) returns text
language plpgsql volatile set search_path = public, extensions as $$
declare alfa constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; r text := ''; b bytea := extensions.gen_random_bytes(n); i int;
begin
  for i in 0..n-1 loop r := r || substr(alfa, (get_byte(b, i) % 31) + 1, 1); end loop;
  return r;
end $$;

create or replace function public._student_from_token(p_token text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare c text;
begin
  select s.code into c
  from public.sessions se join public.students s on s.code = se.code
  where se.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex') and s.active;
  if c is null then raise exception 'sesion_invalida' using errcode = '28000'; end if;
  update public.sessions set last_seen = now() where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  update public.students set last_seen = now() where code = c;
  return c;
end $$;

-- desafío activo de un estudiante: visible, dentro de ventana, el más reciente
create or replace function public._active_challenge(p_code text) returns public.challenges
language sql stable security definer set search_path = public as $$
  select c.* from public.challenges c join public.students s on s.section_id = c.section_id
  where s.code = p_code and c.visible
    and (c.opens_at is null or c.opens_at <= now()) and (c.closes_at is null or c.closes_at >= now())
  order by c.created_at desc limit 1;
$$;

-- ---------- funciones del estudiante (rol anon) ----------
create or replace function public.student_login(p_code text, p_key text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s public.students; tok text; ch public.challenges; co public.courses; se public.sections; v_code text := upper(trim(coalesce(p_code, '')));
begin
  if (select count(*) from public.login_attempts where login_attempts.code = v_code and t > now() - interval '10 minutes') >= 8 then
    return jsonb_build_object('ok', false, 'reason', 'Demasiados intentos. Espera unos minutos.');
  end if;
  select * into s from public.students where students.code = v_code;
  if s.code is null or s.key_hash <> extensions.crypt(trim(coalesce(p_key, '')), s.key_hash) then
    insert into public.login_attempts (code) values (v_code);
    delete from public.login_attempts where t < now() - interval '1 day';
    return jsonb_build_object('ok', false, 'reason', 'Código o clave incorrectos.');
  end if;
  if not s.active then return jsonb_build_object('ok', false, 'reason', 'Tu acceso está desactivado. Habla con tu profesor.'); end if;
  tok := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.sessions (token_hash, code) values (encode(extensions.digest(tok, 'sha256'), 'hex'), s.code);
  delete from public.sessions where last_seen < now() - interval '60 days';
  select * into se from public.sections where id = s.section_id;
  select * into co from public.courses where id = se.course_id;
  ch := public._active_challenge(s.code);
  return jsonb_build_object('ok', true, 'token', tok, 'info', jsonb_build_object(
    'code', s.code, 'course', co.name, 'section', se.name,
    'challenge', case when ch.id is null then jsonb_build_object('id', null, 'language', co.language, 'title', 'Sin desafío activo', 'statement', 'Tu profesor aún no ha activado un desafío.', 'starter', null)
                 else jsonb_build_object('id', ch.id, 'language', co.language, 'title', ch.title, 'statement', ch.statement, 'starter', ch.starter) end));
end $$;

create or replace function public.student_load(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := public._student_from_token(p_token); ch public.challenges := public._active_challenge(c); f jsonb;
begin
  if ch.id is not null then
    select files into f from public.snapshots where code = c and challenge_id = ch.id order by t desc, id desc limit 1;
  end if;
  return jsonb_build_object('files', f, 'comments', public._comments_json(c, ch.id));
end $$;

create or replace function public._comments_json(p_code text, p_challenge text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 't', (extract(epoch from t) * 1000)::bigint, 'file', file, 'line', line, 'text', text) order by t), '[]'::jsonb)
  from public.comments where code = p_code and challenge_id = p_challenge;
$$;

create or replace function public.student_comments(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := public._student_from_token(p_token); ch public.challenges := public._active_challenge(c);
begin return public._comments_json(c, ch.id); end $$;

create or replace function public.student_ping(p_token text) returns void
language plpgsql security definer set search_path = public as $$
begin perform public._student_from_token(p_token); end $$;

-- guarda instantánea (si cambió) y eventos. p_files: [{name,text}]. p_events: [{t(ms),kind,extra}]. p_run: 'ok' | 'CSxxxx: mensaje' | null
create or replace function public.student_save(p_token text, p_files jsonb, p_events jsonb, p_run text) returns void
language plpgsql security definer set search_path = public as $$
declare c text := public._student_from_token(p_token); ch public.challenges := public._active_challenge(c); last_files jsonb; n int;
begin
  if ch.id is null then return; end if;
  if p_files is not null then
    if octet_length(p_files::text) > 300000 or jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) > 30 then raise exception 'archivos_demasiado_grandes'; end if;
    select files into last_files from public.snapshots where code = c and challenge_id = ch.id order by t desc, id desc limit 1;
    if last_files is distinct from p_files then
      insert into public.snapshots (code, challenge_id, files) values (c, ch.id, p_files);
      select count(*) into n from public.snapshots where code = c and challenge_id = ch.id;
      if n > 300 then
        delete from public.snapshots where id in (select id from public.snapshots where code = c and challenge_id = ch.id order by t asc, id asc limit n - 300);
      end if;
    end if;
  end if;
  if p_events is not null and jsonb_typeof(p_events) = 'array' and jsonb_array_length(p_events) <= 200 then
    insert into public.events (code, challenge_id, t, kind, extra)
    select c, ch.id, least(to_timestamp(((e->>'t')::numeric) / 1000.0), now()), left(coalesce(e->>'kind', ''), 60), left(coalesce(e->>'extra', ''), 300)
    from jsonb_array_elements(p_events) e where coalesce(e->>'kind', '') <> '' and (e->>'t') ~ '^[0-9]+(\.[0-9]+)?$';
  end if;
  if p_run is not null then insert into public.events (code, challenge_id, kind, extra) values (c, ch.id, 'EJECUTAR', left(p_run, 300)); end if;
end $$;

-- solicitud de inscripción (anónima). Limita el abuso: tope de pendientes y sin duplicados.
create or replace function public.request_enrollment(p_ident text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id text := trim(coalesce(p_ident, ''));
begin
  if char_length(v_id) < 3 or char_length(v_id) > 100 then return jsonb_build_object('ok', false); end if;
  if (select count(*) from public.requests) >= 500 then return jsonb_build_object('ok', false); end if;
  if not exists (select 1 from public.requests where lower(ident) = lower(v_id)) then insert into public.requests (ident) values (v_id); end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- funciones del profesor (rol authenticated; cada una exige is_teacher) ----------
create or replace function public._need_teacher() returns void
language plpgsql stable security definer set search_path = public as $$
begin if not public.is_teacher() then raise exception 'no_autorizado' using errcode = '42501'; end if; end $$;

create or replace function public._new_student(p_section text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare cd text; k text;
begin
  loop
    cd := public._rand_code(4);
    exit when not exists (select 1 from public.students where code = cd);
  end loop;
  k := public._rand_code(4) || '-' || public._rand_code(4);
  insert into public.students (code, section_id, key_hash) values (cd, p_section, extensions.crypt(k, extensions.gen_salt('bf')));
  return jsonb_build_object('code', cd, 'accessKey', k);
end $$;

-- aprueba una solicitud: crea el código y BORRA la matrícula/correo del servidor
create or replace function public.approve_request(p_id uuid, p_section text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  perform public._need_teacher();
  if not exists (select 1 from public.requests where id = p_id) then raise exception 'solicitud_no_existe'; end if;
  r := public._new_student(p_section);
  delete from public.requests where id = p_id;
  return r;
end $$;

-- inscripción masiva: el navegador del profesor ya tiene matrícula→nombre; el servidor solo crea N códigos
create or replace function public.enroll_bulk(p_section text, p_count int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare out jsonb := '[]'::jsonb; i int;
begin
  perform public._need_teacher();
  if p_count < 1 or p_count > 200 then raise exception 'cantidad_invalida'; end if;
  for i in 1..p_count loop out := out || jsonb_build_array(public._new_student(p_section)); end loop;
  return out;
end $$;

create or replace function public.reset_key(p_code text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare k text := public._rand_code(4) || '-' || public._rand_code(4);
begin
  perform public._need_teacher();
  update public.students set key_hash = extensions.crypt(k, extensions.gen_salt('bf')) where code = p_code;
  if not found then raise exception 'estudiante_no_existe'; end if;
  delete from public.sessions where code = p_code;            -- cierra sus sesiones abiertas
  return jsonb_build_object('accessKey', k);
end $$;

create or replace function public.set_active(p_code text, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._need_teacher();
  update public.students set active = p_active where code = p_code;
  if not p_active then delete from public.sessions where code = p_code; end if;
end $$;

-- ejecuciones fallidas seguidas, contando desde la más reciente
create or replace function public._errors_streak(p_code text, p_challenge text) returns int
language sql stable security definer set search_path = public as $$
  with r as (select extra, row_number() over (order by t desc, id desc) rn from public.events
             where code = p_code and challenge_id = p_challenge and kind = 'EJECUTAR')
  select count(*)::int from r where extra <> 'ok' and rn < coalesce((select min(rn) from r where extra = 'ok'), 2147483647);
$$;

-- estado en vivo de una sección/desafío (agregado en el servidor para no descargar historiales)
create or replace function public.live(p_section text, p_challenge text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._need_teacher();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'code', s.code, 'active', s.active,
      'lastActivity', (extract(epoch from coalesce(greatest(s.last_seen, (select max(t) from public.events e where e.code = s.code and e.challenge_id = p_challenge)), s.created_at)) * 1000)::bigint,
      'lastChangeAt', (extract(epoch from coalesce((select max(t) from public.snapshots sn where sn.code = s.code and sn.challenge_id = p_challenge), s.created_at)) * 1000)::bigint,
      'runs', (select count(*) from public.events e where e.code = s.code and e.challenge_id = p_challenge and e.kind = 'EJECUTAR'),
      'errorsStreak', public._errors_streak(s.code, p_challenge),
      'pastes', (select count(*) from public.events e where e.code = s.code and e.challenge_id = p_challenge and e.kind like 'BLOQUEADO%'),
      'bursts', (select count(*) from public.events e where e.code = s.code and e.challenge_id = p_challenge and e.kind = 'RAFAGA')
    ) order by s.code)
    from public.students s where s.section_id = p_section), '[]'::jsonb);
end $$;

-- errores de compilación más frecuentes
create or replace function public.common_errors(p_section text, p_challenge text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._need_teacher();
  return coalesce((
    select jsonb_agg(jsonb_build_object('code', g.code, 'message', g.message, 'count', g.n, 'students', g.k) order by g.n desc)
    from (
      select split_part(e.extra, ': ', 1) as code, min(substr(e.extra, length(split_part(e.extra, ': ', 1)) + 3)) as message,
             count(*) as n, count(distinct e.code) as k
      from public.events e join public.students s on s.code = e.code
      where s.section_id = p_section and e.challenge_id = p_challenge and e.kind = 'EJECUTAR' and e.extra <> 'ok'
      group by 1) g), '[]'::jsonb);
end $$;

-- ---------- permisos de ejecución ----------
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (
             'is_teacher','_errors_streak','_rand_code','_student_from_token','_active_challenge','_comments_json','_need_teacher','_new_student',
             'student_login','student_load','student_comments','student_ping','student_save','request_enrollment',
             'approve_request','enroll_bulk','reset_key','set_active','live','common_errors')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

grant execute on function public.student_login(text, text)             to anon, authenticated;
grant execute on function public.student_load(text)                    to anon, authenticated;
grant execute on function public.student_comments(text)                to anon, authenticated;
grant execute on function public.student_ping(text)                    to anon, authenticated;
grant execute on function public.student_save(text, jsonb, jsonb, text) to anon, authenticated;
grant execute on function public.request_enrollment(text)              to anon, authenticated;
grant execute on function public.is_teacher()                          to authenticated;
grant execute on function public.approve_request(uuid, text)           to authenticated;
grant execute on function public.enroll_bulk(text, int)                to authenticated;
grant execute on function public.reset_key(text)                       to authenticated;
grant execute on function public.set_active(text, boolean)             to authenticated;
grant execute on function public.live(text, text)                      to authenticated;
grant execute on function public.common_errors(text, text)             to authenticated;

-- ---------- datos iniciales (cursos y secciones; ajusta nombres si quieres) ----------
insert into public.courses (id, name, language) values
  ('prog2', 'Programación II', 'csharp'),
  ('fund',  'Fundamentos de Programación', 'python')
on conflict (id) do nothing;
insert into public.sections (id, course_id, name) values
  ('prog2-s1', 'prog2', 'Sección 1'),
  ('fund-s1',  'fund',  'Sección 1')
on conflict (id) do nothing;

-- ---------- registrar al profesor (EJECUTAR APARTE, una vez, con tu correo ya creado en Authentication → Users) ----------
-- insert into public.teachers (user_id) select id from auth.users where email = 'TU_CORREO_AQUI';
