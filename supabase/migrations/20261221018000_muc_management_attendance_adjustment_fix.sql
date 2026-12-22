begin;
create or replace function public.muc_management_attendance_action(target uuid,teacher uuid,activity_kind text,operation text,reason text,arrival timestamptz default null,departure timestamptz default null)
returns void language plpgsql security definer set search_path='' as $$
declare row_data record;
begin
 if reason is null or length(btrim(reason)) not between 1 and 1500 then raise exception 'Reason required.';end if;
 perform pg_advisory_xact_lock(hashtext('management-recap'));
 select * into row_data from muc_management.attendance_credits c where c.id=target and c.teacher_id=$2 and c.kind=activity_kind;
 if not found then raise exception 'Activity unavailable.';end if;
 if operation='request' then
  if muc_management.authorized_teacher('activity-recap') is distinct from $2 then raise insufficient_privilege;end if;
  insert into muc_management.attendance_requests(activity_id,teacher_id,kind,reason) values(target,$2,activity_kind,btrim(reason));return;
 end if;
 if not muc_management.is_coordinator() then raise insufficient_privilege;end if;
 if exists(select from muc_management.recap_periods where month=date_trunc('month',row_data.activity_date)::date and status='Finalized') then raise exception 'Reopen the finalized period first.';end if;
 if operation='adjust' then
  if arrival is null or departure is null or departure<arrival or departure>now() or departure<=row_data.starts or arrival>=row_data.ends then raise exception 'Enter valid attendance times.';end if;
  if exists(select from muc_management.attendance_credits c where c.teacher_id=$2 and (c.id,c.kind)<>(target,activity_kind) and c.credit_status in ('Verified','Adjusted') and greatest(c.starts,c.effective_in)<least(row_data.ends,departure) and least(c.ends,c.effective_out)>greatest(row_data.starts,arrival)) then raise exception 'Attendance overlaps another activity.';end if;
 elsif operation<>'invalidate' then raise exception 'Unknown operation.';end if;
 insert into muc_management.attendance_adjustments(activity_id,teacher_id,kind,checked_in,checked_out,status,reason,actor_id)
 values(target,$2,activity_kind,arrival,departure,case when operation='adjust' then 'Adjusted' else 'Invalidated' end,btrim(reason),auth.uid());
 update muc_management.attendance_requests r set resolved_at=now() where r.activity_id=target and r.teacher_id=$2 and r.kind=activity_kind and r.resolved_at is null;
end $$;
notify pgrst,'reload schema';
commit;
