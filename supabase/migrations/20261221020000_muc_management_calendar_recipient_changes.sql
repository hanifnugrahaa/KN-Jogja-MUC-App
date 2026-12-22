begin;
create function muc_management.refresh_calendar_attendees() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_table_name='teacher_access' then
  if old.user_id is not distinct from new.user_id then return new;end if;
  insert into muc_management.calendar_changes(booking,action,starts,previous_start)
   select b.id,'Rescheduled',b.starts,b.starts from muc_management.muc_bookings b where b.teacher_id=new.teacher_id and b.origin='Scheduled' and b.cancelled_at is null and b.starts>now();
  insert into muc_management.training_calendar_changes(activity_id,action,starts)
   select a.id,'Rescheduled',a.starts from muc_management.activities a join muc_management.activity_participants p on p.activity_id=a.id where p.teacher_id=new.teacher_id and p.present and a.kind='Training' and a.status='Scheduled' and a.starts>now();
 elsif old.present is distinct from new.present then
  insert into muc_management.training_calendar_changes(activity_id,action,starts)
   select a.id,'Rescheduled',a.starts from muc_management.activities a where a.id=new.activity_id and a.kind='Training' and a.status='Scheduled' and a.starts>now();
 end if;
 return new;
end $$;
create trigger refresh_teacher_calendar after update of user_id on muc_management.teacher_access for each row execute function muc_management.refresh_calendar_attendees();
create trigger refresh_training_calendar after update of present on muc_management.activity_participants for each row execute function muc_management.refresh_calendar_attendees();
notify pgrst,'reload schema';
commit;
