-- Remove only the six confirmed time fragments from the RN spreadsheet import.
do $$
declare fragments text[] := array['00','00-14.00','00-18.30','15','30','30-18.00'];
begin
  lock table public.muc_weekly_classes,public.muc_sessions,public.muc_students,public.muc_enrollments,public.muc_attendance in share row exclusive mode;
  if exists(select from public.muc_attendance a join public.muc_students s on s.id=a.student_id
    join public.muc_sessions se on se.id=a.session_id where s.name=any(fragments)
    and (a.presence<>'pending' or a.recorded_at is not null or se.state<>'scheduled')) then
    raise exception 'Cleanup stopped: a time fragment has recorded attendance or a finalized session. Review it manually.';
  end if;
  insert into public.muc_academic_audit(session_id,action,before_data,after_data)
    select a.session_id,'import_roster_cleanup',to_jsonb(a),jsonb_build_object('reason','Time fragment incorrectly imported as student')
    from public.muc_attendance a join public.muc_students s on s.id=a.student_id where s.name=any(fragments);
  delete from public.muc_attendance a using public.muc_students s where a.student_id=s.id and s.name=any(fragments);
  delete from public.muc_enrollments e using public.muc_students s where e.student_id=s.id and s.name=any(fragments);
  update public.muc_weekly_classes w set students=array(select n from unnest(w.students) n where not(n=any(fragments))),revision=gen_random_uuid()
    where students && fragments;
  delete from public.muc_students where name=any(fragments);
end $$;

alter table public.muc_students add constraint muc_student_name_letters check (name ~ '[[:alpha:]]');

create function public.muc_validate_weekly_student_names()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists(select from unnest(new.students) n where n !~ '[[:alpha:]]') then
    raise exception 'Student names must contain letters. Time values are not student names.';
  end if;
  return new;
end $$;
create trigger muc_validate_weekly_student_names before insert or update of students on public.muc_weekly_classes
for each row execute function public.muc_validate_weekly_student_names();
revoke all on function public.muc_validate_weekly_student_names() from public,anon,authenticated;

-- Insert-only batches: importing never overwrites identities, access or history.
create function public.muc_import_directory_file(directory text, entries jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare item jsonb; entry_name text; normalized text; inserted integer:=0; skipped integer:=0;
begin
  if not public.muc_is_trainer() then raise insufficient_privilege; end if;
  if directory not in ('students','teachers','modules') or directory is null
    or jsonb_typeof(entries) is distinct from 'array' then raise exception 'Invalid import.'; end if;
  if jsonb_array_length(entries) not between 1 and 1000 then raise exception 'Import between 1 and 1000 rows.'; end if;
  lock table public.muc_students,public.muc_teachers,public.muc_modules in share row exclusive mode;
  for item in select value from jsonb_array_elements(entries) loop
    entry_name := btrim(regexp_replace(item->>'name','[[:space:]]+',' ','g'));
    if jsonb_typeof(item) is distinct from 'object' or jsonb_typeof(item->'name') is distinct from 'string'
      or entry_name is null or char_length(entry_name) not between 1 and 120 or entry_name !~ '[[:alpha:]]'
      or jsonb_typeof(item->'active') is distinct from 'boolean' then raise exception 'Invalid name or active status.'; end if;
    normalized := lower(entry_name);
    if directory='students' then
      if jsonb_typeof(item->'parent_name') is distinct from 'string' or char_length(item->>'parent_name')>120
        or jsonb_typeof(item->'phone') is distinct from 'string' or char_length(item->>'phone')>40 then raise exception 'Invalid student contact.'; end if;
      if exists(select from public.muc_students where lower(btrim(regexp_replace(name,'[[:space:]]+',' ','g')))=normalized) then skipped:=skipped+1; continue; end if;
      insert into public.muc_students(name,parent_name,phone,active) values(entry_name,item->>'parent_name',item->>'phone',(item->>'active')::boolean);
    elsif directory='teachers' then
      if item->>'employment_type' is null or item->>'employment_type' not in ('part_time','full_time')
        or (item->'email'<>'null'::jsonb and (jsonb_typeof(item->'email') is distinct from 'string' or char_length(item->>'email')>254
        or item->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')) then raise exception 'Invalid teacher employment or email.'; end if;
      if exists(select from public.muc_teachers where lower(btrim(regexp_replace(name,'[[:space:]]+',' ','g')))=normalized) then skipped:=skipped+1; continue; end if;
      insert into public.muc_teachers(name,email,employment_type,active) values(entry_name,nullif(lower(btrim(item->>'email')),''),item->>'employment_type',(item->>'active')::boolean);
    else
      if item->>'track' is null or item->>'track' not in ('JK','LK') then raise exception 'Module category must be JK or LK.'; end if;
      if exists(select from public.muc_modules where lower(btrim(regexp_replace(name,'[[:space:]]+',' ','g')))=normalized) then skipped:=skipped+1; continue; end if;
      insert into public.muc_modules(name,track,active) values(entry_name,item->>'track',(item->>'active')::boolean);
    end if;
    inserted:=inserted+1;
  end loop;
  return jsonb_build_object('inserted',inserted,'skipped',skipped);
end $$;
revoke all on function public.muc_import_directory_file(text,jsonb) from public,anon;
grant execute on function public.muc_import_directory_file(text,jsonb) to authenticated;
