begin;
alter table muc_management.muc_bookings
 add column checked_in timestamptz,
 add column checked_out timestamptz,
 add column evaluated_at timestamptz,
 add constraint attendance_order check(checked_out is null or (checked_in is not null and checked_out>=checked_in));
drop index muc_management.muc_one_group;
create unique index muc_one_group on muc_management.muc_bookings(teacher_id,version_id,group_code)
 where cancelled_at is null and evaluated_at is null;

create table muc_management.evaluations (
 booking_id uuid primary key references muc_management.muc_bookings,
 actor uuid not null,
 revision int not null,
 details jsonb not null,
 score int check(score between 20 and 100)
);
alter table muc_management.evaluations enable row level security;
revoke all on muc_management.evaluations from public,anon,authenticated;

create function public.muc_evaluate(target uuid, operation text default 'open', expected_revision int default null,
 assessed text default '', ratings jsonb default '{}', notes text default '')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 b muc_management.muc_bookings; e muc_management.evaluations; data jsonb; choices text[];
 weights constant jsonb:='{"preparation":10,"opening":10,"technical":20,"delivery":20,"communication":10,"interaction":15,"management":10,"closing":5}';
 points int; final boolean:=operation in ('save','finish');
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtext('management-muc'));
 select * into b from muc_management.muc_bookings where id=target and cancelled_at is null for update;
 if not found then raise exception 'Booking unavailable.'; end if;
 if operation='checkout' then
  if b.checked_in is null or b.checked_out is not null then raise exception 'No active check-in.'; end if;
  update muc_management.muc_bookings set checked_out=clock_timestamp() where id=target;
  return '{}';
 end if;
 if b.evaluated_at is not null then raise exception 'Evaluation already saved.'; end if;
 if operation='checkin' then
  if b.checked_in is not null or now()<b.starts-interval '15 minutes' or now()>=b.starts+interval '2 hours' then
   raise exception 'Check-in unavailable.'; end if;
  update muc_management.muc_bookings set checked_in=clock_timestamp(),request_reason=null,requested_start=null where id=target;
  return '{}';
 end if;
 if b.checked_in is null then raise exception 'Check in before evaluating.'; end if;
 select * into e from muc_management.evaluations where booking_id=target;
 select array_agg(u.code order by u.position) into choices from muc_management.learning_units u
 where u.version_id=b.version_id and u.group_code=b.group_code;
 select jsonb_build_object('candidate',t.name,'topic',m.name,'lesson',b.group_code,'evaluator',public.muc_management_identity()->>'name',
 'date',(b.starts at time zone 'Asia/Jakarta')::date,'branch','Yogyakarta','override','automatic',
 'ratings',coalesce(e.details->'ratings','{}'),'notes',coalesce(e.details->>'notes',''),'assessed',coalesce(e.details->>'assessed',''),
 'mode',b.mode) into data from public.muc_teachers t,muc_management.curriculum_versions v join public.muc_modules m on m.id=v.module_id
 where t.id=b.teacher_id and v.id=b.version_id;
 if operation='open' then
  return jsonb_build_object('details',data,'choices',choices,'revision',coalesce(e.revision,0),'checked_out',b.checked_out is not null);
 end if;
 if operation is null or operation not in ('draft','save','finish') or expected_revision is distinct from coalesce(e.revision,0)
  or (operation='finish' and b.checked_out is not null) then raise exception 'Session changed. Reopen the evaluation.'; end if;
 if notes is null or length(notes)>4000 or assessed is null or choices is null
  or ((final or assessed<>'') and not assessed=any(choices)) then raise exception 'Invalid lesson or notes.'; end if;
 if jsonb_typeof(ratings) is distinct from 'object' or exists(
  select from jsonb_each(ratings) r where not weights ? r.key or r.value::text !~ '^[1-5]$'
 ) then raise exception 'Invalid rubric.'; end if;
 if final then
  if (select count(*) from jsonb_object_keys(ratings))<>8 then raise exception 'Complete all eight ratings.'; end if;
  if not exists(select from muc_management.groups_for(b.teacher_id) g where g.booking=target and not g.passed and cardinality(g.missing)=0) then
   raise exception 'Check group submissions before saving.'; end if;
  select sum(value::int*(weights->>key)::int/5) into points from jsonb_each_text(ratings);
 end if;
 data:=data||jsonb_build_object('ratings',ratings,'notes',notes,'assessed',assessed);
 insert into muc_management.evaluations values(target,auth.uid(),expected_revision+1,data,points)
 on conflict(booking_id) do update set revision=excluded.revision,details=excluded.details,score=excluded.score,actor=excluded.actor;
 if final then
  update muc_management.muc_bookings set evaluated_at=clock_timestamp(),
   checked_out=case when operation='finish' then clock_timestamp() else checked_out end where id=target;
  if points>=60 then
   insert into muc_management.unit_qualifications(teacher_id,unit_id)
    select b.teacher_id,id from muc_management.learning_units where version_id=b.version_id and group_code=b.group_code
    on conflict do nothing;
  end if;
 end if;
 return jsonb_build_object('revision',expected_revision+1,'score',points);
end $$;

create function public.muc_evaluation_history() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare t uuid:=muc_management.authorized_teacher('my-evaluations'); admin boolean:=muc_management.is_coordinator();
begin
 if not admin and t is null then raise insufficient_privilege; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'version',b.version_id,'details',e.details,'score',e.score,
 'can_retake',g.status='Retake MUC' and not exists(select from muc_management.muc_bookings later
 where later.teacher_id=b.teacher_id and later.version_id=b.version_id and later.group_code=b.group_code
 and later.evaluated_at is not null and later.starts>b.starts)) order by b.starts desc)
 from muc_management.evaluations e join muc_management.muc_bookings b on b.id=e.booking_id
 left join lateral muc_management.groups_for(b.teacher_id) g on g.version_id=b.version_id and g.group_code=b.group_code
 where e.score is not null and b.evaluated_at is not null and (admin or b.teacher_id=t)),'[]');
end $$;
revoke all on function public.muc_evaluate(uuid,text,int,text,jsonb,text), public.muc_evaluation_history() from public,anon;
grant execute on function public.muc_evaluate(uuid,text,int,text,jsonb,text), public.muc_evaluation_history() to authenticated;

create or replace function muc_management.groups_for(t uuid)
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
 when b.checked_out is not null or b.starts+interval '2 hours 1 minute'<=now() then 'Awaiting Evaluation'
 when b.id is not null then 'MUC Scheduled'
 when g.missing is not null then 'Waiting for Group' when exists(select from muc_management.muc_bookings past where past.teacher_id=t and past.version_id=g.version_id
 and past.group_code=g.group_code and past.evaluated_at is not null) then 'Retake MUC' else 'Ready to MUC' end
 from groups g left join muc_management.muc_bookings b on b.teacher_id=t and b.version_id=g.version_id
 and b.group_code=g.group_code and b.cancelled_at is null and b.evaluated_at is null
$$;

create or replace function public.muc_agenda() returns jsonb language plpgsql security definer set search_path='' as $$
declare t uuid:=muc_management.authorized_teacher('schedule'); admin boolean:=muc_management.is_coordinator();
begin
 if not admin and t is null then raise insufficient_privilege; end if;
 return jsonb_build_object(
 'groups',coalesce((select jsonb_agg(to_jsonb(g) order by module,group_code) from muc_management.groups_for(t) g),'[]'),
 'available',coalesce((select jsonb_agg(s.starts order by s.starts) from muc_management.muc_slots s where s.active and s.starts>now()
 and not exists(select from muc_management.muc_bookings b where b.starts=s.starts and cancelled_at is null)),'[]'),
 'bookings',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'starts',b.starts,'mode',b.mode,'teacher',p.name,
 'calendar',case when c.failure is not null then 'Retrying' when c.sent_at is not null then 'Synced' when c.id is null then 'Not connected' else 'Pending' end,
 'meet',c.meet,'calendar_url',c.calendar_url,'module',m.name,'group_code',b.group_code,'request',case when b.starts>now() then b.request_reason end,
 'destination',b.requested_start,'decision',b.decision,'can_change',b.starts>b.booked_at+interval '2 hours' and b.starts>=now()+interval '2 hours',
 'checked_in',b.checked_in is not null,'checked_out',b.checked_out is not null,'saved',b.evaluated_at is not null,
 'can_check_in',now()>=b.starts-interval '15 minutes' and now()<b.starts+interval '2 hours',
 'draft',admin and exists(select from muc_management.evaluations e where e.booking_id=b.id and e.score is null),
 'status',case when b.evaluated_at is not null then 'Evaluation saved' when b.checked_out is not null or b.starts+interval '2 hours 1 minute'<=now() then 'Awaiting Evaluation' else 'MUC Scheduled' end) order by b.starts)
 from muc_management.muc_bookings b join public.muc_teachers p on p.id=b.teacher_id
 join muc_management.curriculum_versions v on v.id=b.version_id join public.muc_modules m on m.id=v.module_id
 left join lateral (select * from muc_management.calendar_changes where booking=b.id order by id desc limit 1) c on true
 where (admin or b.teacher_id=t) and b.cancelled_at is null and (b.evaluated_at is null or (admin and b.checked_out is null))),'[]'));
end $$;

create or replace function public.muc_schedule_action(operation text, slot_time timestamptz default null, curriculum uuid default null,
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
  if not found or g.status not in ('Ready to MUC','Retake MUC') then raise exception 'This group is not ready for booking.'; end if;
  if not exists(select from public.muc_modules m join muc_management.curriculum_versions v on v.module_id=m.id
   where v.id=curriculum and m.active) then raise exception 'Module inactive.'; end if;
  if not exists(select from muc_management.muc_slots where starts=slot_time and active and starts>clock_timestamp()) then raise exception 'Slot unavailable.'; end if;
  insert into muc_management.muc_bookings(starts,teacher_id,version_id,group_code,mode,booked_by)
   values(slot_time,t,curriculum,lesson_group,session_mode,auth.uid());
  return;
 end if;
 select * into b from muc_management.muc_bookings where id=booking_id and checked_in is null and evaluated_at is null and cancelled_at is null and (admin or teacher_id=t) for update;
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

create or replace function muc_management.cancel_refused_booking() returns trigger language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtext('management-muc'));
 if exists(select from muc_management.assignments a join muc_management.unit_qualifications q
  on q.teacher_id=a.teacher_id and q.unit_id=a.unit_id where a.id=new.assignment_id) then
  raise exception 'Lesson unavailable or locked.';
 end if;
 update muc_management.muc_bookings b set cancelled_at=now(),cancelled_by=auth.uid(),cancellation_reason='Submission refused'
 from muc_management.assignments a join muc_management.learning_units u on u.id=a.unit_id
 where a.id=new.assignment_id and b.teacher_id=a.teacher_id and b.version_id=u.version_id and b.group_code=u.group_code
 and b.checked_in is null and b.evaluated_at is null and b.starts>now() and b.cancelled_at is null;
 return new;
end $$;
notify pgrst,'reload schema';
commit;
