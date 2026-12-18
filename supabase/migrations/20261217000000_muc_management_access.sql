begin;

create schema muc_management;
revoke all on schema muc_management from public, anon, authenticated;

create table muc_management.teacher_access (
  teacher_id uuid primary key references public.muc_teachers(id) on delete restrict,
  user_id uuid unique references auth.users(id) on delete set null,
  code_secret uuid,
  menus text[] not null default array['monthly-task','module-tracking','schedule','my-evaluations','activity-recap'],
  check (user_id is null or code_secret is null)
);
create table muc_management.activation_attempts (
  scope text not null check (scope in ('account','teacher')),
  subject uuid not null,
  failures integer not null default 0,
  expires_at timestamptz not null default '-infinity',
  primary key (scope, subject)
);
create table muc_management.access_audit (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  actor_id uuid not null,
  teacher_id uuid not null,
  action text not null,
  previous_user_id uuid
);
alter table muc_management.teacher_access enable row level security;
alter table muc_management.activation_attempts enable row level security;
alter table muc_management.access_audit enable row level security;
revoke all on all tables in schema muc_management from public, anon, authenticated;

create function muc_management.google_email() returns text
language sql stable security definer set search_path = ''
as $$
  select lower(i.identity_data->>'email')
  from auth.identities i
  join auth.sessions s on s.user_id = i.user_id and s.id::text = auth.jwt()->>'session_id'
  where i.user_id = auth.uid()
    and (s.not_after is null or s.not_after > now())
    and i.provider = 'google'
    and i.identity_data->>'email_verified' = 'true'
    and lower(i.identity_data->>'email') = lower(auth.jwt()->>'email')
    and coalesce(auth.jwt()->'amr', '[]'::jsonb) @> '[{"method":"oauth"}]'::jsonb
    and not exists (
      select from auth.identities other
      where other.user_id = i.user_id and other.provider not in ('google','email')
    )
  limit 1;
$$;
create function muc_management.is_coordinator() returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(muc_management.google_email() = 'hanif.ardiyanta@kodingnext.com', false);
$$;

-- Reusable check for future Teacher Management data policies. Legacy policies stay separate.
create function muc_management.authorized_teacher(menu text) returns uuid
language sql stable security definer set search_path = ''
as $$
  select a.teacher_id from muc_management.teacher_access a
  join public.muc_teachers t on t.id = a.teacher_id and t.active
  where a.user_id = auth.uid() and menu = any(a.menus)
    and muc_management.google_email() is not null and not muc_management.is_coordinator();
$$;

create function public.muc_management_identity() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  email text := muc_management.google_email();
  profile jsonb;
begin
  if email is null then return jsonb_build_object('role','google_required'); end if;
  if muc_management.is_coordinator() then
    return jsonb_build_object('role','coordinator','name','Mr Hanif','email',email);
  end if;
  select jsonb_build_object('role','teacher','teacher_id',t.id,'name',t.name,'menus',a.menus)
  into profile from muc_management.teacher_access a
  join public.muc_teachers t on t.id = a.teacher_id and t.active
  where a.user_id = auth.uid();
  return coalesce(profile, jsonb_build_object('role',
    case when exists (select from muc_management.teacher_access where user_id = auth.uid())
      then 'inactive' else 'activation_required' end));
end;
$$;

create function public.muc_management_roster() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if muc_management.google_email() is null then raise insufficient_privilege; end if;
  if muc_management.is_coordinator() then
    return coalesce((select jsonb_agg(jsonb_build_object(
      'id',t.id,'name',t.name,'linked',a.user_id is not null,
      'email',u.email,'has_code',a.code_secret is not null,'active',t.active,
      'menus',coalesce(a.menus,array['monthly-task','module-tracking','schedule','my-evaluations','activity-recap'])
    ) order by t.name) from public.muc_teachers t
    left join muc_management.teacher_access a on a.teacher_id = t.id
    left join auth.users u on u.id = a.user_id), '[]'::jsonb);
  end if;
  if exists (select from muc_management.teacher_access where user_id = auth.uid()) then
    raise insufficient_privilege;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'id',t.id,'name',t.name,'linked',a.user_id is not null
  ) order by t.name) from public.muc_teachers t
    join muc_management.teacher_access a on a.teacher_id = t.id
    where t.active and (a.code_secret is not null or a.user_id is not null)), '[]'::jsonb);
end;
$$;

create function muc_management.issue_code(previous_code text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  bytes bytea;
  value integer;
  code text;
begin
  loop
    bytes := extensions.gen_random_bytes(2);
    value := get_byte(bytes, 0) * 256 + get_byte(bytes, 1);
    if value < 60000 then
      code := lpad((value % 10000)::text, 4, '0');
      exit when code is distinct from previous_code;
    end if;
  end loop;
  return vault.create_secret(code);
end;
$$;

create function public.muc_management_update_access(target_teacher uuid, operation text, allowed_menus text[] default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  item muc_management.teacher_access%rowtype;
  teacher_active boolean;
  code text;
  previous_code text;
  new_secret uuid;
begin
  if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
  select t.active into teacher_active from public.muc_teachers t where t.id = target_teacher for update;
  if not found then raise exception 'Teacher profile not found.'; end if;
  insert into muc_management.teacher_access (teacher_id) values (target_teacher) on conflict do nothing;
  select * into item from muc_management.teacher_access where teacher_id = target_teacher for update;
  case operation
    when 'generate', 'unlink' then
      if (operation = 'generate' and (item.user_id is not null or not teacher_active))
        or (operation = 'unlink' and item.user_id is null) then
        raise exception 'This action is unavailable for the current profile.';
      end if;
      if teacher_active then
        select decrypted_secret into previous_code from vault.decrypted_secrets where id = item.code_secret;
        new_secret := muc_management.issue_code(previous_code);
      end if;
      update muc_management.teacher_access set code_secret = new_secret, user_id = null where teacher_id = target_teacher;
      delete from vault.secrets where id = item.code_secret;
    when 'reveal' then
      if not teacher_active or item.code_secret is null or item.user_id is not null then
        raise exception 'No active code is available.';
      end if;
      select decrypted_secret into code from vault.decrypted_secrets where id = item.code_secret;
    when 'menus' then
      if allowed_menus is null or array_position(allowed_menus, null) is not null
        or not allowed_menus <@ array['monthly-task','module-tracking','schedule','my-evaluations','activity-recap'] then
        raise exception 'Invalid menu selection.';
      end if;
      update muc_management.teacher_access set menus = array(select distinct unnest(allowed_menus))
        where teacher_id = target_teacher;
    else raise exception 'Unknown access operation.';
  end case;
  insert into muc_management.access_audit(actor_id, teacher_id, action, previous_user_id)
  values (auth.uid(), target_teacher, operation, case when operation = 'unlink' then item.user_id end);
  return jsonb_build_object('code', code);
end;
$$;

create function public.muc_management_activate(target_teacher uuid, activation_code text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  account uuid := auth.uid();
  item muc_management.teacher_access%rowtype;
  teacher_active boolean;
  matching_code boolean := false;
  attempt_at timestamptz := clock_timestamp();
begin
  if muc_management.google_email() is null or muc_management.is_coordinator() then raise insufficient_privilege; end if;
  if target_teacher is null or activation_code is null or activation_code !~ '^[0-9]{4}$' then return 'invalid'; end if;

  -- Serialize claims from one account, then claims of the same profile.
  insert into muc_management.activation_attempts(scope, subject) values ('account', account) on conflict do nothing;
  perform from muc_management.activation_attempts where scope = 'account' and subject = account for update;
  if exists (select from muc_management.teacher_access where user_id = account) then return 'already_linked'; end if;
  if exists (select from muc_management.activation_attempts
    where scope = 'account' and subject = account and expires_at > attempt_at and failures >= 5) then return 'locked'; end if;

  select active into teacher_active from public.muc_teachers where id = target_teacher for update;
  if teacher_active then
    select * into item from muc_management.teacher_access where teacher_id = target_teacher for update;
    if item.code_secret is not null and item.user_id is null then
      insert into muc_management.activation_attempts(scope, subject) values ('teacher', target_teacher) on conflict do nothing;
      if exists (select from muc_management.activation_attempts
        where scope = 'teacher' and subject = target_teacher and expires_at > attempt_at and failures >= 5) then return 'locked'; end if;
      select decrypted_secret = activation_code into matching_code from vault.decrypted_secrets where id = item.code_secret;
      if matching_code then
        update muc_management.teacher_access set user_id = account, code_secret = null where teacher_id = target_teacher;
        delete from vault.secrets where id = item.code_secret;
        delete from muc_management.activation_attempts where (scope, subject) in (('account',account),('teacher',target_teacher));
        insert into muc_management.access_audit(actor_id, teacher_id, action) values (account, target_teacher, 'activate');
        return 'activated';
      end if;
    end if;
  end if;
  update muc_management.activation_attempts
  set failures = case when expires_at <= attempt_at then 1 else failures + 1 end,
      expires_at = case when expires_at <= attempt_at or failures = 4 then attempt_at + interval '15 minutes' else expires_at end
  where (scope = 'account' and subject = account)
    or (scope = 'teacher' and subject = target_teacher and item.code_secret is not null);
  return 'invalid';
end;
$$;

revoke all on all functions in schema muc_management from public, anon, authenticated;
revoke all on function public.muc_management_identity(), public.muc_management_roster(),
  public.muc_management_update_access(uuid,text,text[]), public.muc_management_activate(uuid,text) from public, anon;
grant execute on function public.muc_management_identity(), public.muc_management_roster(),
  public.muc_management_update_access(uuid,text,text[]), public.muc_management_activate(uuid,text) to authenticated;

commit;
