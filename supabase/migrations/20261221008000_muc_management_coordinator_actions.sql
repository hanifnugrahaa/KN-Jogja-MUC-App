begin;
create function public.muc_management_booking_groups(target_teacher uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 return coalesce((select jsonb_agg(to_jsonb(g) order by module,group_code) from muc_management.groups_for(target_teacher) g),'[]');
end $$;
create function public.muc_management_book_for(target_teacher uuid,slot_time timestamptz,curriculum uuid,lesson_group text,session_mode text) returns uuid language plpgsql security definer set search_path='' as $$
declare g record; result uuid;
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtext('management-muc'));
 if not exists(select from public.muc_teachers where id=target_teacher and active) then raise exception 'Teacher unavailable.'; end if;
 select * into g from muc_management.groups_for(target_teacher) where version_id=curriculum and group_code=lesson_group;
 if not found or g.status not in ('Ready to MUC','Retake MUC') then raise exception 'This group is not ready for booking.'; end if;
 if not exists(select from muc_management.muc_slots where starts=slot_time and active and starts>clock_timestamp()) then raise exception 'Slot unavailable.'; end if;
 if not exists(select from public.muc_modules m join muc_management.curriculum_versions v on v.module_id=m.id where v.id=curriculum and m.active) then raise exception 'Module inactive.'; end if;
 insert into muc_management.muc_bookings(starts,teacher_id,version_id,group_code,mode,booked_by) values(slot_time,target_teacher,curriculum,lesson_group,session_mode,auth.uid()) returning id into result;
 return result;
end $$;

-- An inactive teacher retains their academic identity and all history.
create function public.muc_management_set_teacher_active(target_teacher uuid,active_state boolean,reason text) returns void language plpgsql security definer set search_path='' as $$
declare old_active boolean;
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 if active_state is null or reason is null or length(btrim(reason)) not between 1 and 500 then raise exception 'Reason required.'; end if;
 perform pg_advisory_xact_lock(hashtext('management-muc'));
 select active into old_active from public.muc_teachers where id=target_teacher for update;
 if not found then raise exception 'Teacher unavailable.'; end if;
 if old_active=active_state then return; end if;
 update public.muc_teachers set active=active_state where id=target_teacher;
 insert into muc_management.access_audit(actor_id,teacher_id,action) values(auth.uid(),target_teacher,case when active_state then 'Reactivated: ' else 'Deactivated: ' end||btrim(reason));
 if not active_state then
  update muc_management.muc_bookings set cancelled_at=now(),cancelled_by=auth.uid(),cancellation_reason='Teacher inactive: '||btrim(reason) where teacher_id=target_teacher and starts>now() and cancelled_at is null and evaluated_at is null;
  update muc_management.activities a set status='Cancelled',decision_reason='Teacher inactive: '||btrim(reason) where a.starts>now() and a.status in ('Requested','Scheduled') and exists(select from muc_management.activity_participants p where p.activity_id=a.id and p.teacher_id=target_teacher) and (a.kind='Self Learning' or (select count(*) from muc_management.activity_participants p where p.activity_id=a.id and p.present)=1);
  update muc_management.activity_participants p set present=false from muc_management.activities a where a.id=p.activity_id and p.teacher_id=target_teacher and a.starts>now() and a.status in ('Requested','Scheduled');
 end if;
end $$;
revoke all on function public.muc_management_booking_groups(uuid),public.muc_management_book_for(uuid,timestamptz,uuid,text,text),public.muc_management_set_teacher_active(uuid,boolean,text) from public,anon;
grant execute on function public.muc_management_booking_groups(uuid),public.muc_management_book_for(uuid,timestamptz,uuid,text,text),public.muc_management_set_teacher_active(uuid,boolean,text) to authenticated;
notify pgrst,'reload schema';
commit;
