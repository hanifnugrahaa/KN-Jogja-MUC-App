begin;
-- Teacher Management owns the MUC timetable after cutover. Keep legacy rows for reconciliation.
revoke execute on function public.muc_schedule_view(date,date),public.muc_schedule_identity(),public.muc_schedule_catalog(),public.muc_schedule_requests(),
 public.muc_schedule_save_slot(jsonb,uuid,uuid),public.muc_schedule_resolve_cancel(uuid,uuid,boolean,text),public.muc_schedule_close_slot(uuid,uuid,boolean),
 public.muc_reset_email_registered(text),public.muc_teacher_email_registered(text) from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
