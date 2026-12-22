begin;
create or replace function public.muc_management_maintenance() returns void language plpgsql security definer set search_path='' as $$
declare person_row record; b record; p record; day_now date:=(now() at time zone 'Asia/Jakarta')::date; month_now date:=date_trunc('month',now() at time zone 'Asia/Jakarta')::date; summary text;
begin
 for person_row in select id from public.muc_teachers where active loop
  perform muc_management.carry_over(person_row.id,day_now);
  if extract(day from day_now)=15 or (month_now+interval '1 month')::date-day_now in (7,3) then
   if exists(select from muc_management.assignments where teacher_id=person_row.id and current_month=month_now and state='open' and task_completed_at is null and not frozen)
    or (exists(select from muc_management.groups_for(person_row.id) g where g.status in ('Ready to MUC','Retake MUC')) and exists(select from muc_management.muc_slots s where s.active and s.starts>now() and not muc_management.activity_conflict(person_row.id,s.starts,s.starts+interval '2 hours',true))) then
    perform muc_management.notify('task-reminder:'||person_row.id||':'||day_now,person_row.id,'Monthly task reminder','Please review outstanding learning tasks and book any ready or retake MUC groups when a slot is available.',true);
   end if;
  end if;
 end loop;
 for b in select x.* from muc_management.muc_bookings x join public.muc_teachers t on t.id=x.teacher_id and t.active where x.cancelled_at is null and x.evaluated_at is null and x.origin='Scheduled' loop
  if b.starts>now() and b.starts<=now()+interval '24 hours' and b.starts>now()+interval '30 minutes' and b.booked_at<=b.starts-interval '24 hours' then
   perform muc_management.notify('reminder-24:'||b.id||':'||b.starts,b.teacher_id,'Upcoming MUC','Review all lesson plans for '||b.group_code||'.',false);
  elsif b.starts>now() and b.starts<=now()+interval '30 minutes' and b.booked_at<b.starts-interval '30 minutes' then
   perform muc_management.notify('reminder-30:'||b.id||':'||b.starts,b.teacher_id,'MUC starts soon','Please prepare for your upcoming MUC.',false);
  elsif b.starts+interval '2 hours 1 minute'<=now() then perform muc_management.notify('evaluation-due:'||b.id,null,'Evaluation pending','An MUC session is awaiting evaluation.',false);
  end if;
 end loop;
 for b in select * from muc_management.activities where kind='Training' and status='Scheduled' and starts>now() and starts<=now()+interval '24 hours' loop
  for p in select x.teacher_id from muc_management.activity_participants x join public.muc_teachers t on t.id=x.teacher_id and t.active where x.activity_id=b.id and x.present loop
   if b.starts>now()+interval '30 minutes' and b.created_at<=b.starts-interval '24 hours' then perform muc_management.notify('training-24:'||b.id||':'||p.teacher_id,p.teacher_id,'Upcoming Training','Please review the materials for your upcoming Training session.',false);
   elsif b.starts<=now()+interval '30 minutes' and b.created_at<b.starts-interval '30 minutes' then perform muc_management.notify('training-30:'||b.id||':'||p.teacher_id,p.teacher_id,'Training starts soon','Please prepare for your upcoming Training session.',false);end if;
  end loop;
 end loop;
 if extract(isodow from day_now)=1 and (now() at time zone 'Asia/Jakarta')::time>='08:00' then
  select format('Learning tasks awaiting action: %s. Revisions required: %s. Retake groups: %s. Upcoming MUC sessions: %s. New qualified units in the last seven days: %s.',
   (select count(*) from muc_management.assignments a join public.muc_teachers t on t.id=a.teacher_id and t.active where a.state='open' and not a.frozen),
   (select count(*) from muc_management.assignments a join public.muc_teachers t on t.id=a.teacher_id and t.active where a.state='open' and not a.frozen and exists(select from muc_management.refusals r where r.assignment_id=a.id)),
   (select count(*) from public.muc_teachers t cross join lateral muc_management.groups_for(t.id) g where t.active and g.status='Retake MUC'),
   (select count(*) from muc_management.muc_bookings where cancelled_at is null and starts>now() and starts<=now()+interval '7 days'),
   (select count(*) from muc_management.unit_qualifications where granted_at>=now()-interval '7 days')) into summary;
  perform muc_management.notify('weekly:'||day_now,null,'Weekly progress review',summary,true);
 end if;
 if extract(day from day_now)=1 and (now() at time zone 'Asia/Jakarta')::time>='08:00' then
  select format('Previous month: %s. Verified/adjusted minutes: %s. Attendance cases awaiting review: %s. Review the daily breakdown before finalizing.',to_char(month_now-interval '1 month','Mon YYYY'),round(coalesce(sum(minutes) filter(where credit_status in ('Verified','Adjusted')),0),2),count(*) filter(where credit_status='Needs Review' or request_reason is not null)) into summary
   from muc_management.attendance_credits where activity_date>=month_now-interval '1 month' and activity_date<month_now;
  perform muc_management.notify('monthly:'||month_now,null,'Monthly activity recap',summary,true);
 end if;
 delete from muc_management.notifications where created_at<now()-interval '90 days';
end $$;
notify pgrst,'reload schema';
commit;
