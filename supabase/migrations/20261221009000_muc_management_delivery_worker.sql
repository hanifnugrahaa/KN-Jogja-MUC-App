begin;
create table muc_management.training_calendar_changes(
 id bigint generated always as identity primary key,activity_id uuid not null references muc_management.activities,
 action text not null check(action in ('Booked','Cancelled','Rescheduled')),starts timestamptz not null,
 retry_at timestamptz not null default now(),attempts int not null default 0,synced_at timestamptz,sent_at timestamptz,meet text,calendar_url text,failure text
);
alter table muc_management.training_calendar_changes enable row level security;
revoke all on muc_management.training_calendar_changes from public,anon,authenticated;
create function muc_management.enqueue_training_calendar() returns trigger language plpgsql set search_path='' as $$
begin
 if new.kind<>'Training' then return new; end if;
 if new.status='Scheduled' and (tg_op='INSERT' or old.status<>'Scheduled') then insert into muc_management.training_calendar_changes(activity_id,action,starts) values(new.id,'Booked',new.starts);
 elsif tg_op='UPDATE' and old.status in ('Scheduled','In Progress') and new.status='Cancelled' then insert into muc_management.training_calendar_changes(activity_id,action,starts) values(new.id,'Cancelled',new.starts);
 end if;
 return new;
end $$;
create trigger training_calendar_queue after insert or update on muc_management.activities for each row execute function muc_management.enqueue_training_calendar();

create function public.muc_management_claim_calendar() returns jsonb language plpgsql security definer set search_path='' as $$
declare c muc_management.calendar_changes; x muc_management.training_calendar_changes; result jsonb;
begin
 select j.* into c from muc_management.calendar_changes j where sent_at is null and retry_at<=now() and not exists(select from muc_management.calendar_changes p where p.booking=j.booking and p.id<j.id and p.synced_at is null) order by id limit 1 for update skip locked;
 if c.id is not null then
  update muc_management.calendar_changes set retry_at=now()+interval '5 minutes',attempts=attempts+1 where id=c.id;
  select jsonb_build_object('kind','MUC','id',c.id,'entity',b.id,'action',c.action,'starts',c.starts,'ends',c.starts+interval '2 hours','mode',b.mode,'title',t.name||' · '||m.name||' · '||b.group_code,
   'attendees',coalesce((select jsonb_agg(u.email) from muc_management.teacher_access a join auth.users u on u.id=a.user_id where a.teacher_id=b.teacher_id and u.email_confirmed_at is not null),'[]'::jsonb),'group',b.group_code)
  into result from muc_management.muc_bookings b join public.muc_teachers t on t.id=b.teacher_id join muc_management.curriculum_versions v on v.id=b.version_id join public.muc_modules m on m.id=v.module_id where b.id=c.booking;
  return result;
 end if;
 select j.* into x from muc_management.training_calendar_changes j where sent_at is null and retry_at<=now() and not exists(select from muc_management.training_calendar_changes p where p.activity_id=j.activity_id and p.id<j.id and p.synced_at is null) order by id limit 1 for update skip locked;
 if x.id is null then return null; end if;
 update muc_management.training_calendar_changes set retry_at=now()+interval '5 minutes',attempts=attempts+1 where id=x.id;
 select jsonb_build_object('kind','Training','id',x.id,'entity',a.id,'action',x.action,'starts',x.starts,'ends',x.starts+(a.ends-a.starts),'mode',a.mode,
 'title',coalesce((select string_agg(m.name||' '||u.code,', ' order by m.name,u.position) from muc_management.activity_units au join muc_management.learning_units u on u.id=au.unit_id join muc_management.curriculum_versions v on v.id=u.version_id join public.muc_modules m on m.id=v.module_id where au.activity_id=a.id),'Training'),
 'attendees',coalesce((select jsonb_agg(distinct u.email) from muc_management.activity_participants p join muc_management.teacher_access ta on ta.teacher_id=p.teacher_id join auth.users u on u.id=ta.user_id where p.activity_id=a.id and p.present and u.email_confirmed_at is not null),'[]'::jsonb),'group','') into result from muc_management.activities a where a.id=x.activity_id;
 return result;
end $$;
create function public.muc_management_calendar_result(job_kind text,target bigint,success boolean,meet_url text default null,event_url text default null) returns void language plpgsql security definer set search_path='' as $$
begin
 if job_kind='MUC' then update muc_management.calendar_changes set synced_at=case when success then now() else synced_at end,sent_at=case when success then now() else sent_at end,meet=meet_url,calendar_url=event_url,failure=case when success then null else 'Sync pending' end where id=target;
 elsif job_kind='Training' then update muc_management.training_calendar_changes set synced_at=case when success then now() else synced_at end,sent_at=case when success then now() else sent_at end,meet=meet_url,calendar_url=event_url,failure=case when success then null else 'Sync pending' end where id=target;
 else raise exception 'Invalid job kind.'; end if;
end $$;

create function public.muc_management_expired_photos() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('activity',s.activity_id,'path',s.photo_path)),'[]'::jsonb) from muc_management.self_learning_verification s join muc_management.activities a on a.id=s.activity_id where a.starts<now()-interval '90 days' and (s.photo_path is not null or s.in_lat is not null or s.out_lat is not null)
$$;
create function public.muc_management_clear_photo(target uuid) returns void language sql security definer set search_path='' as $$
 update muc_management.self_learning_verification s set photo_path=null,in_lat=null,in_lon=null,out_lat=null,out_lon=null from muc_management.activities a where a.id=s.activity_id and a.id=target and a.starts<now()-interval '90 days'
$$;
revoke all on function public.muc_management_claim_calendar(),public.muc_management_calendar_result(text,bigint,boolean,text,text),public.muc_management_expired_photos(),public.muc_management_clear_photo(uuid) from public,anon,authenticated;
grant execute on function public.muc_management_claim_calendar(),public.muc_management_calendar_result(text,bigint,boolean,text,text),public.muc_management_expired_photos(),public.muc_management_clear_photo(uuid) to service_role;
notify pgrst,'reload schema';
commit;
