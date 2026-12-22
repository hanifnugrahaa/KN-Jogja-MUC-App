begin;
create or replace view muc_management.attendance_credits as
 select s.*,t.name teacher,(s.starts at time zone 'Asia/Jakarta')::date activity_date,
 coalesce(a.checked_in,s.checked_in) effective_in,coalesce(a.checked_out,s.checked_out) effective_out,
 case when a.status='Invalidated' then 'Invalidated' when a.status='Adjusted' then 'Adjusted'
 when s.checked_out is not null and s.checked_in is not null and s.location_verified then 'Verified'
 when s.checked_out is not null then 'Needs Review'
 when s.ends>now() then 'In Progress' else 'Needs Review' end credit_status,
 case when a.status='Invalidated' then 0 when a.status='Adjusted' or (s.checked_out is not null and s.checked_in is not null and s.location_verified)
 then greatest(0,extract(epoch from least(s.ends,coalesce(a.checked_out,s.checked_out))-greatest(s.starts,coalesce(a.checked_in,s.checked_in)))/60) else 0 end minutes,
 a.reason adjustment_reason,(select reason from muc_management.attendance_requests r where r.activity_id=s.id and r.teacher_id=s.teacher_id and r.kind=s.kind and r.resolved_at is null order by r.id desc limit 1) request_reason
 from muc_management.attendance_source s join public.muc_teachers t on t.id=s.teacher_id
 left join lateral(select * from muc_management.attendance_adjustments x where x.activity_id=s.id and x.teacher_id=s.teacher_id and x.kind=s.kind order by x.id desc limit 1) a on true;
notify pgrst,'reload schema';
commit;
