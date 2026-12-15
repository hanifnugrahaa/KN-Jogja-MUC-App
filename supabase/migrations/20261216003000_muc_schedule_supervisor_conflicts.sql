create or replace function public.muc_schedule_save_slot(details jsonb,slot_id uuid default null,expected_revision uuid default null) returns uuid
language plpgsql security definer set search_path='' as $$
declare s public.muc_schedule_slots; d date:=(details->>'date')::date; starts integer:=(details->>'start')::integer; ends integer:=(details->>'end')::integer;
 supervisor uuid:=nullif(details->>'supervisor_id','')::uuid; allowed_kinds text[]; sid uuid;
begin
 if not public.muc_is_trainer() then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtext('muc-booking-schedule'));
 select array_agg(value) into allowed_kinds from jsonb_array_elements_text(details->'kinds');
 if d is null or starts is null or ends is null or allowed_kinds is null then raise exception 'Date, time and activities are required.'; end if;
 if (d::timestamp+make_interval(mins=>starts)) at time zone 'Asia/Jakarta' <= now() then raise exception 'Choose a future time slot.'; end if;
 if supervisor is not null and not exists(select from public.muc_teachers where id=supervisor and active) then raise exception 'Choose an active supervisor.'; end if;
 if supervisor is not null and (
  exists(select from public.muc_sessions x where (x.teacher_id=supervisor or x.facilitator_id=supervisor) and x.session_date=d and x.state not in ('cancelled','no_show') and x.start_minute<ends and starts<x.end_minute)
  or exists(select from public.muc_weekly_classes w where w.teacher_id=supervisor and w.weekday=extract(isodow from d) and w.start_minute<ends and starts<w.end_minute
   and not exists(select from public.muc_sessions x where x.schedule_id=w.id and x.session_date=d))
 ) then raise exception 'This supervisor already has a class at this time.'; end if;
 if slot_id is null then
  insert into public.muc_schedule_slots(slot_date,start_minute,end_minute,kinds,supervisor_id) values(d,starts,ends,allowed_kinds,supervisor) returning id into sid;
 else
  select * into s from public.muc_schedule_slots where id=slot_id for update;
  if not found or s.revision is distinct from expected_revision then raise exception 'This slot changed. Reopen it and try again.'; end if;
  if s.status<>'open' then raise exception 'This slot is closed.'; end if;
  if exists(select from public.muc_schedule_bookings where muc_schedule_bookings.slot_id=s.id and state<>'cancelled') then raise exception 'A booked slot cannot be moved. Resolve its bookings first.'; end if;
  update public.muc_schedule_slots set slot_date=d,start_minute=starts,end_minute=ends,kinds=allowed_kinds,supervisor_id=supervisor,revision=gen_random_uuid() where id=s.id;
  sid:=s.id;
 end if;
 insert into public.muc_schedule_audit(actor,action,slot_id,details) values(auth.uid(),'save_slot',sid,details);
 return sid;
end $$;

