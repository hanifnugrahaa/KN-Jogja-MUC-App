create or replace function public.muc_schedule_broadcast() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform realtime.send('{"refresh":true}'::jsonb,'changed','muc:booking-schedule',false);
 perform realtime.send('{"refresh":true}'::jsonb,'changed','muc:booking-schedule-count',false);
 return null;
end $$;
