begin;
create table muc_management.refusals (
 assignment_id uuid references muc_management.assignments,
 revision integer not null,
 submitted_at timestamptz not null,
 submitted_by uuid not null,
 files jsonb not null,
 drive text not null,
 reason text not null check(length(reason) between 1 and 1500),
 refused_by uuid not null,
 refused_at timestamptz not null default now(),
 recipient_id uuid,
 sent_at timestamptz,
 retry_at timestamptz not null default now(),
 primary key(assignment_id,revision)
);
alter table muc_management.refusals enable row level security;
revoke all on muc_management.refusals from public,anon,authenticated;

create function public.muc_refuse_submission(target_assignment uuid, expected_revision int, reason text)
returns void language plpgsql security definer set search_path='' as $$
declare a muc_management.assignments; recipient uuid;
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 if reason is null or reason !~ '[^[:space:]]' or length(reason)>1500 then raise exception 'Enter a reason.'; end if;
 select * into a from muc_management.assignments where id=target_assignment for update;
 if not found or a.state<>'completed' or exists(select from muc_management.unit_qualifications
 where teacher_id=a.teacher_id and unit_id=a.unit_id) then raise exception 'Lesson unavailable or locked.'; end if;
 select user_id into recipient from muc_management.teacher_access where teacher_id=a.teacher_id;
 insert into muc_management.refusals(assignment_id,revision,submitted_at,submitted_by,files,drive,reason,refused_by,recipient_id)
 select a.id,s.revision,s.submitted_at,s.submitted_by,s.files,s.drive,btrim($3),auth.uid(),recipient
 from muc_management.submissions s where s.assignment_id=a.id and s.revision=expected_revision and s.submitted_at is not null;
 if not found then raise exception 'Submission changed. Reload the lesson.'; end if;
 update muc_management.submissions set submitted_at=null,submitted_by=null,drive='',files=null,revision=revision+1 where assignment_id=a.id;
 update muc_management.assignments set state='open',revision=revision+1 where id=a.id;
end $$;
revoke all on function public.muc_refuse_submission(uuid,int,text) from public,anon;
grant execute on function public.muc_refuse_submission(uuid,int,text) to authenticated;

create or replace function muc_management.lesson_files(task uuid) returns jsonb
language sql set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('path',name,'size',(metadata->>'size')::bigint)
 order by created_at,name),'[]') from storage.objects
 where bucket_id='lesson-evidence' and name like task::text||'/%' and not exists(select from muc_management.refusals r
 where r.assignment_id=task and r.files @> jsonb_build_array(jsonb_build_object('path',name)))
$$;

create or replace function public.muc_evidence_access(path text, action text, bytes bigint default null)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare a muc_management.assignments; own_id uuid:=muc_management.authorized_teacher('monthly-task');
begin
 if path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[^/[:cntrl:]]{1,160}$' then return false; end if;
 select * into a from muc_management.assignments where id=split_part(path,'/',1)::uuid
 and (teacher_id=own_id or (action='read' and muc_management.is_coordinator())) for update;
 if not found or a.state='cancelled' then return false; end if;
 if exists(select from muc_management.refusals r where r.assignment_id=a.id
 and r.files @> jsonb_build_array(jsonb_build_object('path',path))) then return action='read'; end if;
 if a.state='open' and a.teacher_id is distinct from own_id then return false; end if;
 if a.state='completed' then
  return action='read' and exists(select from muc_management.submissions where assignment_id=a.id
   and files @> jsonb_build_array(jsonb_build_object('path',path)));
 end if;
 if exists(select from muc_management.unit_qualifications where teacher_id=a.teacher_id and unit_id=a.unit_id) then return false; end if;
 if action='insert' then
  if bytes is null then return true; end if; -- Storage preflight has no metadata yet.
  return bytes>0 and bytes+coalesce((select sum((f->>'size')::bigint) from jsonb_array_elements(muc_management.lesson_files(a.id)) f),0)<=5242880;
 end if;
 return action in ('read','delete');
end $$;
create or replace function public.muc_management_submission(target_assignment uuid, operation text default 'load',
 expected_revision int default null, link text default '', expected_files jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a muc_management.assignments; s muc_management.submissions; evidence jsonb;
begin
 select * into a from muc_management.assignments where id=target_assignment and state<>'cancelled'
 and (teacher_id=muc_management.authorized_teacher('monthly-task') or
 (operation='load' and muc_management.is_coordinator())) for update;
 if not found then raise insufficient_privilege; end if;
 select * into s from muc_management.submissions where assignment_id=a.id;
 evidence:=coalesce(s.files,muc_management.lesson_files(a.id));
 if operation in ('save','submit') then
  if a.state<>'open' or s.submitted_at is not null or exists(select from muc_management.unit_qualifications
   where teacher_id=a.teacher_id and unit_id=a.unit_id) then raise insufficient_privilege; end if;
  if expected_revision is distinct from coalesce(s.revision,0) then raise exception 'Draft changed. Reopen this lesson.'; end if;
  link:=btrim(link);
  if operation='submit' then
   if expected_files is distinct from evidence then raise exception 'Attachments changed. Reopen this lesson.'; end if;
   if link='' and evidence='[]' then raise exception 'Add evidence first.'; end if;
   if link<>'' and link !~ '^https://(drive\.google\.com/(file/d/|drive/(u/[0-9]+/)?folders/|open\?id=)|docs\.google\.com/(document|spreadsheets|presentation|forms|drawings)/d/)[a-zA-Z0-9_-]+([/?#&][^[:space:]\\]*)?$' then
    raise exception 'Invalid Drive link.'; end if;
   if (select sum((f->>'size')::bigint) from jsonb_array_elements(evidence) f)>5242880 then raise exception 'Files exceed 5 MB.'; end if;
   update muc_management.assignments set state='completed',revision=revision+1 where id=a.id;
  end if;
  insert into muc_management.submissions(assignment_id,drive,revision,submitted_at,submitted_by,files)
  values(a.id,link,expected_revision+1,case when operation='submit' then now() end,
   case when operation='submit' then auth.uid() end,case when operation='submit' then evidence end)
  on conflict(assignment_id) do update set drive=excluded.drive,revision=excluded.revision,
   submitted_at=excluded.submitted_at,submitted_by=excluded.submitted_by,files=excluded.files returning * into s;
 end if;
 if a.state='open' and muc_management.is_coordinator() then
  s.drive:=''; s.revision:=0; evidence:='[]';
 end if;
 return jsonb_build_object('history',coalesce((select jsonb_agg(jsonb_build_object(
  'reason',r.reason,'submitted_at',r.submitted_at,'refused_at',r.refused_at,'files',r.files,'drive',r.drive)
  order by r.revision desc) from muc_management.refusals r where r.assignment_id=a.id),'[]'),
 'submitted_at',s.submitted_at,'drive',coalesce(s.drive,''),'revision',coalesce(s.revision,0),'files',evidence,'submitted',s.submitted_at is not null);
end $$;

create or replace function public.muc_management_monthly_tasks(target_teacher uuid,task_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not muc_management.is_coordinator() and muc_management.authorized_teacher('monthly-task') is distinct from target_teacher then raise insufficient_privilege; end if;
 if target_teacher is null or task_month is null or extract(day from task_month)<>1 then raise exception 'Choose teacher and month.'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'revision',a.revision,'module',m.name,'unit',u.code,'group',u.group_code,
 'original_month',a.original_month,'current_month',a.current_month,'state',a.state,
 'revision_required',a.state='open' and exists(select from muc_management.refusals r where r.assignment_id=a.id),
 'qualified',exists(select from muc_management.unit_qualifications q where q.teacher_id=a.teacher_id and q.unit_id=a.unit_id))
 order by m.name,u.position,a.created_at)
 from muc_management.assignments a join muc_management.learning_units u on u.id=a.unit_id
 join muc_management.curriculum_versions v on v.id=u.version_id join public.muc_modules m on m.id=v.module_id
 where a.teacher_id=target_teacher and a.current_month=task_month and a.state<>'cancelled'),'[]'::jsonb);
end $$;

create or replace function public.muc_management_change_assignment(target_assignment uuid,expected_revision integer,operation text,new_month date default null)
returns void language plpgsql security definer set search_path='' as $$
declare item muc_management.assignments%rowtype;
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 select * into item from muc_management.assignments where id=target_assignment for update;
 if not found or item.state<>'open' or item.revision is distinct from expected_revision or exists(select from muc_management.refusals where assignment_id=item.id) then raise exception 'The assignment changed. Reload the list.'; end if;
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
notify pgrst,'reload schema';
commit;
