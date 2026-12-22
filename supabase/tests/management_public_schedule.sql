begin;
set local role anon;
do $$
declare schedule jsonb;
begin
 schedule:=public.muc_management_public_schedule(current_date,current_date+7);
 if jsonb_typeof(schedule)<>'array' then raise exception 'Invalid public schedule';end if;
 if exists(select from jsonb_array_elements(schedule) item where item ?| array['email','meet','calendar_url','cancellation_reason','booked_by','teacher_id']) then raise exception 'Private schedule fields leaked';end if;
 if has_function_privilege(current_user,'public.muc_schedule_action(text,timestamptz,uuid,text,text,uuid,text)','execute') then raise exception 'Public booking allowed';end if;
 if has_function_privilege(current_user,'public.muc_management_claim_email()','execute') or has_function_privilege('authenticated','public.muc_management_claim_calendar()','execute') then raise exception 'Worker queue exposed';end if;
 if has_function_privilege(current_user,'public.muc_schedule_view(date,date)','execute') or has_function_privilege('authenticated','public.muc_schedule_requests()','execute') or has_function_privilege('authenticated','public.muc_schedule_catalog()','execute') then raise exception 'Legacy timetable or private cancellation data remains exposed';end if;
end $$;
rollback;
