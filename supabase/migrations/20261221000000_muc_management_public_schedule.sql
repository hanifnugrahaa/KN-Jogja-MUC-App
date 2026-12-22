begin;

create function public.muc_management_public_schedule(from_date date, to_date date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if from_date is null or to_date is null or to_date<from_date or to_date-from_date>31 then
  raise exception 'Choose a date range of up to 32 days.';
 end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
  'starts',s.starts,'teacher',t.name,'module',m.name,'group',b.group_code,'mode',b.mode
 ) order by s.starts)
 from muc_management.muc_slots s
 left join muc_management.muc_bookings b on b.starts=s.starts and b.cancelled_at is null
 left join public.muc_teachers t on t.id=b.teacher_id
 left join muc_management.curriculum_versions v on v.id=b.version_id
 left join public.muc_modules m on m.id=v.module_id
 where (s.active or b.id is not null)
 and (s.starts at time zone 'Asia/Jakarta')::date between from_date and to_date),'[]'::jsonb);
end $$;
revoke all on function public.muc_management_public_schedule(date,date) from public;
grant execute on function public.muc_management_public_schedule(date,date) to anon,authenticated;

-- Retire the shared teacher booking account's write access while retaining historical data.
revoke execute on function public.muc_schedule_book(uuid,uuid,uuid,text,text),
 public.muc_schedule_request_cancel(uuid,uuid,text) from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
