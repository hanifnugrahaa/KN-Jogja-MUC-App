begin;
alter table muc_management.curriculum_versions drop constraint curriculum_versions_module_id_key;
alter table muc_management.curriculum_versions add column version int not null default 1 check(version>0),add column current boolean not null default true,add column change_reason text;
alter table muc_management.curriculum_versions add unique(module_id,version);
create unique index curriculum_current_version on muc_management.curriculum_versions(module_id) where current;

create function muc_management.build_curriculum(target_module uuid,category text,version_number int,reason text) returns uuid language plpgsql set search_path='' as $$
declare v uuid;
begin
 if category not in ('regular','hc','general') then raise exception 'Invalid category.'; end if;
 insert into muc_management.curriculum_versions(module_id,category,version,change_reason) values(target_module,category,version_number,reason) returning id into v;
 if category='regular' then insert into muc_management.learning_units(version_id,code,group_code,position)
  select v,case when i=0 then 'Trial' else 'L'||i end,case when i=0 then 'Trial' when i<=4 then 'L1-L4' when i<=8 then 'L5-L8' when i<=12 then 'L9-L12' when i<=17 then 'L13-L17' else 'L18-L20' end,i from generate_series(0,20) i;
 elsif category='hc' then insert into muc_management.learning_units(version_id,code,group_code,position) values(v,'Day 1','Day 1-2',1),(v,'Day 2','Day 1-2',2);
 else insert into muc_management.learning_units(version_id,code,position) values(v,'Others',1);end if;
 return v;
end $$;
create or replace function public.muc_management_configure_curriculum(target_module uuid,category text) returns void language plpgsql security definer set search_path='' as $$
declare existing text;
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 perform from public.muc_modules where id=target_module and active for update;if not found then raise exception 'Active module not found.';end if;
 select v.category into existing from muc_management.curriculum_versions v where module_id=target_module and current;
 if existing is not null then if existing<>category then raise exception 'Create a new version for structural changes.';end if;return;end if;
 perform muc_management.build_curriculum(target_module,category,1,null);
end $$;
create function public.muc_management_new_curriculum_version(target_module uuid,category text,reason text) returns uuid language plpgsql security definer set search_path='' as $$
declare number int;
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege;end if;
 if reason is null or length(btrim(reason)) not between 1 and 1500 then raise exception 'Reason required.';end if;
 perform from public.muc_modules where id=target_module and active for update;if not found then raise exception 'Active module not found.';end if;
 select max(version) into number from muc_management.curriculum_versions where module_id=target_module;
 if number is null then raise exception 'Configure the first curriculum.';end if;
 update muc_management.curriculum_versions set current=false where module_id=target_module and current;
 return muc_management.build_curriculum(target_module,category,number+1,btrim(reason));
end $$;
revoke all on function public.muc_management_new_curriculum_version(uuid,text,text) from public,anon;
grant execute on function public.muc_management_new_curriculum_version(uuid,text,text) to authenticated;

-- Keep the current curriculum selectable while prior version tasks and qualifications stay attached to their IDs.
create or replace function public.muc_management_learning_catalog_base(target_teacher uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare own_teacher uuid:=muc_management.authorized_teacher('module-tracking');
begin
 if not muc_management.is_coordinator() and (own_teacher is null or own_teacher is distinct from target_teacher) then raise insufficient_privilege;end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'age',m.age_range,'category',v.category,'version',v.version,
 'units',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'code',u.code,'group',u.group_code,'qualified',exists(select from muc_management.unit_qualifications q where q.teacher_id=target_teacher and q.unit_id=u.id),'group_status',g.status,'assignment_id',a.id,'assignment_month',a.current_month,'assignment_state',a.state) order by u.position)
 from muc_management.learning_units u left join muc_management.assignments a on a.unit_id=u.id and a.teacher_id=target_teacher and a.state in ('open','completed') left join muc_management.groups_for(target_teacher) g on g.version_id=u.version_id and g.group_code=u.group_code where u.version_id=v.id),'[]'::jsonb)) order by m.name)
 from public.muc_modules m left join muc_management.curriculum_versions v on v.module_id=m.id and v.current where m.active),'[]'::jsonb);
end $$;
create or replace function public.muc_management_grant_module(target_teacher uuid,target_module uuid,lesson_group text,reason text,source text default 'Coordinator Grant',historical_report uuid default null,effective_date date default (now() at time zone 'Asia/Jakarta')::date)
returns integer language plpgsql security definer set search_path='' as $$
declare v uuid;
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege;end if;
 select id into v from muc_management.curriculum_versions where module_id=target_module and current;
 return public.muc_management_grant(target_teacher,v,lesson_group,reason,source,historical_report,effective_date);
end $$;
create or replace function public.muc_management_module_view() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege;end if;
 return coalesce((select jsonb_agg(jsonb_build_object('module',m.name,'category',v.category,'teacher',t.name,'total',stats.total,'learned',stats.learned,'qualified',stats.qualified,'groups_total',stats.groups_total,'groups_passed',stats.groups_passed) order by m.name,t.name)
 from public.muc_modules m join muc_management.curriculum_versions v on v.module_id=m.id and v.current cross join public.muc_teachers t
 cross join lateral(select count(u.id) total,count(u.id) filter(where (a.id is not null and muc_management.learning_status(a.id) in ('Complete','Recognized')) or q.unit_id is not null) learned,count(q.unit_id) qualified,count(distinct u.group_code) groups_total,count(distinct u.group_code) filter(where q.unit_id is not null) groups_passed
 from muc_management.learning_units u left join muc_management.assignments a on a.unit_id=u.id and a.teacher_id=t.id and a.state<>'cancelled' left join muc_management.unit_qualifications q on q.unit_id=u.id and q.teacher_id=t.id where u.version_id=v.id) stats where m.active and t.active),'[]'::jsonb);
end $$;
notify pgrst,'reload schema';
commit;
