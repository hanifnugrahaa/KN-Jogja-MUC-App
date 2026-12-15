create function public.muc_sync_directory_names()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.name is distinct from old.name then
    if tg_table_name='muc_teachers' then
      update public.muc_weekly_classes set teacher=new.name,revision=gen_random_uuid() where teacher_id=new.id;
    else
      update public.muc_weekly_classes set module=new.name,revision=gen_random_uuid() where module_id=new.id;
    end if;
  end if;
  return new;
end;
$$;
create trigger muc_teacher_renamed after update of name on public.muc_teachers
for each row execute function public.muc_sync_directory_names();
create trigger muc_module_renamed after update of name on public.muc_modules
for each row execute function public.muc_sync_directory_names();

create function public.muc_validate_session_directory()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if not exists(select from public.muc_teachers where id=new.teacher_id and active and employment_type<>'unspecified') then
    raise exception 'Choose an active teacher with a part-time or full-time classification.';
  end if;
  if not exists(select from public.muc_modules where id=new.module_id and active) then
    raise exception 'Choose an active module.';
  end if;
  if new.facilitator_id is not null and not exists(select from public.muc_teachers where id=new.facilitator_id and active) then
    raise exception 'Choose an active trainer or evaluator.';
  end if;
  return new;
end;
$$;
create trigger muc_validate_session_directory before insert or update of teacher_id,module_id,facilitator_id on public.muc_sessions
for each row execute function public.muc_validate_session_directory();
revoke all on function public.muc_sync_directory_names(),public.muc_validate_session_directory() from public,anon,authenticated;

create table public.muc_academic_setup (
  id boolean primary key default true check (id),
  imported_at timestamptz not null default now()
);
alter table public.muc_academic_setup enable row level security;
revoke all on public.muc_academic_setup from public,anon,authenticated;

drop function public.muc_import_academic_directory(jsonb,jsonb);
create function public.muc_import_academic_directory(teachers jsonb, modules jsonb, initial_only boolean default false)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.muc_is_trainer() then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtext('muc-initial-directory'));
  if initial_only and exists(select from public.muc_academic_setup) then return; end if;
  if jsonb_typeof(teachers) is distinct from 'array' or jsonb_typeof(modules) is distinct from 'array'
    or jsonb_array_length(teachers)>500 or jsonb_array_length(modules)>500 then raise exception 'Invalid directory list.'; end if;
  insert into public.muc_teachers(name) select distinct btrim(value->>'name') from jsonb_array_elements(teachers) on conflict do nothing;
  insert into public.muc_modules(name) select distinct btrim(value->>'name') from jsonb_array_elements(modules) on conflict do nothing;
  insert into public.muc_academic_setup(id) values(true) on conflict do nothing;
end;
$$;
revoke all on function public.muc_import_academic_directory(jsonb,jsonb,boolean) from public,anon;
grant execute on function public.muc_import_academic_directory(jsonb,jsonb,boolean) to authenticated;
