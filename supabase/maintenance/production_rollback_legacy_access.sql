-- Emergency frontend rollback after the migration, before accepting new production bookings.
-- Preserve new schema/data; restore only the legacy endpoint grants present before release.
begin;
do $$
begin
 if to_regclass('cron.job') is not null then
  if exists(select from cron.job where jobname='muc-management-delivery') then
   perform cron.unschedule('muc-management-delivery');
  end if;
 end if;
end $$;
grant execute on function public.muc_schedule_view(date,date),public.muc_reset_email_registered(text),public.muc_teacher_email_registered(text) to anon,authenticated;
grant execute on function public.muc_schedule_identity(),public.muc_schedule_catalog(),public.muc_schedule_requests(),
 public.muc_schedule_save_slot(jsonb,uuid,uuid),public.muc_schedule_resolve_cancel(uuid,uuid,boolean,text),public.muc_schedule_close_slot(uuid,uuid,boolean),
 public.muc_schedule_book(uuid,uuid,uuid,text,text),public.muc_schedule_request_cancel(uuid,uuid,text) to authenticated;
notify pgrst,'reload schema';
commit;
