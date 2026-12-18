begin;
create table muc_management.calendar_changes (
 id bigint generated always as identity primary key,
 booking uuid not null references muc_management.muc_bookings,
 action text not null check(action in ('Booked','Rescheduled','Cancelled')),
 starts timestamptz not null,
 previous_start timestamptz,
 retry_at timestamptz not null default now(),
 attempts int not null default 0,
 synced_at timestamptz,
 sent_at timestamptz,
 meet text check(meet ~ '^https://meet\.google\.com/[a-z-]+$'),
 calendar_url text check(calendar_url ~ '^https://(www|calendar)\.google\.com/'),
 failure text
);
alter table muc_management.calendar_changes enable row level security;
revoke all on muc_management.calendar_changes from public,anon,authenticated;
create index calendar_by_booking on muc_management.calendar_changes(booking,id desc);

create function muc_management.enqueue_calendar() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' then
  insert into muc_management.calendar_changes(booking,action,starts) values(new.id,'Booked',new.starts);
 elsif old.cancelled_at is null and new.cancelled_at is not null then
  insert into muc_management.calendar_changes(booking,action,starts) values(new.id,'Cancelled',new.starts);
 elsif new.starts<>old.starts then
  insert into muc_management.calendar_changes(booking,action,starts,previous_start) values(new.id,'Rescheduled',new.starts,old.starts);
 end if;
 return new;
end $$;
create trigger calendar_queue after insert or update on muc_management.muc_bookings
 for each row execute function muc_management.enqueue_calendar();

create or replace function public.muc_agenda() returns jsonb language plpgsql security definer set search_path='' as $$
declare t uuid:=muc_management.authorized_teacher('schedule'); admin boolean:=muc_management.is_coordinator();
begin
 if not admin and t is null then raise insufficient_privilege; end if;
 return jsonb_build_object(
 'groups',coalesce((select jsonb_agg(to_jsonb(g) order by module,group_code) from muc_management.groups_for(t) g),'[]'),
 'available',coalesce((select jsonb_agg(s.starts order by s.starts) from muc_management.muc_slots s where s.active and s.starts>now()
 and not exists(select from muc_management.muc_bookings b where b.starts=s.starts and cancelled_at is null)),'[]'),
 'bookings',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'starts',b.starts,'mode',b.mode,'teacher',p.name,
 'calendar',case when c.failure is not null then 'Retrying' when c.sent_at is not null then 'Synced' when c.id is null then 'Not connected' else 'Pending' end,
 'meet',c.meet,'calendar_url',c.calendar_url,'module',m.name,'group_code',b.group_code,'request',case when b.starts>now() then b.request_reason end,
 'destination',b.requested_start,'decision',b.decision,'can_change',b.starts>b.booked_at+interval '2 hours' and b.starts>=now()+interval '2 hours',
 'status',case when b.starts+interval '2 hours 1 minute'<=now() then 'Awaiting Evaluation' else 'MUC Scheduled' end) order by b.starts)
 from muc_management.muc_bookings b join public.muc_teachers p on p.id=b.teacher_id
 join muc_management.curriculum_versions v on v.id=b.version_id join public.muc_modules m on m.id=v.module_id
 left join lateral (select * from muc_management.calendar_changes where booking=b.id order by id desc limit 1) c on true
 where (admin or b.teacher_id=t) and b.cancelled_at is null),'[]'));
end $$;

notify pgrst,'reload schema';
commit;
