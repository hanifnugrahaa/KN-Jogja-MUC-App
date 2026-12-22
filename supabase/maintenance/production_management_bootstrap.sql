-- Run after the Teacher Management migrations during the approved cutover.
begin;
do $$
declare actor uuid; teacher record; code_secret_value uuid;
begin
 select id into strict actor from auth.users where email='hanif.ardiyanta@kodingnext.com';
 if (select count(*) from public.muc_teachers where active and name in ('Mr Ahsan','Mr Luthfi','Ms Karin','Ms Azizah','Mr Roy','Ms Audia'))<>6 then
  raise exception 'Verify the six active teacher identities before cutover.';
 end if;
 insert into muc_management.center_location(singleton,latitude,longitude)
  values(true,-7.7803875,110.3733242) on conflict(singleton) do nothing;
 if not exists(select from muc_management.center_location where singleton and latitude=-7.7803875 and longitude=110.3733242) then
  raise exception 'Existing center coordinates require review.';
 end if;
 for teacher in select id from public.muc_teachers where active and name in ('Mr Ahsan','Mr Luthfi','Ms Karin','Ms Azizah','Mr Roy','Ms Audia') loop
  insert into muc_management.teacher_access(teacher_id) values(teacher.id) on conflict do nothing;
  perform from muc_management.teacher_access where teacher_id=teacher.id for update;
  if exists(select from muc_management.teacher_access where teacher_id=teacher.id and user_id is null and code_secret is null) then
   code_secret_value:=muc_management.issue_code(null);
   update muc_management.teacher_access set code_secret=code_secret_value where teacher_id=teacher.id;
   insert into muc_management.access_audit(actor_id,teacher_id,action) values(actor,teacher.id,'generate');
  end if;
 end loop;
end $$;
commit;
