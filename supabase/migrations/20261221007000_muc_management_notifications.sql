begin;
create table muc_management.notifications(
 id uuid primary key default gen_random_uuid(), event_key text not null unique, teacher_id uuid references public.muc_teachers,
 title text not null, body text not null, created_at timestamptz not null default now(), read_at timestamptz,
 email_required boolean not null default false, sent_at timestamptz, retry_at timestamptz not null default now(), attempts int not null default 0
);
alter table muc_management.notifications enable row level security;
revoke all on muc_management.notifications from public,anon,authenticated;

create function muc_management.notify(key text,teacher uuid,title_text text,body_text text,email boolean default false) returns void language sql set search_path='' as $$
 insert into muc_management.notifications(event_key,teacher_id,title,body,email_required) values(key,teacher,title_text,body_text,email) on conflict(event_key) do nothing
$$;
create function muc_management.notify_assignment() returns trigger language plpgsql set search_path='' as $$
declare a muc_management.assignments; lesson text; title_text text; key text; body_text text;
begin
 select * into a from muc_management.assignments where id=new.assignment_id;
 select m.name||' · '||u.code into lesson from muc_management.learning_units u join muc_management.curriculum_versions v on v.id=u.version_id join public.muc_modules m on m.id=v.module_id where u.id=a.unit_id;
 if new.event='assigned' then
  key:='assignment:'||a.batch_id::text;
  select string_agg(m.name||' · '||u.code,E'\n' order by m.name,u.position) into body_text from muc_management.assignments x join muc_management.learning_units u on u.id=x.unit_id join muc_management.curriculum_versions v on v.id=u.version_id join public.muc_modules m on m.id=v.module_id where x.batch_id=a.batch_id;
  insert into muc_management.notifications(event_key,teacher_id,title,body,email_required) values(key,a.teacher_id,'New monthly tasks · '||to_char(a.current_month,'Mon YYYY'),body_text,true)
   on conflict(event_key) do update set body=excluded.body;
 else
  title_text:=case when new.event='cancelled' then 'Task cancelled' when new.reason is not null then 'Task carried forward or updated' else 'Task month changed' end;
  perform muc_management.notify('assignment-history:'||new.id,a.teacher_id,title_text,lesson||coalesce(' · '||to_char(new.to_month,'Mon YYYY'),'')||coalesce(' · '||new.reason,''),new.event<>'cancelled');
 end if;
 return new;
end $$;
create trigger notify_assignment after insert on muc_management.assignment_history for each row execute function muc_management.notify_assignment();

create function muc_management.notify_submission() returns trigger language plpgsql set search_path='' as $$
declare a muc_management.assignments; lesson text; g record;
begin
 select * into a from muc_management.assignments where id=new.assignment_id;
 select m.name||' · '||u.code into lesson from muc_management.learning_units u join muc_management.curriculum_versions v on v.id=u.version_id join public.muc_modules m on m.id=v.module_id where u.id=a.unit_id;
 if tg_table_name='refusals' then
  perform muc_management.notify('refusal:'||a.id||':'||new.revision,a.teacher_id,'Submission requires revision',lesson||E'\n'||new.reason,true);
 elsif new.submitted_at is not null and (tg_op='INSERT' or old.submitted_at is distinct from new.submitted_at) then
  perform muc_management.notify('submission:'||a.id||':'||new.revision,null,case when tg_op='UPDATE' and old.submitted_at is not null then 'Submission updated' else 'Project submitted' end,lesson,false);
  for g in select grp.* from muc_management.groups_for(a.teacher_id) grp where grp.status='Ready to MUC' and exists(select from muc_management.learning_units u where u.id=a.unit_id and u.version_id=grp.version_id and u.group_code=grp.group_code) loop
   perform muc_management.notify('ready:'||a.id||':'||new.revision,a.teacher_id,'Ready to MUC',g.module||' · '||g.group_code,true);
  end loop;
 end if;
 return new;
end $$;
create trigger notify_submission after insert or update on muc_management.submissions for each row execute function muc_management.notify_submission();
create trigger notify_refusal after insert on muc_management.refusals for each row execute function muc_management.notify_submission();

create function muc_management.notify_booking() returns trigger language plpgsql set search_path='' as $$
declare key text; body_text text; label text;
begin
 select m.name||' · '||new.group_code into body_text from muc_management.curriculum_versions v join public.muc_modules m on m.id=v.module_id where v.id=new.version_id;
 body_text:=body_text||' · '||to_char(new.starts at time zone 'Asia/Jakarta','DD Mon YYYY HH24:MI')||' WIB';
 if tg_op='INSERT' then label:='MUC booked'; key:='booked:'||new.id;
 elsif new.cancelled_at is not null and old.cancelled_at is null then label:='MUC cancelled';key:='cancelled:'||new.id;body_text:=body_text||coalesce(' · '||new.cancellation_reason,'');
 elsif new.starts<>old.starts then label:='MUC rescheduled';key:='rescheduled:'||new.id||':'||new.starts;
 elsif new.request_reason is not null and old.request_reason is distinct from new.request_reason then
  perform muc_management.notify('change-request:'||new.id||':'||clock_timestamp(),null,'MUC change requested',body_text||' · '||new.request_reason,true);return new;
 elsif new.decision is not null and old.decision is distinct from new.decision then label:=new.decision;key:='decision:'||new.id||':'||clock_timestamp();
 else return new; end if;
 perform muc_management.notify(key,new.teacher_id,label,body_text,false);
 return new;
end $$;
create trigger notify_booking after insert or update on muc_management.muc_bookings for each row execute function muc_management.notify_booking();

create function muc_management.notify_evaluation() returns trigger language plpgsql set search_path='' as $$
declare b muc_management.muc_bookings;
begin
 if new.score is null or (tg_op='UPDATE' and old.score is not distinct from new.score and old.details is not distinct from new.details) then return new; end if;
 select * into b from muc_management.muc_bookings where id=new.booking_id;
 perform muc_management.notify('evaluation:'||b.id||':'||new.revision,b.teacher_id,case when new.score>=60 then 'MUC passed' else 'MUC retake required' end,(new.details->>'topic')||' · '||b.group_code||' · '||new.score||'/100',true);
 return new;
end $$;
create trigger notify_evaluation after insert or update on muc_management.evaluations for each row execute function muc_management.notify_evaluation();

create function muc_management.notify_activity() returns trigger language plpgsql set search_path='' as $$
declare p record;
begin
 if tg_op='UPDATE' and old.status is distinct from new.status then
  for p in select teacher_id from muc_management.activity_participants where activity_id=new.id loop
   perform muc_management.notify('activity:'||new.id||':'||new.status||':'||p.teacher_id,p.teacher_id,new.kind||' · '||new.status,to_char(new.starts at time zone 'Asia/Jakarta','DD Mon YYYY HH24:MI')||' WIB'||coalesce(' · '||new.decision_reason,''),false);
  end loop;
 end if;
 return new;
end $$;
create trigger notify_activity after update on muc_management.activities for each row execute function muc_management.notify_activity();
create function muc_management.notify_activity_created() returns trigger language plpgsql set search_path='' as $$
declare a muc_management.activities;
begin
 select * into a from muc_management.activities where id=new.activity_id;
 perform muc_management.notify('activity-created:'||a.id||':'||new.teacher_id,case when a.status='Requested' then null else new.teacher_id end,a.kind||' · '||a.status,to_char(a.starts at time zone 'Asia/Jakarta','DD Mon YYYY HH24:MI')||' WIB',a.status='Requested');return new;
end $$;
create trigger notify_activity_created after insert on muc_management.activity_participants for each row execute function muc_management.notify_activity_created();

create function public.muc_management_notifications(mark_read uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare admin boolean:=muc_management.is_coordinator(); own_id uuid;
begin
 if not admin then select a.teacher_id into own_id from muc_management.teacher_access a join public.muc_teachers t on t.id=a.teacher_id and t.active where a.user_id=auth.uid() and muc_management.google_email() is not null; if own_id is null then raise insufficient_privilege; end if; end if;
 if mark_read is not null then update muc_management.notifications set read_at=coalesce(read_at,now()) where id=mark_read and ((admin and teacher_id is null) or teacher_id=own_id); end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',id,'title',title,'body',body,'created_at',created_at,'read_at',read_at) order by created_at desc)
 from muc_management.notifications where created_at>=now()-interval '90 days' and ((admin and teacher_id is null) or teacher_id=own_id)),'[]'::jsonb);
end $$;
revoke all on function public.muc_management_notifications(uuid) from public,anon;
grant execute on function public.muc_management_notifications(uuid) to authenticated;

-- Called by a trusted scheduled worker; all keys are idempotent across retries.
create function public.muc_management_maintenance() returns void language plpgsql security definer set search_path='' as $$
declare t record; b record; day_now date:=(now() at time zone 'Asia/Jakarta')::date; month_now date:=date_trunc('month',now() at time zone 'Asia/Jakarta')::date;
begin
 for t in select id from public.muc_teachers where active loop
  perform muc_management.carry_over(t.id,day_now);
  if extract(day from day_now)=15 or (month_now+interval '1 month')::date-day_now in (7,3) then
   if exists(select from muc_management.assignments where teacher_id=t.id and current_month=month_now and state='open' and task_completed_at is null) then
    perform muc_management.notify('task-reminder:'||t.id||':'||day_now,t.id,'Monthly task reminder','You have learning tasks to complete this month. Please review Monthly Task.',true);
   end if;
  end if;
 end loop;
 for b in select * from muc_management.muc_bookings where cancelled_at is null and evaluated_at is null loop
  if b.starts>now() and b.starts<=now()+interval '24 hours' and b.booked_at<b.starts-interval '30 minutes' then
   if b.starts>now()+interval '30 minutes' then perform muc_management.notify('reminder-24:'||b.id||':'||b.starts,b.teacher_id,'Upcoming MUC','Review all lesson plans for '||b.group_code||'.',false);
   else perform muc_management.notify('reminder-30:'||b.id||':'||b.starts,b.teacher_id,'MUC starts soon','Please prepare for your upcoming MUC.',false); end if;
  elsif b.starts+interval '2 hours 1 minute'<=now() then perform muc_management.notify('evaluation-due:'||b.id,null,'Evaluation pending','An MUC session is awaiting evaluation.',false);
  end if;
 end loop;
 if extract(isodow from day_now)=1 then perform muc_management.notify('weekly:'||day_now,null,'Weekly progress review','Review pending learning tasks, revisions, retakes and upcoming sessions in Teacher Management.',true); end if;
 if extract(day from day_now)=1 then perform muc_management.notify('monthly:'||month_now,null,'Monthly activity recap','The previous month is ready for attendance review and finalization.',true); end if;
 delete from muc_management.notifications where created_at<now()-interval '90 days';
end $$;
revoke all on function public.muc_management_maintenance() from public,anon,authenticated;
grant execute on function public.muc_management_maintenance() to service_role;

create function public.muc_management_claim_email() returns jsonb language plpgsql security definer set search_path='' as $$
declare item muc_management.notifications; recipient text;
begin
 select n.* into item from muc_management.notifications n where email_required and sent_at is null and retry_at<=now()
 and (teacher_id is null or exists(select from public.muc_teachers t join muc_management.teacher_access a on a.teacher_id=t.id join auth.users u on u.id=a.user_id where t.id=n.teacher_id and t.active and u.email_confirmed_at is not null)) order by created_at limit 1 for update skip locked;
 if item.id is null then return null; end if;
 if item.teacher_id is null then recipient:='hanif.ardiyanta@kodingnext.com'; else select u.email into recipient from muc_management.teacher_access a join auth.users u on u.id=a.user_id where a.teacher_id=item.teacher_id; end if;
 update muc_management.notifications set retry_at=now()+interval '5 minutes',attempts=attempts+1 where id=item.id;
 return jsonb_build_object('id',item.id,'to',recipient,'title',item.title,'body',item.body);
end $$;
create function public.muc_management_email_result(target uuid,success boolean) returns void language sql security definer set search_path='' as $$
 update muc_management.notifications set sent_at=case when success then now() else null end,retry_at=now()+interval '5 minutes' where id=target and sent_at is null
$$;
revoke all on function public.muc_management_claim_email(),public.muc_management_email_result(uuid,boolean) from public,anon,authenticated;
grant execute on function public.muc_management_claim_email(),public.muc_management_email_result(uuid,boolean) to service_role;
notify pgrst,'reload schema';
commit;
