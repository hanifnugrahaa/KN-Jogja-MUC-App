begin;
alter table muc_management.submissions add column updated_at timestamptz not null default now();
create function muc_management.touch_submission() returns trigger language plpgsql set search_path='' as $$
begin new.updated_at:=clock_timestamp();return new;end $$;
create trigger touch_submission before insert or update on muc_management.submissions for each row execute function muc_management.touch_submission();
create function muc_management.verify_self_learning_evidence() returns trigger language plpgsql set search_path='' as $$
begin
 if new.kind='Self Learning' and new.status='Completed' and old.status<>'Completed' then
  if (select count(*) from muc_management.self_learning_outcomes where activity_id=new.id)<>(select count(*) from muc_management.activity_units where activity_id=new.id) then raise exception 'Evidence is required for every selected lesson.';end if;
  if exists(select from muc_management.self_learning_outcomes o left join muc_management.submissions s on s.assignment_id=o.assignment_id where o.activity_id=new.id
   and coalesce(s.updated_at,'-infinity')<new.checked_in and not exists(select from storage.objects f where f.bucket_id='lesson-evidence' and f.name like o.assignment_id::text||'/%' and f.created_at>=new.checked_in)) then raise exception 'Add or update evidence during this self-learning session.';end if;
 end if;
 return new;
end $$;
create trigger verify_self_learning_evidence before update on muc_management.activities for each row execute function muc_management.verify_self_learning_evidence();

create function muc_management.notify_attendance_change() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_table_name='attendance_requests' then perform muc_management.notify('attendance-request:'||new.id,null,'Attendance correction requested',new.kind||' · '||new.reason,true);
 else perform muc_management.notify('attendance-adjustment:'||new.id,new.teacher_id,'Attendance '||lower(new.status),new.kind||' · '||new.reason,true);end if;
 return new;
end $$;
create trigger notify_attendance_request after insert on muc_management.attendance_requests for each row execute function muc_management.notify_attendance_change();
create trigger notify_attendance_adjustment after insert on muc_management.attendance_adjustments for each row execute function muc_management.notify_attendance_change();

create function public.muc_management_training_links() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare admin boolean:=muc_management.is_coordinator(); teacher uuid:=muc_management.authorized_teacher('schedule');
begin
 if not admin and teacher is null then raise insufficient_privilege;end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'calendar',case when c.failure is not null then 'Retrying' when c.synced_at is not null then 'Synced' else 'Pending' end,'meet',c.meet,'calendar_url',c.calendar_url))
 from muc_management.activities a left join lateral(select * from muc_management.training_calendar_changes j where j.activity_id=a.id order by id desc limit 1)c on true where a.kind='Training' and a.status in ('Scheduled','In Progress','Completed') and (admin or exists(select from muc_management.activity_participants p where p.activity_id=a.id and p.teacher_id=teacher and p.present))),'[]');
end $$;
revoke all on function public.muc_management_training_links() from public,anon;
grant execute on function public.muc_management_training_links() to authenticated;
notify pgrst,'reload schema';
commit;
