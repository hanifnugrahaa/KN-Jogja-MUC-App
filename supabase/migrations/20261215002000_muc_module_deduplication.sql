-- Keep former names as archived aliases so old browser imports cannot recreate them.
alter table public.muc_modules add column merged_into uuid references public.muc_modules(id);
alter table public.muc_modules add constraint muc_module_merged_archive check (merged_into is null or (not active and merged_into<>id));

do $$
declare mapping record; source_id uuid; target_id uuid;
begin
  lock table public.muc_modules,public.muc_weekly_classes,public.muc_sessions,public.muc_enrollments in share row exclusive mode;
  for mapping in select * from (values
    ('JK 8-11 Roblox I','Roblox I'),
    ('JK 8-12 Roblox I','Roblox I'),
    ('JK 8-12 Roblox II','Roblox II'),
    ('Python: Arcade Games','Python Arcade'),
    ('Python: First Programmes','Python First'),
    ('JK 12-16 Python First','Python First'),
    ('Internet of Things (IoT)','Internet of Things'),
    ('LK 4-6 Coding Stories','Coding Stories'),
    ('LK 4-6 Coding World Safari','Coding World Safari'),
    ('JK 8-12 Cyber Agent Junior','JK 8-12 Cyber Agents Junior'),
    ('JK 8-12 Web Development','JK 8-12 Website Development')
  ) aliases(source_name,target_name) loop
    select id into source_id from public.muc_modules where name=mapping.source_name and merged_into is null;
    select id into target_id from public.muc_modules where name=mapping.target_name and active and merged_into is null;
    if source_id is null or target_id is null then continue; end if;
    update public.muc_weekly_classes set module_id=target_id,module=mapping.target_name,revision=gen_random_uuid() where module_id=source_id;
    update public.muc_enrollments set module_id=target_id where module_id=source_id;
    insert into public.muc_academic_audit(session_id,action,before_data,after_data)
      select id,'merge_module_alias',jsonb_build_object('module_id',module_id,'module_name',module_name),jsonb_build_object('module_id',target_id,'module_name',module_name)
      from public.muc_sessions where module_id=source_id;
    -- Preserve historical name/category snapshots and all attendance and class-credit fields.
    update public.muc_sessions set module_id=target_id,revision=gen_random_uuid(),updated_at=now() where module_id=source_id;
    update public.muc_modules set active=false,merged_into=target_id where id=source_id;
  end loop;
  update public.muc_modules set age_range='8-12' where active and name ~ '^JK (8-11|8-12) ' and age_range is null;
  update public.muc_modules set age_range='13-17' where active and name ~ '^JK 12-16 ' and age_range is null;
  update public.muc_modules set age_range='4-7' where active and name ~ '^LK (4-6|4-7) ' and age_range is null;
  update public.muc_modules set age_range='4-7',track='LK' where active and name in ('Coding Stories','Coding World Safari');
  update public.muc_modules set track='JK' where active and track is null and name in ('Python Arcade','Python First','Internet of Things');
  update public.muc_modules set track='LK' where active and track is null and name='LK 4-7 Orangutan Rescue';
end $$;

create or replace function public.muc_link_weekly_directory()
returns trigger language plpgsql security definer set search_path = '' as $$
declare canonical_id uuid;
begin
  if tg_op='INSERT' or new.teacher is distinct from old.teacher or new.teacher_id is null then
    insert into public.muc_teachers(name) values(btrim(new.teacher)) on conflict do nothing;
    select id into new.teacher_id from public.muc_teachers where lower(btrim(name))=lower(btrim(new.teacher));
  end if;
  if tg_op='INSERT' or new.module is distinct from old.module or new.module_id is null then
    insert into public.muc_modules(name) values(btrim(new.module)) on conflict do nothing;
    select coalesce(merged_into,id) into canonical_id from public.muc_modules where lower(btrim(name))=lower(btrim(new.module));
    new.module_id:=canonical_id;
    select name into new.module from public.muc_modules where id=canonical_id;
  end if;
  return new;
end $$;
