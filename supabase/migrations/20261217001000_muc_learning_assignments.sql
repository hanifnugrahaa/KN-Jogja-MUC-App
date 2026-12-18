begin;
create table muc_management.curriculum_versions(
 id uuid primary key default gen_random_uuid(),
 module_id uuid not null references public.muc_modules(id) on delete restrict,
 category text not null check(category in ('regular','hc','general')),
 created_at timestamptz not null default now(),
 unique(module_id)
);
create table muc_management.learning_units(
 id uuid primary key default gen_random_uuid(),
 version_id uuid not null references muc_management.curriculum_versions(id) on delete restrict,
 code text not null,
 group_code text,
 position smallint not null,
 unique(version_id,code),unique(version_id,position)
);
create table muc_management.assignments(
 id uuid primary key default gen_random_uuid(),
 teacher_id uuid not null references public.muc_teachers(id) on delete restrict,
 unit_id uuid not null references muc_management.learning_units(id) on delete restrict,
 batch_id uuid not null,
 original_month date not null check(extract(day from original_month)=1),
 current_month date not null check(extract(day from current_month)=1),
 assigned_by uuid not null,
 created_at timestamptz not null default now(),
 state text not null default 'open' check(state in ('open','completed','cancelled')),
 revision integer not null default 1 check(revision>0),
 unique(batch_id,teacher_id,unit_id)
);
create unique index management_active_unit_assignment on muc_management.assignments(teacher_id,unit_id) where state in ('open','completed');
create index management_monthly_tasks on muc_management.assignments(teacher_id,current_month,state);
create table muc_management.assignment_history(
 id bigint generated always as identity primary key,
 assignment_id uuid not null references muc_management.assignments(id),
 actor_id uuid not null,
 event text not null check(event in ('assigned','moved','cancelled')),
 from_month date,
 to_month date,
 occurred_at timestamptz not null default now(),
 revision integer not null,
 unique(assignment_id,revision)
);
-- Qualification records retain stable profile and unit IDs for the later MUC migration.
create table muc_management.unit_qualifications(
 teacher_id uuid not null references public.muc_teachers(id),
 unit_id uuid not null references muc_management.learning_units(id),
 granted_at timestamptz not null default now(),
 primary key(teacher_id,unit_id)
);
alter table muc_management.curriculum_versions enable row level security;
alter table muc_management.learning_units enable row level security;
alter table muc_management.assignments enable row level security;
alter table muc_management.assignment_history enable row level security;
alter table muc_management.unit_qualifications enable row level security;
revoke all on all tables in schema muc_management from public,anon,authenticated;

create function public.muc_management_configure_curriculum(target_module uuid, category text)
returns void language plpgsql security definer set search_path='' as $$
declare version uuid; existing text;
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 perform from public.muc_modules where id=target_module and active for update;
 if not found then raise exception 'Active module not found.'; end if;
 if category is null or category not in ('regular','hc','general') then raise exception 'Choose a valid curriculum category.'; end if;
 select v.id,v.category into version,existing from muc_management.curriculum_versions v where module_id=target_module;
 if version is not null then
  if existing<>category then raise exception 'The configured curriculum is immutable. Create a new module version for structural changes.'; end if;
  return;
 end if;
 insert into muc_management.curriculum_versions(module_id,category) values(target_module,category) returning id into version;
 if category='regular' then
  insert into muc_management.learning_units(version_id,code,group_code,position)
  select version,case when i=0 then 'Trial' else 'L'||i end,
   case when i=0 then 'Trial' when i<=4 then 'L1-L4' when i<=8 then 'L5-L8' when i<=12 then 'L9-L12' when i<=17 then 'L13-L17' else 'L18-L20' end,i
  from generate_series(0,20) i;
 elsif category='hc' then
  insert into muc_management.learning_units(version_id,code,group_code,position) values(version,'Day 1','Day 1-2',1),(version,'Day 2','Day 1-2',2);
 else
  insert into muc_management.learning_units(version_id,code,position) values(version,'Others',1);
 end if;
end $$;

create function public.muc_management_learning_catalog(target_teacher uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare own_teacher uuid:=muc_management.authorized_teacher('module-tracking');
begin
 if not muc_management.is_coordinator() and (own_teacher is null or own_teacher is distinct from target_teacher) then raise insufficient_privilege; end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
 'id',m.id,'name',m.name,'age',m.age_range,'category',v.category,
 'units',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'code',u.code,'group',u.group_code,
 'qualified',exists(select from muc_management.unit_qualifications q where q.teacher_id=target_teacher and q.unit_id=u.id),
 'assignment_id',a.id,'assignment_month',a.current_month,'assignment_state',a.state) order by u.position)
 from muc_management.learning_units u left join muc_management.assignments a on a.unit_id=u.id and a.teacher_id=target_teacher and a.state in ('open','completed')
 where u.version_id=v.id),'[]'::jsonb)) order by m.name)
 from public.muc_modules m left join muc_management.curriculum_versions v on v.module_id=m.id where m.active),'[]'::jsonb);
end $$;

create function public.muc_management_assign_lessons(target_teacher uuid,unit_ids uuid[],task_month date,operation_id uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare unit uuid; new_id uuid; inserted integer:=0; version_count integer;
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 if task_month is null or extract(day from task_month)<>1 or task_month<'2000-01-01' or task_month>'2100-12-01'
 or operation_id is null or cardinality(unit_ids) not between 1 and 500 or unit_ids is null or array_position(unit_ids,null) is not null then raise exception 'Invalid lesson selection or month.'; end if;
 perform from public.muc_teachers where id=target_teacher and active for update;
 if not found then raise exception 'Active teacher not found.'; end if;
 if exists(select from muc_management.assignments where batch_id=operation_id) then
  if exists(select from muc_management.assignments where batch_id=operation_id and
    (teacher_id<>target_teacher or original_month<>task_month or not(unit_id=any(unit_ids))))
    or (select count(*) from muc_management.assignments where batch_id=operation_id)<>
       (select count(distinct value) from unnest(unit_ids) value) then
   raise exception 'Assignment request changed. Reload and try again.';
  end if;
  return 0;
 end if;
 -- Lock curriculum modules before validating the whole batch.
 perform m.id from public.muc_modules m join muc_management.curriculum_versions v on v.module_id=m.id
 join muc_management.learning_units u on u.version_id=v.id where u.id=any(unit_ids) order by m.id for share of m;
 select count(distinct u.id) into version_count from muc_management.learning_units u
 join muc_management.curriculum_versions v on v.id=u.version_id join public.muc_modules m on m.id=v.module_id and m.active where u.id=any(unit_ids);
 if version_count<>(select count(distinct value) from unnest(unit_ids) value) then raise exception 'Some lessons are unavailable.'; end if;
 for unit in select distinct value from unnest(unit_ids) value order by value loop
  if exists(select from muc_management.unit_qualifications where teacher_id=target_teacher and unit_id=unit) then raise exception 'A selected lesson has already passed.'; end if;
  if exists(select from muc_management.assignments where teacher_id=target_teacher and unit_id=unit and batch_id=operation_id) then
   if not exists(select from muc_management.assignments where teacher_id=target_teacher and unit_id=unit and batch_id=operation_id and original_month=task_month) then raise exception 'Assignment request changed. Reload and try again.'; end if;
   continue;
  end if;
  if exists(select from muc_management.assignments where teacher_id=target_teacher and unit_id=unit and state in ('open','completed')) then raise exception 'A selected lesson is already assigned.'; end if;
  insert into muc_management.assignments(teacher_id,unit_id,batch_id,original_month,current_month,assigned_by)
   values(target_teacher,unit,operation_id,task_month,task_month,auth.uid()) returning id into new_id;
  insert into muc_management.assignment_history(assignment_id,actor_id,event,to_month,revision) values(new_id,auth.uid(),'assigned',task_month,1);
  inserted:=inserted+1;
 end loop;
 return inserted;
end $$;

create function public.muc_management_monthly_tasks(target_teacher uuid,task_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not muc_management.is_coordinator() and muc_management.authorized_teacher('monthly-task') is distinct from target_teacher then raise insufficient_privilege; end if;
 if target_teacher is null or task_month is null or extract(day from task_month)<>1 then raise exception 'Choose teacher and month.'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'revision',a.revision,'module',m.name,'unit',u.code,'group',u.group_code,
 'original_month',a.original_month,'current_month',a.current_month,'state',a.state,
 'qualified',exists(select from muc_management.unit_qualifications q where q.teacher_id=a.teacher_id and q.unit_id=a.unit_id))
 order by m.name,u.position,a.created_at)
 from muc_management.assignments a join muc_management.learning_units u on u.id=a.unit_id
 join muc_management.curriculum_versions v on v.id=u.version_id join public.muc_modules m on m.id=v.module_id
 where a.teacher_id=target_teacher and a.current_month=task_month and a.state<>'cancelled'),'[]'::jsonb);
end $$;

create function public.muc_management_change_assignment(target_assignment uuid,expected_revision integer,operation text,new_month date default null)
returns void language plpgsql security definer set search_path='' as $$
declare item muc_management.assignments%rowtype;
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 select * into item from muc_management.assignments where id=target_assignment for update;
 if not found or item.state<>'open' or item.revision<>expected_revision then raise exception 'The assignment changed. Reload the list.'; end if;
 if operation='move' then
  if new_month is null or extract(day from new_month)<>1 or new_month<'2000-01-01' or new_month>'2100-12-01' then raise exception 'Choose a valid month.'; end if;
  if item.current_month=new_month then return; end if;
  update muc_management.assignments set current_month=new_month,revision=revision+1 where id=item.id;
 elsif operation='cancel' then
  update muc_management.assignments set state='cancelled',revision=revision+1 where id=item.id;
 else raise exception 'Unknown assignment operation.';
 end if;
 insert into muc_management.assignment_history(assignment_id,actor_id,event,from_month,to_month,revision)
 values(item.id,auth.uid(),case when operation='move' then 'moved' else 'cancelled' end,item.current_month,case when operation='move' then new_month end,item.revision+1);
end $$;
revoke all on function public.muc_management_configure_curriculum(uuid,text),public.muc_management_learning_catalog(uuid),
 public.muc_management_assign_lessons(uuid,uuid[],date,uuid),public.muc_management_monthly_tasks(uuid,date),
 public.muc_management_change_assignment(uuid,integer,text,date) from public,anon;
grant execute on function public.muc_management_configure_curriculum(uuid,text),public.muc_management_learning_catalog(uuid),
 public.muc_management_assign_lessons(uuid,uuid[],date,uuid),public.muc_management_monthly_tasks(uuid,date),
 public.muc_management_change_assignment(uuid,integer,text,date) to authenticated;
commit;
