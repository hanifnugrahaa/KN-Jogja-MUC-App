begin;
alter table muc_management.assignments add column frozen boolean not null default false;
alter function public.muc_management_update_access(uuid,text,text[]) rename to muc_management_update_access_base;
revoke all on function public.muc_management_update_access_base(uuid,text,text[]) from public,anon,authenticated;
create function public.muc_management_update_access(target_teacher uuid,operation text,allowed_menus text[] default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare previous_user uuid; result jsonb;
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege;end if;
 select user_id into previous_user from muc_management.teacher_access where teacher_id=target_teacher for update;
 result:=public.muc_management_update_access_base(target_teacher,operation,allowed_menus);
 if operation='unlink' and previous_user is not null then delete from auth.sessions where user_id=previous_user;end if;
 return result;
end $$;
revoke all on function public.muc_management_update_access(uuid,text,text[]) from public,anon;
grant execute on function public.muc_management_update_access(uuid,text,text[]) to authenticated;

create function muc_management.freeze_inactive_tasks() returns trigger language plpgsql set search_path='' as $$
begin
 if old.active and not new.active then update muc_management.assignments set frozen=true,revision=revision+1 where teacher_id=new.id and state<>'cancelled' and task_completed_at is null;end if;
 return new;
end $$;
create trigger freeze_inactive_tasks after update of active on public.muc_teachers for each row execute function muc_management.freeze_inactive_tasks();
create function public.muc_management_resume_task(target_assignment uuid,reason text) returns void language plpgsql security definer set search_path='' as $$
declare a muc_management.assignments;
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege;end if;
 if reason is null or length(btrim(reason)) not between 1 and 500 then raise exception 'Reason required.';end if;
 select * into a from muc_management.assignments where id=target_assignment and frozen for update;
 if not found or not exists(select from public.muc_teachers where id=a.teacher_id and active) then raise exception 'Task unavailable.';end if;
 update muc_management.assignments set frozen=false,revision=revision+1 where id=a.id;
 insert into muc_management.assignment_history(assignment_id,actor_id,event,from_month,to_month,revision,reason) values(a.id,auth.uid(),'moved',a.current_month,a.current_month,a.revision+1,'Resumed: '||btrim(reason));
end $$;
revoke all on function public.muc_management_resume_task(uuid,text) from public,anon;
grant execute on function public.muc_management_resume_task(uuid,text) to authenticated;
create or replace function muc_management.carry_over(target uuid, as_of date default (now() at time zone 'Asia/Jakarta')::date)
returns integer language plpgsql set search_path='' as $$
declare item record; next_month date; moved int:=0; why text;
begin
 for item in select a.*,u.version_id,u.group_code from muc_management.assignments a join muc_management.learning_units u on u.id=a.unit_id join public.muc_teachers t on t.id=a.teacher_id and t.active where a.teacher_id=target and a.state<>'cancelled' and a.task_completed_at is null and not a.frozen and a.current_month<date_trunc('month',as_of)::date order by a.id for update of a loop
  select case when item.state='open' then 'Learning Pending' when cardinality(g.unassigned)>0 then 'Assignment Pending' when g.status='Awaiting Evaluation' then 'Evaluation Pending' when g.status='MUC Scheduled' then 'MUC Scheduled' when g.status='Retake MUC' then 'Retake Required' else 'MUC Pending' end into why from muc_management.groups_for(target) g where g.version_id=item.version_id and g.group_code=item.group_code;
  next_month:=(item.current_month+interval '1 month')::date;
  while next_month<=date_trunc('month',as_of)::date loop
   update muc_management.assignments set current_month=next_month,revision=revision+1 where id=item.id returning revision into item.revision;
   insert into muc_management.assignment_history(assignment_id,actor_id,event,from_month,to_month,revision,reason) values(item.id,null,'moved',(next_month-interval '1 month')::date,next_month,item.revision,coalesce(why,'Learning Pending'));
   moved:=moved+1;next_month:=(next_month+interval '1 month')::date;
  end loop;
 end loop;
 return moved;
end $$;
alter function public.muc_management_monthly_tasks(uuid,date) rename to muc_monthly_tasks_before_freeze;
revoke all on function public.muc_monthly_tasks_before_freeze(uuid,date) from public,anon,authenticated;
create function public.muc_management_monthly_tasks(target_teacher uuid,task_month date) returns jsonb language plpgsql security definer set search_path='' as $$
declare rows jsonb:=public.muc_monthly_tasks_before_freeze(target_teacher,task_month);
begin
 return coalesce((select jsonb_agg(item||case when a.frozen then jsonb_build_object('task_status','Paused') else '{}'::jsonb end order by ord) from jsonb_array_elements(rows) with ordinality r(item,ord) join muc_management.assignments a on a.id=(item->>'id')::uuid),'[]');
end $$;
revoke all on function public.muc_management_monthly_tasks(uuid,date) from public,anon;
grant execute on function public.muc_management_monthly_tasks(uuid,date) to authenticated;

create function muc_management.block_frozen_submission() returns trigger language plpgsql set search_path='' as $$
begin
 if exists(select from muc_management.assignments where id=new.assignment_id and frozen) then raise exception 'Task paused. Contact your Coordinator.';end if;
 return new;
end $$;
create trigger block_frozen_submission before insert or update on muc_management.submissions for each row execute function muc_management.block_frozen_submission();
create trigger block_frozen_edit before insert or update on muc_management.submission_edits for each row execute function muc_management.block_frozen_submission();
create function muc_management.block_frozen_booking() returns trigger language plpgsql set search_path='' as $$
begin
 if new.cancelled_at is null and (tg_op='INSERT' or new.starts is distinct from old.starts) and exists(select from muc_management.assignments a join muc_management.learning_units u on u.id=a.unit_id where a.teacher_id=new.teacher_id and a.frozen and u.version_id=new.version_id and u.group_code=new.group_code) then raise exception 'Group has paused tasks.';end if;
 return new;
end $$;
create trigger block_frozen_booking before insert or update on muc_management.muc_bookings for each row execute function muc_management.block_frozen_booking();
create function muc_management.notify_activation() returns trigger language plpgsql set search_path='' as $$
begin
 if new.user_id is not null and (tg_op='INSERT' or old.user_id is distinct from new.user_id) then perform muc_management.notify('activation:'||new.teacher_id||':'||new.user_id,null,'Teacher activated',(select name from public.muc_teachers where id=new.teacher_id),false);end if;
 return new;
end $$;
create trigger notify_activation after insert or update on muc_management.teacher_access for each row execute function muc_management.notify_activation();
notify pgrst,'reload schema';
commit;
