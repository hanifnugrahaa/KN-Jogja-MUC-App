begin;
create table muc_management.recap_periods(month date primary key check(extract(day from month)=1),status text not null check(status in ('Finalized','Reopened')),actor_id uuid not null,updated_at timestamptz not null default now(),reason text not null);
create table muc_management.recap_period_history(id bigint generated always as identity primary key,month date not null,action text not null,reason text not null,actor_id uuid not null,occurred_at timestamptz not null default now());
create table muc_management.attendance_adjustments(id bigint generated always as identity primary key,activity_id uuid not null,teacher_id uuid not null references public.muc_teachers,
 kind text not null check(kind in ('MUC','Training','Self Learning')),checked_in timestamptz,checked_out timestamptz,status text not null check(status in ('Adjusted','Invalidated')),
 reason text not null,actor_id uuid not null,created_at timestamptz not null default now(),check(status='Invalidated' or (checked_in is not null and checked_out>=checked_in)));
create table muc_management.attendance_requests(id bigint generated always as identity primary key,activity_id uuid not null,teacher_id uuid not null references public.muc_teachers,kind text not null,reason text not null,requested_at timestamptz not null default now(),resolved_at timestamptz);
alter table muc_management.recap_periods enable row level security;
alter table muc_management.recap_period_history enable row level security;
alter table muc_management.attendance_adjustments enable row level security;
alter table muc_management.attendance_requests enable row level security;
revoke all on muc_management.recap_periods,muc_management.recap_period_history,muc_management.attendance_adjustments,muc_management.attendance_requests from public,anon,authenticated;

create view muc_management.attendance_source as
 select b.id,b.teacher_id,'MUC'::text kind,b.starts,b.starts+interval '2 hours' ends,b.checked_in,b.checked_out,true location_verified,
 m.name||' · '||b.group_code details from muc_management.muc_bookings b join muc_management.curriculum_versions v on v.id=b.version_id join public.muc_modules m on m.id=v.module_id
 where b.cancelled_at is null and (b.checked_in is not null or b.starts+interval '2 hours'<=now())
 union all
 select a.id,p.teacher_id,a.kind,a.starts,a.ends,a.checked_in,a.checked_out,case when a.kind='Training' then true else coalesce(s.in_verified and s.out_verified,false) end,
 coalesce((select string_agg(m.name||' · '||u.code,', ' order by m.name,u.position) from muc_management.activity_units au join muc_management.learning_units u on u.id=au.unit_id join muc_management.curriculum_versions v on v.id=u.version_id join public.muc_modules m on m.id=v.module_id where au.activity_id=a.id),'')
 from muc_management.activities a join muc_management.activity_participants p on p.activity_id=a.id and p.present left join muc_management.self_learning_verification s on s.activity_id=a.id
 where a.status in ('Scheduled','In Progress','Completed') and (a.checked_in is not null or a.ends<=now());
revoke all on muc_management.attendance_source from public,anon,authenticated;

create view muc_management.attendance_credits as
 select s.*,t.name teacher,(s.starts at time zone 'Asia/Jakarta')::date activity_date,
 coalesce(a.checked_in,s.checked_in) effective_in,coalesce(a.checked_out,s.checked_out) effective_out,
 case when a.status='Invalidated' then 'Invalidated' when a.status='Adjusted' then 'Adjusted' when s.checked_out is not null and s.checked_in is not null and s.location_verified then 'Verified' when s.ends>now() then 'In Progress' else 'Needs Review' end credit_status,
 case when a.status='Invalidated' then 0 when a.status='Adjusted' or (s.checked_out is not null and s.checked_in is not null and s.location_verified)
 then greatest(0,extract(epoch from least(s.ends,coalesce(a.checked_out,s.checked_out))-greatest(s.starts,coalesce(a.checked_in,s.checked_in)))/60) else 0 end minutes,
 a.reason adjustment_reason,(select reason from muc_management.attendance_requests r where r.activity_id=s.id and r.teacher_id=s.teacher_id and r.kind=s.kind and r.resolved_at is null order by r.id desc limit 1) request_reason
 from muc_management.attendance_source s join public.muc_teachers t on t.id=s.teacher_id
 left join lateral(select * from muc_management.attendance_adjustments x where x.activity_id=s.id and x.teacher_id=s.teacher_id and x.kind=s.kind order by x.id desc limit 1) a on true;
revoke all on muc_management.attendance_credits from public,anon,authenticated;

create function public.muc_management_recap(period date) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare admin boolean:=muc_management.is_coordinator(); own_id uuid:=muc_management.authorized_teacher('activity-recap');
begin
 if not admin and own_id is null then raise insufficient_privilege; end if;
 if period is null or extract(day from period)<>1 then raise exception 'Choose a month.'; end if;
 return jsonb_build_object('status',coalesce((select status from muc_management.recap_periods where month=period),case when period<date_trunc('month',now() at time zone 'Asia/Jakarta')::date then 'Pending Review' else 'Open' end),
 'rows',coalesce((select jsonb_agg(to_jsonb(c) order by activity_date,starts,teacher) from muc_management.attendance_credits c where activity_date>=period and activity_date<period+interval '1 month' and (admin or teacher_id=own_id)),'[]'));
end $$;

create function public.muc_management_attendance_action(target uuid,teacher uuid,activity_kind text,operation text,reason text,arrival timestamptz default null,departure timestamptz default null)
returns void language plpgsql security definer set search_path='' as $$
declare row_data record;
begin
 if reason is null or length(btrim(reason)) not between 1 and 1500 then raise exception 'Reason required.'; end if;
 perform pg_advisory_xact_lock(hashtext('management-recap'));
 select * into row_data from muc_management.attendance_credits where id=target and teacher_id=teacher and kind=activity_kind;
 if not found then raise exception 'Activity unavailable.'; end if;
 if operation='request' then
  if muc_management.authorized_teacher('activity-recap') is distinct from teacher then raise insufficient_privilege; end if;
  insert into muc_management.attendance_requests(activity_id,teacher_id,kind,reason) values(target,teacher,activity_kind,btrim(reason)); return;
 end if;
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 if exists(select from muc_management.recap_periods where month=date_trunc('month',row_data.activity_date)::date and status='Finalized') then raise exception 'Reopen the finalized period first.'; end if;
 if operation='adjust' then
  if arrival is null or departure is null or departure<arrival or departure>now() or departure<=row_data.starts or arrival>=row_data.ends then raise exception 'Enter valid attendance times.'; end if;
  if exists(select from muc_management.attendance_credits c where c.teacher_id=teacher and (c.id,c.kind)<>(target,activity_kind) and c.credit_status in ('Verified','Adjusted')
   and greatest(c.starts,c.effective_in)<least(row_data.ends,departure) and least(c.ends,c.effective_out)>greatest(row_data.starts,arrival)) then raise exception 'Attendance overlaps another activity.'; end if;
 elsif operation<>'invalidate' then raise exception 'Unknown operation.'; end if;
 insert into muc_management.attendance_adjustments(activity_id,teacher_id,kind,checked_in,checked_out,status,reason,actor_id)
 values(target,teacher,activity_kind,arrival,departure,case when operation='adjust' then 'Adjusted' else 'Invalidated' end,btrim(reason),auth.uid());
 update muc_management.attendance_requests set resolved_at=now() where activity_id=target and teacher_id=teacher and kind=activity_kind and resolved_at is null;
end $$;

create function public.muc_management_recap_period(period date,operation text,reason text) returns void language plpgsql security definer set search_path='' as $$
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 if period is null or extract(day from period)<>1 or period>=date_trunc('month',now() at time zone 'Asia/Jakarta')::date then raise exception 'Choose a closed month.'; end if;
 if reason is null or length(btrim(reason)) not between 1 and 1500 then raise exception 'Reason required.'; end if;
 perform pg_advisory_xact_lock(hashtext('management-recap'));
 if operation='finalize' then
  if exists(select from muc_management.attendance_credits where activity_date>=period and activity_date<period+interval '1 month' and (credit_status in ('Needs Review','In Progress') or request_reason is not null)) then raise exception 'Resolve all attendance cases first.'; end if;
 elsif operation='reopen' then
  if not exists(select from muc_management.recap_periods where month=period and status='Finalized') then raise exception 'Period not finalized.'; end if;
 else raise exception 'Unknown operation.'; end if;
 insert into muc_management.recap_periods values(period,case when operation='finalize' then 'Finalized' else 'Reopened' end,auth.uid(),now(),btrim(reason))
 on conflict(month) do update set status=excluded.status,actor_id=excluded.actor_id,updated_at=excluded.updated_at,reason=excluded.reason;
 insert into muc_management.recap_period_history(month,action,reason,actor_id) values(period,operation,btrim(reason),auth.uid());
end $$;
revoke all on function public.muc_management_recap(date),public.muc_management_attendance_action(uuid,uuid,text,text,text,timestamptz,timestamptz),public.muc_management_recap_period(date,text,text) from public,anon;
grant execute on function public.muc_management_recap(date),public.muc_management_attendance_action(uuid,uuid,text,text,text,timestamptz,timestamptz),public.muc_management_recap_period(date,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
