begin;

-- Existing state represents submitted learning evidence. Task completion is independent.
alter table muc_management.assignment_history add column reason text;
alter table muc_management.assignment_history alter column actor_id drop not null;
alter table muc_management.assignments add column task_completed_at timestamptz;

create function muc_management.sync_task_completion() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_table_name='submissions' then
  update muc_management.assignments a set task_completed_at=case when u.group_code is null then new.submitted_at else a.task_completed_at end
   from muc_management.learning_units u where a.id=new.assignment_id and a.unit_id=u.id;
 elsif tg_op='INSERT' then
  update muc_management.assignments set task_completed_at=new.granted_at where teacher_id=new.teacher_id and unit_id=new.unit_id and state<>'cancelled';
 else
  update muc_management.assignments set task_completed_at=null where teacher_id=old.teacher_id and unit_id=old.unit_id and state<>'cancelled';
 end if;
 return null;
end $$;
create trigger management_submission_completion after insert or update on muc_management.submissions
 for each row execute function muc_management.sync_task_completion();
create trigger management_qualification_completion after insert or delete on muc_management.unit_qualifications
 for each row execute function muc_management.sync_task_completion();
update muc_management.assignments a set task_completed_at=q.granted_at
 from muc_management.unit_qualifications q where q.unit_id=a.unit_id and q.teacher_id=a.teacher_id;
update muc_management.assignments a set task_completed_at=s.submitted_at
 from muc_management.learning_units u,muc_management.submissions s
 where u.id=a.unit_id and u.group_code is null and s.assignment_id=a.id and a.task_completed_at is null;

create function muc_management.learning_status(target uuid) returns text language sql stable set search_path='' as $$
 select case when s.submitted_at is not null then 'Complete'
  when q.unit_id is not null then 'Recognized'
  when exists(select from muc_management.refusals r where r.assignment_id=a.id) then 'Revision Required'
  when s.assignment_id is not null or exists(select from storage.objects o where o.bucket_id='lesson-evidence' and o.name like a.id::text||'/%') then 'In Progress'
  else 'Not Started' end
 from muc_management.assignments a left join muc_management.submissions s on s.assignment_id=a.id
 left join muc_management.unit_qualifications q on q.teacher_id=a.teacher_id and q.unit_id=a.unit_id where a.id=target
$$;

create function muc_management.carry_over(target uuid, as_of date default (now() at time zone 'Asia/Jakarta')::date)
returns integer language plpgsql set search_path='' as $$
declare item record; next_month date; moved int:=0; why text;
begin
 for item in select a.*,u.version_id,u.group_code from muc_management.assignments a
 join muc_management.learning_units u on u.id=a.unit_id join public.muc_teachers t on t.id=a.teacher_id and t.active
 where a.teacher_id=target and a.state<>'cancelled' and a.task_completed_at is null
 and a.current_month<date_trunc('month',as_of)::date order by a.id for update of a loop
  select case when item.state='open' then 'Learning Pending' when cardinality(g.unassigned)>0 then 'Assignment Pending'
   when g.status='Awaiting Evaluation' then 'Evaluation Pending' when g.status='MUC Scheduled' then 'MUC Scheduled'
   when g.status='Retake MUC' then 'Retake Required' else 'MUC Pending' end into why
   from muc_management.groups_for(target) g where g.version_id=item.version_id and g.group_code=item.group_code;
  next_month:=(item.current_month+interval '1 month')::date;
  while next_month<=date_trunc('month',as_of)::date loop
   update muc_management.assignments set current_month=next_month,revision=revision+1 where id=item.id returning revision into item.revision;
   insert into muc_management.assignment_history(assignment_id,actor_id,event,from_month,to_month,revision,reason)
   values(item.id,null,'moved',(next_month-interval '1 month')::date,next_month,item.revision,coalesce(why,'Learning Pending'));
   moved:=moved+1; next_month:=(next_month+interval '1 month')::date;
  end loop;
 end loop;
 return moved;
end $$;

alter function public.muc_management_monthly_tasks(uuid,date) rename to muc_management_monthly_tasks_base;
revoke all on function public.muc_management_monthly_tasks_base(uuid,date) from public,anon,authenticated;
create function public.muc_management_monthly_tasks(target_teacher uuid,task_month date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if target_teacher is null or task_month is null then raise exception 'Choose teacher and month.'; end if;
 if not muc_management.is_coordinator() and muc_management.authorized_teacher('monthly-task') is distinct from target_teacher then raise insufficient_privilege; end if;
 -- Catch up only when reading the current or future period. Historical inspection is read-only.
 if task_month>=date_trunc('month',now() at time zone 'Asia/Jakarta')::date then perform muc_management.carry_over(target_teacher); end if;
 result:=public.muc_management_monthly_tasks_base(target_teacher,task_month);
 return coalesce((select jsonb_agg(item||jsonb_build_object('learning_status',muc_management.learning_status(a.id),
 'task_status',case when a.task_completed_at is not null then 'Completed' else 'Open' end,'task_completed_at',a.task_completed_at,
 'carry_over_reason',(select h.reason from muc_management.assignment_history h where h.assignment_id=a.id and h.reason is not null order by h.revision desc limit 1)) order by ord)
 from jsonb_array_elements(result) with ordinality r(item,ord) join muc_management.assignments a on a.id=(item->>'id')::uuid),'[]'::jsonb);
end $$;
revoke all on function public.muc_management_monthly_tasks(uuid,date) from public,anon;
grant execute on function public.muc_management_monthly_tasks(uuid,date) to authenticated;

alter function public.muc_management_learning_catalog(uuid) rename to muc_management_learning_catalog_base;
revoke all on function public.muc_management_learning_catalog_base(uuid) from public,anon,authenticated;
create function public.muc_management_learning_catalog(target_teacher uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb:=public.muc_management_learning_catalog_base(target_teacher);
begin
 return coalesce((select jsonb_agg(m||jsonb_build_object('units',coalesce((select jsonb_agg(u||jsonb_build_object(
 'learning_status',case when u->>'assignment_id' is not null then muc_management.learning_status((u->>'assignment_id')::uuid)
 when (u->>'qualified')::boolean then 'Recognized' else 'Not Assigned' end) order by uord)
 from jsonb_array_elements(m->'units') with ordinality r(u,uord)),'[]'::jsonb)) order by mord)
 from jsonb_array_elements(result) with ordinality m(m,mord)),'[]'::jsonb);
end $$;
revoke all on function public.muc_management_learning_catalog(uuid) from public,anon;
grant execute on function public.muc_management_learning_catalog(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
