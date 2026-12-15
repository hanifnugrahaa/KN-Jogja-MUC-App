-- Run after the deployed client accepts the exact HC age ranges.
begin;
lock table public.muc_modules,public.muc_weekly_classes,public.muc_sessions,public.muc_enrollments in share row exclusive mode;
create temporary table holiday_camp_modules(name text primary key,track text,age text) on commit drop;
insert into holiday_camp_modules values
 ('HC Orangutan Rescue','LK','4-7'),('HC Little Champions','LK','4-7'),
 ('HC Roblox Padel Arena','JK','8-11'),('HC Air App Inventor','JK','8-11'),
 ('HC Clean Air Founders','JK','12-17'),('HC AI Fitness Lab','JK','12-17');
insert into public.muc_modules(name,track,age_range)
 select h.name,h.track,h.age from holiday_camp_modules h
 where not exists(select from public.muc_modules m where lower(btrim(m.name))=lower(h.name));
update public.muc_modules m set name=h.name,track=h.track,age_range=h.age,active=true,merged_into=null
 from holiday_camp_modules h where lower(btrim(m.name))=lower(h.name);

-- Preserve the previous Orangutan module as an alias rather than a duplicate.
do $$
declare source_id uuid; target_id uuid;
begin
 select id into source_id from public.muc_modules where name='LK 4-7 Orangutan Rescue';
 select id into target_id from public.muc_modules where name='HC Orangutan Rescue';
 if source_id is not null then
  update public.muc_weekly_classes set module_id=target_id,module='HC Orangutan Rescue',revision=gen_random_uuid() where module_id=source_id;
  update public.muc_enrollments set module_id=target_id where module_id=source_id;
  insert into public.muc_academic_audit(session_id,action,before_data,after_data)
   select id,'merge_hc_module',jsonb_build_object('module_id',module_id),jsonb_build_object('module_id',target_id) from public.muc_sessions where module_id=source_id;
  update public.muc_sessions set module_id=target_id,revision=gen_random_uuid(),updated_at=now() where module_id=source_id;
  update public.muc_modules set merged_into=target_id where merged_into=source_id;
  update public.muc_modules set active=false,merged_into=target_id where id=source_id;
 end if;
 if (select count(*) from public.muc_modules m join holiday_camp_modules h on m.name=h.name where m.active and m.track=h.track and m.age_range=h.age)<>6 then
  raise exception 'Expected all six HC modules with exact ages';
 end if;
end $$;
select m.name,m.track,m.age_range from public.muc_modules m join holiday_camp_modules h on h.name=m.name order by age_range,name;
commit;
