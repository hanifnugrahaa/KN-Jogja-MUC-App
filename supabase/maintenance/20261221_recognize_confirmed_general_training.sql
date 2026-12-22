-- Coordinator confirmed all six named teachers completed General Training.
-- This records recognition at the time of migration, not an invented historical completion date.
begin;
do $$
declare names text[]:=array['Starter Pack','KN Advance Product Knowledge','Teacher Guidelines','Effective Teaching','Inclusive Teaching Mastery','Teacher Assessment'];
 teachers text[]:=array['Mr Ahsan','Mr Luthfi','Ms Karin','Ms Azizah','Mr Roy','Ms Audia'];
 module_name text; module_id_value uuid; curriculum_id uuid; unit_id_value uuid; actor uuid; person record;
begin
 select id into strict actor from auth.users where email='hanif.ardiyanta@kodingnext.com';
 if (select count(*) from public.muc_teachers where name=any(teachers) and active)<>6 then raise exception 'Verify six teacher identities before importing.'; end if;
 foreach module_name in array names loop
  select id into module_id_value from public.muc_modules where name=module_name and active;
  if module_id_value is null then insert into public.muc_modules(name) values(module_name) returning id into module_id_value; end if;
  select id into curriculum_id from muc_management.curriculum_versions where module_id=module_id_value and current;
  if curriculum_id is null then insert into muc_management.curriculum_versions(module_id,category) values(module_id_value,'general') returning id into curriculum_id; end if;
  if not exists(select from muc_management.curriculum_versions where id=curriculum_id and category='general') then raise exception 'Verify General Training module category: %', module_name; end if;
  insert into muc_management.learning_units(version_id,code,position) values(curriculum_id,'Others',1) on conflict do nothing;
  select id into strict unit_id_value from muc_management.learning_units where version_id=curriculum_id and code='Others';
  for person in select id from public.muc_teachers where name=any(teachers) and active loop
   insert into muc_management.unit_qualifications(teacher_id,unit_id,source,reason,actor_id)
   values(person.id,unit_id_value,'Coordinator Grant','Coordinator confirmed prior completion of all six General Training materials; original completion date unavailable.',actor) on conflict do nothing;
  end loop;
 end loop;
end $$;
commit;
