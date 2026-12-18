begin;
create table muc_management.muc_slots (
 starts timestamptz primary key,
 opened_by uuid not null, active boolean not null default true,
 check(extract(isodow from starts at time zone 'Asia/Jakarta')<7 and
 (starts at time zone 'Asia/Jakarta')::time in ('08:00','10:00','13:00','15:00','17:00','19:00'))
);
create table muc_management.muc_bookings (
 id uuid primary key default gen_random_uuid(),
 starts timestamptz not null references muc_management.muc_slots,
 teacher_id uuid not null references public.muc_teachers,
 version_id uuid not null references muc_management.curriculum_versions,
 group_code text not null,
 mode text not null check(mode in ('Online','Offline')),
 booked_at timestamptz not null default now(),
 booked_by uuid not null,
 request_reason text,
 requested_start timestamptz,
 decision text,
 cancelled_at timestamptz,
 cancelled_by uuid,
 cancellation_reason text
);
create unique index muc_one_slot on muc_management.muc_bookings(starts) where cancelled_at is null;
create unique index muc_one_group on muc_management.muc_bookings(teacher_id,version_id,group_code) where cancelled_at is null;
alter table muc_management.muc_slots enable row level security;
alter table muc_management.muc_bookings enable row level security;
revoke all on muc_management.muc_slots,muc_management.muc_bookings from public,anon,authenticated;

create function muc_management.groups_for(t uuid)
returns table(version_id uuid, module text, group_code text, missing text[], unassigned text[], passed boolean, booking uuid, starts timestamptz, status text)
language sql stable set search_path='' as $$
 with groups as (
 select u.version_id,m.name,u.group_code,
 array_agg(u.code order by u.position) filter(where s.submitted_at is null and q.unit_id is null) missing,
 array_agg(u.code order by u.position) filter(where a.id is null and q.unit_id is null) unassigned,
 bool_and(q.unit_id is not null) passed
 from muc_management.learning_units u
 join muc_management.curriculum_versions v on v.id=u.version_id
 join public.muc_modules m on m.id=v.module_id
 left join muc_management.assignments a on a.teacher_id=t and a.unit_id=u.id and a.state<>'cancelled'
 left join muc_management.submissions s on s.assignment_id=a.id and a.state='completed'
 left join muc_management.unit_qualifications q on q.teacher_id=t and q.unit_id=u.id
 where u.group_code is not null
 group by u.version_id,m.name,u.group_code having count(a.id)>0 or count(q.unit_id)>0
 )
 select g.version_id,g.name,g.group_code,coalesce(g.missing,'{}'),coalesce(g.unassigned,'{}'),g.passed,b.id,b.starts,
 case when g.passed then 'Pass'
 when b.starts+interval '2 hours 1 minute'<=now() then 'Awaiting Evaluation'
 when b.id is not null then 'MUC Scheduled'
 when g.missing is not null then 'Waiting for Group' else 'Ready to MUC' end
 from groups g left join muc_management.muc_bookings b on b.teacher_id=t and b.version_id=g.version_id
 and b.group_code=g.group_code and b.cancelled_at is null
$$;

create function public.muc_agenda() returns jsonb language plpgsql security definer set search_path='' as $$
declare t uuid:=muc_management.authorized_teacher('schedule'); admin boolean:=muc_management.is_coordinator();
begin
 if not admin and t is null then raise insufficient_privilege; end if;
 return jsonb_build_object(
 'groups',coalesce((select jsonb_agg(to_jsonb(g) order by module,group_code) from muc_management.groups_for(t) g),'[]'),
 'available',coalesce((select jsonb_agg(s.starts order by s.starts) from muc_management.muc_slots s where s.active and s.starts>now()
 and not exists(select from muc_management.muc_bookings b where b.starts=s.starts and cancelled_at is null)),'[]'),
 'bookings',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'starts',b.starts,'mode',b.mode,'teacher',p.name,
 'module',m.name,'group_code',b.group_code,'request',case when b.starts>now() then b.request_reason end,
 'destination',b.requested_start,'decision',b.decision,'can_change',b.starts>b.booked_at+interval '2 hours' and b.starts>=now()+interval '2 hours',
 'status',case when b.starts+interval '2 hours 1 minute'<=now() then 'Awaiting Evaluation' else 'MUC Scheduled' end) order by b.starts)
 from muc_management.muc_bookings b join public.muc_teachers p on p.id=b.teacher_id
 join muc_management.curriculum_versions v on v.id=b.version_id join public.muc_modules m on m.id=v.module_id
 where (admin or b.teacher_id=t) and b.cancelled_at is null),'[]'));
end $$;

create function public.muc_schedule_action(operation text, slot_time timestamptz default null, curriculum uuid default null,
 lesson_group text default null, session_mode text default null, booking_id uuid default null, reason text default null)
returns void language plpgsql security definer set search_path='' as $$
declare t uuid:=muc_management.authorized_teacher('schedule'); admin boolean:=muc_management.is_coordinator();
 b muc_management.muc_bookings; g record;
begin
 if not admin and t is null then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtext('management-muc'));
 if operation in ('open','close') then
  if not admin then raise insufficient_privilege; end if;
  if slot_time is null or slot_time<=clock_timestamp() then raise exception 'Choose a future slot.'; end if;
  if operation='open' then
   insert into muc_management.muc_slots(starts,opened_by) values(slot_time,auth.uid()) on conflict(starts) do update set active=true,opened_by=auth.uid();
  else
   if exists(select from muc_management.muc_bookings where starts=slot_time and cancelled_at is null) then raise exception 'Slot already booked.'; end if;
   update muc_management.muc_slots set active=false where starts=slot_time;
  end if;
  return;
 end if;
 if operation='book' then
  if t is null then raise insufficient_privilege; end if;
  select * into g from muc_management.groups_for(t) where version_id=curriculum and group_code=lesson_group;
  if not found or g.status<>'Ready to MUC' then raise exception 'This group is not ready for booking.'; end if;
  if not exists(select from public.muc_modules m join muc_management.curriculum_versions v on v.module_id=m.id
   where v.id=curriculum and m.active) then raise exception 'Module inactive.'; end if;
  if not exists(select from muc_management.muc_slots where starts=slot_time and active and starts>clock_timestamp()) then raise exception 'Slot unavailable.'; end if;
  insert into muc_management.muc_bookings(starts,teacher_id,version_id,group_code,mode,booked_by)
   values(slot_time,t,curriculum,lesson_group,session_mode,auth.uid());
  return;
 end if;
 select * into b from muc_management.muc_bookings where id=booking_id and cancelled_at is null and (admin or teacher_id=t) for update;
 if not found then raise insufficient_privilege; end if;
 if operation in ('request','cancel') and (reason is null or reason !~ '[^[:space:]]' or length(reason)>500) then raise exception 'Choose a reason.'; end if;
 if operation='request' then
  if t is distinct from b.teacher_id or b.request_reason is not null or b.starts<=b.booked_at+interval '2 hours'
    or b.starts<clock_timestamp()+interval '2 hours' then raise exception 'Changes unavailable.'; end if;
  if slot_time is not null and not exists(select from muc_management.muc_slots s where s.starts=slot_time and s.active and s.starts>now()
    and not exists(select from muc_management.muc_bookings where starts=s.starts and cancelled_at is null)) then raise exception 'Slot unavailable.'; end if;
  update muc_management.muc_bookings set request_reason=reason,requested_start=slot_time,decision=null where id=b.id;
  return;
 end if;
 if not admin then raise insufficient_privilege; end if;
 if operation in ('approve','decline') and (b.request_reason is null or b.starts<=now()) then raise exception 'No active request.'; end if;
 if operation='decline' then
  update muc_management.muc_bookings set decision='Request declined',request_reason=null,requested_start=null where id=b.id;
 elsif operation='approve' and b.requested_start is not null then
  if not exists(select from muc_management.muc_slots where starts=b.requested_start and active and starts>now()) then raise exception 'Slot unavailable.'; end if;
  update muc_management.muc_bookings set starts=b.requested_start,decision='Rescheduled',request_reason=null,requested_start=null where id=b.id;
 elsif operation in ('cancel','approve') then
  update muc_management.muc_bookings set cancelled_at=now(),cancelled_by=auth.uid(),
   cancellation_reason=case when operation='approve' then b.request_reason else reason end where id=b.id;
 else raise exception 'Invalid operation.'; end if;
end $$;

create function muc_management.cancel_refused_booking() returns trigger language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtext('management-muc'));
 update muc_management.muc_bookings b set cancelled_at=now(),cancelled_by=auth.uid(),cancellation_reason='Submission refused'
 from muc_management.assignments a join muc_management.learning_units u on u.id=a.unit_id
 where a.id=new.assignment_id and b.teacher_id=a.teacher_id and b.version_id=u.version_id and b.group_code=u.group_code
 and b.starts>now() and b.cancelled_at is null;
 return new;
end $$;
create trigger cancel_refused_booking after insert on muc_management.refusals
 for each row execute function muc_management.cancel_refused_booking();
revoke all on function public.muc_agenda(),public.muc_schedule_action(text,timestamptz,uuid,text,text,uuid,text) from public,anon;
grant execute on function public.muc_agenda(),public.muc_schedule_action(text,timestamptz,uuid,text,text,uuid,text) to authenticated;

create or replace function public.muc_management_monthly_tasks(target_teacher uuid,task_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not muc_management.is_coordinator() and muc_management.authorized_teacher('monthly-task') is distinct from target_teacher then raise insufficient_privilege; end if;
 if target_teacher is null or task_month is null or extract(day from task_month)<>1 then raise exception 'Choose teacher and month.'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'revision',a.revision,'module',m.name,'unit',u.code,'group',u.group_code,
 'original_month',a.original_month,'current_month',a.current_month,'state',a.state,'version_id',u.version_id,'booking_start',g.starts,
 'muc_status',case when u.group_code is null then 'Not Required'
 when exists(select from muc_management.unit_qualifications q where q.teacher_id=a.teacher_id and q.unit_id=a.unit_id) then 'Pass'
 when a.state='open' then 'Not Yet' else g.status end,
 'revision_required',a.state='open' and exists(select from muc_management.refusals r where r.assignment_id=a.id),
 'qualified',exists(select from muc_management.unit_qualifications q where q.teacher_id=a.teacher_id and q.unit_id=a.unit_id))
 order by m.name,u.position,a.created_at)
 from muc_management.assignments a join muc_management.learning_units u on u.id=a.unit_id
 join muc_management.curriculum_versions v on v.id=u.version_id join public.muc_modules m on m.id=v.module_id
 left join muc_management.groups_for(target_teacher) g on g.version_id=u.version_id and g.group_code=u.group_code
 where a.teacher_id=target_teacher and a.current_month=task_month and a.state<>'cancelled'),'[]'::jsonb);
end $$;

notify pgrst,'reload schema';
commit;
