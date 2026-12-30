-- ============================================================================
-- Parche 02: el estudiante entra con CORREO + CÓDIGO; el desafío se refresca solo.
-- Supabase → SQL Editor → pegar TODO → Run. Orden: schema.sql → patch_01 → patch_02.
-- Es repetible y va en una transacción: si algo falla, no cambia nada.
--
-- El correo NO se guarda en texto: solo su huella SHA-256. (Los correos son
-- predecibles, así que es seudonimización, no anonimato.)
-- En la base, `students.code` sigue siendo el identificador interno y
-- `key_hash` es la huella del código secreto que recibe el estudiante.
-- ============================================================================
begin;

alter table public.students add column if not exists email_hash text;
create unique index if not exists students_email_idx on public.students (section_id, email_hash);

create or replace function public._email_hash(p_email text) returns text
language sql immutable set search_path = public, extensions as $$
  select case when trim(coalesce(p_email, '')) ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
              then encode(extensions.digest(lower(trim(p_email)), 'sha256'), 'hex') end;
$$;

-- datos del desafío activo, tal como los ve el estudiante
create or replace function public._info(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.students; ch public.challenges; co public.courses; se public.sections;
begin
  select * into s from public.students where code = p_code;
  select * into se from public.sections where id = s.section_id;
  select * into co from public.courses where id = se.course_id;
  ch := public._active_challenge(p_code);
  return jsonb_build_object('code', s.code, 'course', co.name, 'section', se.name,
    'challenge', case when ch.id is null then jsonb_build_object('id', null, 'language', co.language, 'title', 'Sin desafío activo', 'statement', 'Tu profesor aún no ha activado un desafío.', 'starter', null)
                 else jsonb_build_object('id', ch.id, 'language', co.language, 'title', ch.title, 'statement', ch.statement, 'starter', ch.starter) end);
end $$;

-- ---------- estudiante ----------
drop function if exists public.student_login(text, text);
create function public.student_login(p_email text, p_code text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s public.students; tok text; h text := public._email_hash(p_email);
        bad constant jsonb := jsonb_build_object('ok', false, 'reason', 'Correo o código incorrectos.');
begin
  if h is null then return bad; end if;
  if (select count(*) from public.login_attempts where login_attempts.code = h and t > now() - interval '10 minutes') >= 8 then
    return jsonb_build_object('ok', false, 'reason', 'Demasiados intentos. Espera unos minutos.');
  end if;
  -- el mismo correo puede estar en dos secciones: el código decide en cuál entra
  select * into s from public.students
   where email_hash = h and key_hash = extensions.crypt(upper(trim(coalesce(p_code, ''))), key_hash) limit 1;
  if s.code is null then
    insert into public.login_attempts (code) values (h);
    delete from public.login_attempts where t < now() - interval '1 day';
    return bad;
  end if;
  if not s.active then return jsonb_build_object('ok', false, 'reason', 'Tu acceso está desactivado. Habla con tu profesor.'); end if;
  tok := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.sessions (token_hash, code) values (encode(extensions.digest(tok, 'sha256'), 'hex'), s.code);
  delete from public.sessions where last_seen < now() - interval '60 days';
  return jsonb_build_object('ok', true, 'token', tok, 'info', public._info(s.code));
end $$;

create or replace function public.student_load(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := public._student_from_token(p_token); ch public.challenges := public._active_challenge(c); f jsonb;
begin
  if ch.id is not null then
    select files into f from public.snapshots where code = c and challenge_id = ch.id order by t desc, id desc limit 1;
  end if;
  return jsonb_build_object('files', f, 'comments', public._comments_json(c, ch.id), 'info', public._info(c));
end $$;

-- latido: devuelve el desafío activo, para avisar al estudiante si cambió
drop function if exists public.student_ping(text);
create function public.student_ping(p_token text) returns text
language plpgsql security definer set search_path = public as $$
declare c text := public._student_from_token(p_token); ch public.challenges := public._active_challenge(c);
begin return ch.id; end $$;

-- guarda en el desafío que el estudiante TIENE ABIERTO (no en el que se active después)
drop function if exists public.student_save(text, jsonb, jsonb, text);
drop function if exists public.student_save(text, text, jsonb, jsonb, text);
create function public.student_save(p_token text, p_challenge text, p_files jsonb, p_events jsonb, p_run text) returns text
language plpgsql security definer set search_path = public as $$
declare c text := public._student_from_token(p_token); act public.challenges := public._active_challenge(c); ch text; last_files jsonb; n int;
begin
  select x.id into ch from public.challenges x join public.students s on s.section_id = x.section_id
   where s.code = c and x.id = p_challenge and x.visible
     and (x.opens_at is null or x.opens_at <= now()) and (x.closes_at is null or x.closes_at >= now());
  if ch is null then return act.id; end if;
  if p_files is not null then
    if octet_length(p_files::text) > 300000 or jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) > 30 then raise exception 'archivos_demasiado_grandes'; end if;
    select files into last_files from public.snapshots where code = c and challenge_id = ch order by t desc, id desc limit 1;
    if last_files is distinct from p_files then
      insert into public.snapshots (code, challenge_id, files) values (c, ch, p_files);
      select count(*) into n from public.snapshots where code = c and challenge_id = ch;
      if n > 300 then
        delete from public.snapshots where id in (select id from public.snapshots where code = c and challenge_id = ch order by t asc, id asc limit n - 300);
      end if;
    end if;
  end if;
  if p_events is not null and jsonb_typeof(p_events) = 'array' and jsonb_array_length(p_events) <= 200 then
    insert into public.events (code, challenge_id, t, kind, extra)
    select c, ch, least(to_timestamp(((e->>'t')::numeric) / 1000.0), now()), left(coalesce(e->>'kind', ''), 60), left(coalesce(e->>'extra', ''), 300)
    from jsonb_array_elements(p_events) e where coalesce(e->>'kind', '') <> '' and (e->>'t') ~ '^[0-9]+(\.[0-9]+)?$';
  end if;
  if p_run is not null then insert into public.events (code, challenge_id, kind, extra) values (c, ch, 'EJECUTAR', left(p_run, 300)); end if;
  return act.id;
end $$;

create or replace function public.request_enrollment(p_ident text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id text := lower(trim(coalesce(p_ident, '')));
begin
  if char_length(v_id) > 100 or public._email_hash(v_id) is null then return jsonb_build_object('ok', false); end if;
  if (select count(*) from public.requests) >= 500 then return jsonb_build_object('ok', false); end if;
  if not exists (select 1 from public.requests where lower(ident) = v_id) then insert into public.requests (ident) values (v_id); end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- profesor ----------
drop function if exists public._new_student(text);
create or replace function public._new_student(p_section text, p_hash text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare cd text; k text;
begin
  loop
    cd := public._rand_code(4);
    exit when not exists (select 1 from public.students where code = cd);
  end loop;
  k := public._rand_code(4) || '-' || public._rand_code(4);
  insert into public.students (code, section_id, key_hash, email_hash) values (cd, p_section, extensions.crypt(k, extensions.gen_salt('bf')), p_hash);
  return jsonb_build_object('code', cd, 'accessKey', k);
end $$;

-- aprueba una solicitud: crea el estudiante y BORRA el correo en texto
create or replace function public.approve_request(p_id uuid, p_section text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb; h text;
begin
  perform public._need_teacher();
  select public._email_hash(ident) into h from public.requests where id = p_id;
  if not found then raise exception 'solicitud_no_existe'; end if;
  if h is null then raise exception 'correo_invalido'; end if;
  if exists (select 1 from public.students where section_id = p_section and email_hash = h) then raise exception 'ya_inscrito'; end if;
  r := public._new_student(p_section, h);
  delete from public.requests where id = p_id;
  return r;
end $$;

-- inscripción masiva: un resultado por correo, en el mismo orden
drop function if exists public.enroll_bulk(text, int);
create or replace function public.enroll_bulk(p_section text, p_emails text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare out jsonb := '[]'::jsonb; e text; h text; prev text;
begin
  perform public._need_teacher();
  if coalesce(array_length(p_emails, 1), 0) not between 1 and 200 then raise exception 'cantidad_invalida'; end if;
  foreach e in array p_emails loop
    h := public._email_hash(e);
    if h is null then raise exception 'correo_invalido'; end if;
    select code into prev from public.students where section_id = p_section and email_hash = h;
    if prev is not null then out := out || jsonb_build_array(jsonb_build_object('code', prev, 'exists', true));
    else out := out || jsonb_build_array(public._new_student(p_section, h)); end if;
  end loop;
  return out;
end $$;

-- asignar o corregir el correo de un estudiante ya inscrito
create or replace function public.set_email(p_code text, p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare h text := public._email_hash(p_email);
begin
  perform public._need_teacher();
  if h is null then raise exception 'correo_invalido'; end if;
  if exists (select 1 from public.students a join public.students b on a.section_id = b.section_id
             where a.code = p_code and b.code <> p_code and b.email_hash = h) then raise exception 'ya_inscrito'; end if;
  update public.students set email_hash = h where code = p_code;
  if not found then raise exception 'estudiante_no_existe'; end if;
end $$;

-- ---------- permisos ----------
revoke all on function public._email_hash(text), public._info(text), public._new_student(text, text),
  public.student_login(text, text), public.student_ping(text), public.student_save(text, text, jsonb, jsonb, text),
  public.enroll_bulk(text, text[]), public.set_email(text, text) from public, anon, authenticated;
grant execute on function public.student_login(text, text) to anon, authenticated;
grant execute on function public.student_ping(text) to anon, authenticated;
grant execute on function public.student_save(text, text, jsonb, jsonb, text) to anon, authenticated;
grant execute on function public.enroll_bulk(text, text[]) to authenticated;
grant execute on function public.set_email(text, text) to authenticated;

commit;
notify pgrst, 'reload schema';
