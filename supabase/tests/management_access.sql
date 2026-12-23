begin;

insert into auth.users(id,email) values
 ('10000000-0000-4000-8000-000000000101','coordinator-management-fixture@example.com'),
 ('10000000-0000-4000-8000-000000000102','teacher-a-management@example.com'),
 ('10000000-0000-4000-8000-000000000103','teacher-b-management@example.com');
insert into auth.identities(provider_id,user_id,identity_data,provider)
select id::text,id,jsonb_build_object('email',case when id='10000000-0000-4000-8000-000000000101' then 'hanif.ardiyanta@kodingnext.com' else email end,'email_verified',true,'sub',id::text),'google'
from auth.users where id::text like '10000000-0000-4000-8000-00000000010%';
insert into auth.sessions(id,user_id) values
 ('20000000-0000-4000-8000-000000000101','10000000-0000-4000-8000-000000000101'),
 ('20000000-0000-4000-8000-000000000102','10000000-0000-4000-8000-000000000102'),
 ('20000000-0000-4000-8000-000000000103','10000000-0000-4000-8000-000000000103');
insert into public.muc_teachers(id,name) values
 ('30000000-0000-4000-8000-000000000101','Management Test Teacher A'),
 ('30000000-0000-4000-8000-000000000102','Management Test Teacher B');
create temporary table management_test_codes(old_code text, current_code text);
grant select,insert,update on management_test_codes to authenticated;

set local role anon;
do $$ begin
  if has_function_privilege(current_user,'public.muc_management_identity()','execute') then
    raise exception 'Anonymous identity RPC is exposed';
  end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000101","session_id":"20000000-0000-4000-8000-000000000101","email":"hanif.ardiyanta@kodingnext.com","amr":[{"method":"password"}]}',true);
do $$ begin
  if public.muc_management_identity()->>'role' is distinct from 'google_required' then
    raise exception 'Password session passed Google-only gate';
  end if;
end $$;

select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000101","session_id":"20000000-0000-4000-8000-000000000101","email":"hanif.ardiyanta@kodingnext.com","amr":[{"method":"oauth"}]}',true);
do $$
declare profile uuid := '30000000-0000-4000-8000-000000000101'; first_code text; next_code text;
begin
  if public.muc_management_identity()->>'role' is distinct from 'coordinator' then raise exception 'Coordinator missing'; end if;
  perform public.muc_management_update_access(profile,'generate');
  first_code := public.muc_management_update_access(profile,'reveal')->>'code';
  perform public.muc_management_update_access(profile,'generate');
  next_code := public.muc_management_update_access(profile,'reveal')->>'code';
  if first_code is null or next_code !~ '^[0-9]{4}$' or next_code is null or first_code = next_code then
    raise exception 'Code rotation failed';
  end if;
  insert into management_test_codes values(first_code,next_code);
  perform public.muc_management_update_access(profile,'menus',array['module-tracking','schedule']);
end $$;

select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000102","session_id":"20000000-0000-4000-8000-000000000102","email":"teacher-a-management@example.com","amr":[{"method":"oauth"}],"user_metadata":{"role":"coordinator"}}',true);
do $$
declare profile uuid := '30000000-0000-4000-8000-000000000101'; claims jsonb;
begin
  if public.muc_management_identity()->>'role' is distinct from 'activation_required' then raise exception 'Unlinked role mismatch'; end if;
  if exists(select from jsonb_array_elements(public.muc_management_roster()) row where row ? 'email' or row ? 'code' or row ? 'menus') then
    raise exception 'Activation roster leaked private fields';
  end if;
  begin
    perform public.muc_management_update_access(profile,'reveal');
    raise exception 'Teacher could see code';
  exception when insufficient_privilege then null;
  end;
  if has_schema_privilege(current_user,'muc_management','usage') then raise exception 'Internal schema exposed'; end if;
  if public.muc_management_activate(profile,(select old_code from management_test_codes)) <> 'invalid' then
    raise exception 'Old code remained valid';
  end if;
  if public.muc_management_activate(profile,(select current_code from management_test_codes)) <> 'activated' then
    raise exception 'Activation failed';
  end if;
  if public.muc_management_activate(profile,(select current_code from management_test_codes)) <> 'already_linked' then
    raise exception 'Activation could be replayed';
  end if;
  claims := public.muc_management_identity();
  if claims->>'teacher_id' is distinct from profile::text or not (claims->'menus' @> '["module-tracking","schedule"]')
    or jsonb_array_length(claims->'menus') <> 2 then raise exception 'Teacher identity or menu mismatch'; end if;
end $$;

set local role postgres;
do $$ begin
  if muc_management.authorized_teacher('schedule') is distinct from '30000000-0000-4000-8000-000000000101'::uuid then raise exception 'Enabled menu denied'; end if;
  if muc_management.authorized_teacher('my-evaluations') is not null then raise exception 'Disabled menu authorized'; end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000101","session_id":"20000000-0000-4000-8000-000000000101","email":"hanif.ardiyanta@kodingnext.com","amr":[{"method":"oauth"}]}',true);
do $$ begin
  perform public.muc_management_update_access('30000000-0000-4000-8000-000000000101','unlink');
  update management_test_codes set current_code = public.muc_management_update_access('30000000-0000-4000-8000-000000000101','reveal')->>'code';
end $$;

select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000103","session_id":"20000000-0000-4000-8000-000000000103","email":"teacher-b-management@example.com","amr":[{"method":"oauth"}]}',true);
do $$
declare profile uuid := '30000000-0000-4000-8000-000000000101';
  valid text := (select current_code from management_test_codes);
  invalid text := case when valid = '0000' then '0001' else '0000' end;
begin
  for trial in 1..5 loop
    if public.muc_management_activate(profile,invalid) <> 'invalid' then raise exception 'Wrong code processed incorrectly'; end if;
  end loop;
  if public.muc_management_activate(profile,valid) <> 'locked' then raise exception 'Attempt limit missing'; end if;
end $$;

select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000102","session_id":"20000000-0000-4000-8000-000000000102","email":"teacher-a-management@example.com","amr":[{"method":"oauth"}]}',true);
do $$ begin
  if public.muc_management_identity()->>'role' is distinct from 'google_required' then raise exception 'Unlinked session retained access'; end if;
end $$;
reset role;
insert into auth.sessions(id,user_id) values('20000000-0000-4000-8000-000000000104','10000000-0000-4000-8000-000000000102');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000102","session_id":"20000000-0000-4000-8000-000000000104","email":"teacher-a-management@example.com","amr":[{"method":"oauth"}]}',true);
do $$ begin
  if public.muc_management_identity()->>'role' is distinct from 'activation_required' then raise exception 'Fresh session did not require activation'; end if;
  if public.muc_management_activate('30000000-0000-4000-8000-000000000101',(select current_code from management_test_codes)) <> 'locked' then
    raise exception 'Profile attempt limit could be bypassed by switching accounts';
  end if;
end $$;

reset role;
delete from auth.sessions where id = '20000000-0000-4000-8000-000000000104';
set local role authenticated;
do $$ begin
  if public.muc_management_identity()->>'role' is distinct from 'google_required' then raise exception 'Revoked session retained access'; end if;
end $$;
rollback;
