create table public.muc_schedule_editors(user_id uuid primary key references auth.users(id) on delete cascade);
create table public.muc_schedule_slots (
 id uuid primary key default gen_random_uuid(), revision uuid not null default gen_random_uuid(),
 slot_date date not null, start_minute integer not null check(start_minute>=540 and start_minute%15=0),
 end_minute integer not null check(end_minute<=1140 and end_minute%15=0 and end_minute>start_minute),
 kinds text[] not null check(cardinality(kinds)>0 and kinds <@ array['MUC','Training','Self Learning']),
 supervisor_id uuid references public.muc_teachers(id), status text not null default 'open' check(status in ('open','completed','cancelled')),
 created_at timestamptz not null default now(),
 exclude using gist(slot_date with =, int4range(start_minute,end_minute) with &&) where(status<>'cancelled')
);
create table public.muc_schedule_bookings (
 id uuid primary key default gen_random_uuid(), slot_id uuid not null references public.muc_schedule_slots(id),
 teacher_id uuid not null references public.muc_teachers(id), teacher_name text not null,
 module_id uuid not null references public.muc_modules(id), module_name text not null,
 kind text not null check(kind in ('MUC','Training','Self Learning')), lesson text not null check(length(btrim(lesson)) between 1 and 120),
 state text not null default 'scheduled' check(state in ('scheduled','cancellation_requested','cancelled','completed')),
 cancellation_reason text not null default '', decision_reason text not null default '',
 requested_at timestamptz, decided_at timestamptz, decided_by uuid references auth.users(id),
 created_by uuid not null references auth.users(id), created_at timestamptz not null default now(),
 revision uuid not null default gen_random_uuid()
);
create unique index muc_schedule_one_teacher on public.muc_schedule_bookings(slot_id,teacher_id) where state<>'cancelled';
create index muc_schedule_pending on public.muc_schedule_bookings(requested_at) where state='cancellation_requested';
create table public.muc_schedule_audit (
 id bigint generated always as identity primary key, actor uuid references auth.users(id),
 action text not null, slot_id uuid references public.muc_schedule_slots(id), booking_id uuid references public.muc_schedule_bookings(id),
 details jsonb not null default '{}', created_at timestamptz not null default now()
);
alter table public.muc_schedule_editors enable row level security;
alter table public.muc_schedule_slots enable row level security;
alter table public.muc_schedule_bookings enable row level security;
alter table public.muc_schedule_audit enable row level security;
revoke all on public.muc_schedule_editors,public.muc_schedule_slots,public.muc_schedule_bookings,public.muc_schedule_audit from public,anon,authenticated;

create function public.muc_schedule_identity() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('coordinator',coalesce(public.muc_is_trainer(),false),'editor',auth.uid() is not null and exists(select from public.muc_schedule_editors where user_id=auth.uid()));
$$;
revoke all on function public.muc_schedule_identity() from public,anon;
grant execute on function public.muc_schedule_identity() to authenticated;

-- Public payload contains only the timetable, never cancellation reasons, emails or auth IDs.
create function public.muc_schedule_view(from_date date,to_date date) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if from_date is null or to_date is null or to_date<from_date or to_date-from_date>62 then raise exception 'Choose a range of at most 63 days.'; end if;
 return jsonb_build_object('slots',coalesce((select jsonb_agg(jsonb_build_object(
  'id',s.id,'revision',s.revision,'date',s.slot_date,'start',s.start_minute,'end',s.end_minute,'kinds',s.kinds,
  'supervisor_id',s.supervisor_id,'supervisor',(select name from public.muc_teachers where id=s.supervisor_id),'status',s.status,
  'bookings',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'revision',b.revision,'teacher_id',b.teacher_id,'teacher',b.teacher_name,
   'module',b.module_name,'kind',b.kind,'lesson',b.lesson,'state',b.state) order by b.created_at) from public.muc_schedule_bookings b where b.slot_id=s.id and b.state<>'cancelled'),'[]'::jsonb)
 ) order by s.slot_date,s.start_minute) from public.muc_schedule_slots s where s.slot_date between from_date and to_date and s.status<>'cancelled'),'[]'::jsonb));
end $$;
revoke all on function public.muc_schedule_view(date,date) from public;
grant execute on function public.muc_schedule_view(date,date) to anon,authenticated;

create function public.muc_schedule_catalog() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.muc_is_trainer() and not exists(select from public.muc_schedule_editors where user_id=auth.uid()) then raise insufficient_privilege; end if;
 return jsonb_build_object('teachers',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name),'[]') from public.muc_teachers where active),
 'modules',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'age',age_range,'track',track) order by name),'[]') from public.muc_modules where active));
end $$;
revoke all on function public.muc_schedule_catalog() from public,anon;
grant execute on function public.muc_schedule_catalog() to authenticated;

create function public.muc_schedule_save_slot(details jsonb,slot_id uuid default null,expected_revision uuid default null) returns uuid
language plpgsql security definer set search_path='' as $$
declare s public.muc_schedule_slots; d date:=(details->>'date')::date; starts integer:=(details->>'start')::integer; ends integer:=(details->>'end')::integer;
 supervisor uuid:=nullif(details->>'supervisor_id','')::uuid; kinds text[]; sid uuid;
begin
 if not public.muc_is_trainer() then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtext('muc-booking-schedule'));
 select array_agg(value) into kinds from jsonb_array_elements_text(details->'kinds');
 if d is null or starts is null or ends is null or kinds is null then raise exception 'Date, time and activities are required.'; end if;
 if (d::timestamp+make_interval(mins=>starts)) at time zone 'Asia/Jakarta' <= now() then raise exception 'Choose a future time slot.'; end if;
 if supervisor is not null and not exists(select from public.muc_teachers where id=supervisor and active) then raise exception 'Choose an active supervisor.'; end if;
 if slot_id is null then
  insert into public.muc_schedule_slots(slot_date,start_minute,end_minute,kinds,supervisor_id) values(d,starts,ends,kinds,supervisor) returning id into sid;
 else
  select * into s from public.muc_schedule_slots where id=slot_id for update;
  if not found or s.revision is distinct from expected_revision then raise exception 'This slot changed. Reopen it and try again.'; end if;
  if s.status<>'open' then raise exception 'This slot is closed.'; end if;
  if exists(select from public.muc_schedule_bookings where muc_schedule_bookings.slot_id=s.id and state<>'cancelled') then raise exception 'A booked slot cannot be moved. Resolve its bookings first.'; end if;
  update public.muc_schedule_slots set slot_date=d,start_minute=starts,end_minute=ends,kinds=kinds,supervisor_id=supervisor,revision=gen_random_uuid() where id=s.id;
  sid:=s.id;
 end if;
 insert into public.muc_schedule_audit(actor,action,slot_id,details) values(auth.uid(),'save_slot',sid,details);
 return sid;
end $$;

create function public.muc_schedule_book(slot_id uuid,teacher_id uuid,module_id uuid,activity text,lesson_text text) returns uuid
language plpgsql security definer set search_path='' as $$
declare s public.muc_schedule_slots; teacher public.muc_teachers; module public.muc_modules; bid uuid;
begin
 if not public.muc_is_trainer() and not exists(select from public.muc_schedule_editors where user_id=auth.uid()) then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtext('muc-booking-schedule'));
 select * into s from public.muc_schedule_slots where id=slot_id for update;
 if not found or s.status<>'open' then raise exception 'This slot is no longer available.'; end if;
 if (s.slot_date::timestamp+make_interval(mins=>s.start_minute)) at time zone 'Asia/Jakarta' <= now() then raise exception 'This slot has already started.'; end if;
 if activity is null or not(activity=any(s.kinds)) then raise exception 'Choose an activity allowed in this slot.'; end if;
 if lesson_text is null or length(btrim(lesson_text)) not between 1 and 120 then raise exception 'Enter the lesson or lesson range.'; end if;
 if (select count(*) from public.muc_schedule_bookings b where b.slot_id=s.id and state<>'cancelled')>=2 then raise exception 'This slot is full. Choose another slot.'; end if;
 select * into teacher from public.muc_teachers where id=teacher_id and active;
 if not found then raise exception 'Choose an active teacher.'; end if;
 select * into module from public.muc_modules where id=module_id and active;
 if not found then raise exception 'Choose an active module.'; end if;
 if teacher.id=s.supervisor_id then raise exception 'The supervisor cannot also book as a participant.'; end if;
 if exists(select from public.muc_schedule_bookings b join public.muc_schedule_slots x on x.id=b.slot_id
   where b.teacher_id=teacher.id and b.state<>'cancelled' and x.status<>'cancelled' and x.slot_date=s.slot_date and x.start_minute<s.end_minute and s.start_minute<x.end_minute)
  or exists(select from public.muc_sessions x where (x.teacher_id=teacher.id or x.facilitator_id=teacher.id) and x.session_date=s.slot_date and x.state not in ('cancelled','no_show') and x.start_minute<s.end_minute and s.start_minute<x.end_minute)
  or exists(select from public.muc_weekly_classes w where w.teacher_id=teacher.id and w.weekday=extract(isodow from s.slot_date) and w.start_minute<s.end_minute and s.start_minute<w.end_minute
   and not exists(select from public.muc_sessions x where x.schedule_id=w.id and x.session_date=s.slot_date))
 then raise exception 'This teacher already has a class or booking at this time.'; end if;
 insert into public.muc_schedule_bookings(slot_id,teacher_id,teacher_name,module_id,module_name,kind,lesson,created_by)
 values(s.id,teacher.id,teacher.name,module.id,module.name,activity,btrim(lesson_text),auth.uid()) returning id into bid;
 update public.muc_schedule_slots set revision=gen_random_uuid() where id=s.id;
 insert into public.muc_schedule_audit(actor,action,slot_id,booking_id) values(auth.uid(),'book',s.id,bid);
 return bid;
end $$;

create function public.muc_schedule_request_cancel(booking_id uuid,expected_revision uuid,reason text) returns void
language plpgsql security definer set search_path='' as $$
declare b public.muc_schedule_bookings; s public.muc_schedule_slots;
begin
 if not public.muc_is_trainer() and not exists(select from public.muc_schedule_editors where user_id=auth.uid()) then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtext('muc-booking-schedule'));
 select * into b from public.muc_schedule_bookings where id=booking_id for update;
 if not found or b.revision is distinct from expected_revision then raise exception 'This booking changed. Reopen it and try again.'; end if;
 select * into s from public.muc_schedule_slots where id=b.slot_id;
 if b.state<>'scheduled' or s.status<>'open' then raise exception 'This booking cannot request cancellation.'; end if;
 if (s.slot_date::timestamp+make_interval(mins=>s.start_minute)) at time zone 'Asia/Jakarta' <= now() then raise exception 'This slot has already started. Contact the coordinator.'; end if;
 if reason is null or length(btrim(reason)) not between 3 and 1000 then raise exception 'Enter a cancellation reason (3 to 1000 characters).'; end if;
 update public.muc_schedule_bookings set state='cancellation_requested',cancellation_reason=btrim(reason),requested_at=now(),decision_reason='',revision=gen_random_uuid() where id=b.id;
 insert into public.muc_schedule_audit(actor,action,slot_id,booking_id,details) values(auth.uid(),'request_cancellation',b.slot_id,b.id,jsonb_build_object('reason',reason));
end $$;

create function public.muc_schedule_resolve_cancel(booking_id uuid,expected_revision uuid,approve boolean,reason text) returns void
language plpgsql security definer set search_path='' as $$
declare b public.muc_schedule_bookings;
begin
 if not public.muc_is_trainer() then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtext('muc-booking-schedule'));
 select * into b from public.muc_schedule_bookings where id=booking_id for update;
 if not found or b.revision is distinct from expected_revision or b.state<>'cancellation_requested' then raise exception 'This request changed. Refresh and try again.'; end if;
 if approve is null or reason is null or length(btrim(reason)) not between 3 and 1000 then raise exception 'Enter a decision reason (3 to 1000 characters).'; end if;
 update public.muc_schedule_bookings set state=case when approve then 'cancelled' else 'scheduled' end,decided_at=now(),decided_by=auth.uid(),decision_reason=btrim(reason),revision=gen_random_uuid() where id=b.id;
 update public.muc_schedule_slots set revision=gen_random_uuid() where id=b.slot_id;
 insert into public.muc_schedule_audit(actor,action,slot_id,booking_id,details) values(auth.uid(),case when approve then 'approve_cancellation' else 'reject_cancellation' end,b.slot_id,b.id,jsonb_build_object('reason',reason));
end $$;

create function public.muc_schedule_close_slot(slot_id uuid,expected_revision uuid,complete boolean) returns void
language plpgsql security definer set search_path='' as $$
declare s public.muc_schedule_slots;
begin
 if not public.muc_is_trainer() then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtext('muc-booking-schedule'));
 select * into s from public.muc_schedule_slots where id=slot_id for update;
 if not found or s.revision is distinct from expected_revision or s.status<>'open' then raise exception 'This slot changed. Reopen it and try again.'; end if;
 if complete is null then raise exception 'Choose an action.'; end if;
 if exists(select from public.muc_schedule_bookings where muc_schedule_bookings.slot_id=s.id and state='cancellation_requested') then raise exception 'Resolve cancellation requests first.'; end if;
 if not complete and exists(select from public.muc_schedule_bookings where muc_schedule_bookings.slot_id=s.id and state<>'cancelled') then raise exception 'Cancel individual bookings before removing this slot.'; end if;
 if complete and (s.slot_date::timestamp+make_interval(mins=>s.end_minute)) at time zone 'Asia/Jakarta'>now() then raise exception 'Complete a slot after its end time.'; end if;
 update public.muc_schedule_slots set status=case when complete then 'completed' else 'cancelled' end,revision=gen_random_uuid() where id=s.id;
 if complete then update public.muc_schedule_bookings set state='completed',revision=gen_random_uuid() where muc_schedule_bookings.slot_id=s.id and state='scheduled'; end if;
 insert into public.muc_schedule_audit(actor,action,slot_id) values(auth.uid(),case when complete then 'complete_slot' else 'remove_slot' end,s.id);
end $$;

create function public.muc_schedule_requests() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.muc_is_trainer() and not exists(select from public.muc_schedule_editors where user_id=auth.uid()) then raise insufficient_privilege; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'revision',b.revision,'teacher',b.teacher_name,'module',b.module_name,'lesson',b.lesson,
  'state',b.state,'reason',b.cancellation_reason,'decision',b.decision_reason,'requested_at',b.requested_at,'decided_at',b.decided_at,
  'date',s.slot_date,'start',s.start_minute,'end',s.end_minute) order by b.requested_at desc)
 from public.muc_schedule_bookings b join public.muc_schedule_slots s on s.id=b.slot_id where b.requested_at is not null),'[]'::jsonb);
end $$;

revoke all on function public.muc_schedule_save_slot(jsonb,uuid,uuid),public.muc_schedule_book(uuid,uuid,uuid,text,text),public.muc_schedule_request_cancel(uuid,uuid,text),public.muc_schedule_resolve_cancel(uuid,uuid,boolean,text),public.muc_schedule_close_slot(uuid,uuid,boolean),public.muc_schedule_requests() from public,anon;
grant execute on function public.muc_schedule_save_slot(jsonb,uuid,uuid),public.muc_schedule_book(uuid,uuid,uuid,text,text),public.muc_schedule_request_cancel(uuid,uuid,text),public.muc_schedule_resolve_cancel(uuid,uuid,boolean,text),public.muc_schedule_close_slot(uuid,uuid,boolean),public.muc_schedule_requests() to authenticated;

create function public.muc_schedule_broadcast() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform realtime.send('{"refresh":true}'::jsonb,'changed','muc:booking-schedule',false);
 return null;
end $$;
create trigger muc_schedule_slots_changed after insert or update on public.muc_schedule_slots for each statement execute function public.muc_schedule_broadcast();
create trigger muc_schedule_bookings_changed after insert or update on public.muc_schedule_bookings for each statement execute function public.muc_schedule_broadcast();
revoke all on function public.muc_schedule_broadcast() from public,anon,authenticated;
