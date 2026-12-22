begin;
-- A reserved Training slot cannot be advertised as free for MUC.
create or replace function public.muc_management_public_schedule(from_date date,to_date date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if from_date is null or to_date is null or to_date<from_date or to_date-from_date>31 then raise exception 'Choose a date range of up to 32 days.';end if;
 return coalesce((select jsonb_agg(jsonb_build_object('starts',s.starts,'teacher',t.name,'module',m.name,'group',b.group_code,'mode',b.mode) order by s.starts)
 from muc_management.muc_slots s
 left join muc_management.muc_bookings b on b.starts=s.starts and b.cancelled_at is null and b.origin='Scheduled'
 left join public.muc_teachers t on t.id=b.teacher_id
 left join muc_management.curriculum_versions v on v.id=b.version_id
 left join public.muc_modules m on m.id=v.module_id
 where (s.active or b.id is not null) and (s.starts at time zone 'Asia/Jakarta')::date between from_date and to_date
 and (b.id is not null or not exists(select from muc_management.activities a where a.kind='Training' and a.status in ('Scheduled','In Progress') and a.starts<s.starts+interval '2 hours' and a.ends>s.starts))),'[]'::jsonb);
end $$;

-- Access expires independently of the background deletion worker.
create or replace function public.muc_self_photo_access(path text,operation text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from muc_management.activities a join muc_management.activity_participants p on p.activity_id=a.id
 where a.kind='Self Learning' and path=a.id::text||'/checkin.jpg' and a.starts>=now()-interval '90 days' and
 ((operation='read' and (muc_management.is_coordinator() or p.teacher_id=muc_management.authorized_teacher('schedule')))
 or (operation='insert' and a.status='Scheduled' and p.teacher_id=muc_management.authorized_teacher('schedule') and now()>=a.starts-interval '15 minutes' and now()<a.ends)))
$$;
notify pgrst,'reload schema';
commit;
