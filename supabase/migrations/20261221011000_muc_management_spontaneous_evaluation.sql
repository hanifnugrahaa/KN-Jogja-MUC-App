begin;
alter table muc_management.muc_bookings add column origin text not null default 'Scheduled' check(origin in ('Scheduled','Start MUC Session','Record Past Session','Evaluation Only')),
 add column origin_reason text,add column session_end timestamptz;
alter table muc_management.muc_bookings drop constraint muc_bookings_starts_fkey;
drop index muc_management.muc_one_slot;
create unique index muc_one_slot on muc_management.muc_bookings(starts) where cancelled_at is null and origin<>'Evaluation Only';
create function muc_management.scheduled_slot_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if new.origin='Scheduled' and not exists(select from muc_management.muc_slots where starts=new.starts) then raise exception 'Scheduled slot unavailable.'; end if;
 return new;
end $$;
create trigger scheduled_slot_guard before insert or update on muc_management.muc_bookings for each row execute function muc_management.scheduled_slot_guard();
create or replace function muc_management.enqueue_calendar() returns trigger language plpgsql set search_path='' as $$
begin
 if new.origin<>'Scheduled' then return new; end if;
 if tg_op='INSERT' then insert into muc_management.calendar_changes(booking,action,starts) values(new.id,'Booked',new.starts);
 elsif old.cancelled_at is null and new.cancelled_at is not null then insert into muc_management.calendar_changes(booking,action,starts) values(new.id,'Cancelled',new.starts);
 elsif new.starts<>old.starts then insert into muc_management.calendar_changes(booking,action,starts,previous_start) values(new.id,'Rescheduled',new.starts,old.starts);end if;
 return new;
end $$;
create or replace function muc_management.muc_activity_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if new.origin<>'Evaluation Only' and new.cancelled_at is null and (tg_op='INSERT' or new.starts is distinct from old.starts) then
  perform pg_advisory_xact_lock(hashtext('management-muc'));
  if exists(select from muc_management.activities a where a.status in ('Scheduled','In Progress') and a.starts<coalesce(new.session_end,new.starts+interval '2 hours') and a.ends>new.starts and (a.kind='Training' or exists(select from muc_management.activity_participants p where p.activity_id=a.id and p.teacher_id=new.teacher_id and p.present))) then raise exception 'Activity time conflict.'; end if;
 end if;
 return new;
end $$;
create or replace function muc_management.activity_conflict(target_teacher uuid, starts_at timestamptz, ends_at timestamptz, is_training boolean, except_activity uuid default null)
returns boolean language sql stable set search_path='' as $$
 select exists(select from muc_management.activities a where a.status in ('Scheduled','In Progress') and a.id is distinct from except_activity and a.starts<ends_at and a.ends>starts_at and ((is_training and a.kind='Training') or exists(select from muc_management.activity_participants p where p.activity_id=a.id and p.teacher_id=target_teacher and p.present)))
 or exists(select from muc_management.muc_bookings b where b.origin<>'Evaluation Only' and b.cancelled_at is null and b.starts<ends_at and coalesce(b.session_end,b.starts+interval '2 hours')>starts_at and (is_training or b.teacher_id=target_teacher))
$$;
create function public.muc_management_evaluation_groups() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 return coalesce((select jsonb_agg(to_jsonb(r) order by module,group_code) from (select distinct v.id version_id,m.name module,u.group_code from muc_management.curriculum_versions v join public.muc_modules m on m.id=v.module_id and m.active join muc_management.learning_units u on u.version_id=v.id where u.group_code is not null) r),'[]');
end $$;
create function public.muc_management_new_evaluation(target_teacher uuid,curriculum uuid,lesson_group text,session_mode text,evaluation_origin text,reason text,actual_start timestamptz default null,actual_end timestamptz default null) returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid; begins timestamptz; ends timestamptz;
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 if evaluation_origin not in ('Start MUC Session','Record Past Session','Evaluation Only') or reason is null or length(btrim(reason)) not between 1 and 1500 then raise exception 'Choose an evaluation type and enter a reason.'; end if;
 if not exists(select from public.muc_teachers where id=target_teacher and active) or not exists(select from muc_management.learning_units where version_id=curriculum and group_code=lesson_group) then raise exception 'Invalid teacher or group.'; end if;
 perform pg_advisory_xact_lock(hashtext('management-muc'));
 if exists(select from muc_management.unit_qualifications q join muc_management.learning_units u on u.id=q.unit_id where q.teacher_id=target_teacher and u.version_id=curriculum and u.group_code=lesson_group) then raise exception 'Group already qualified.'; end if;
 if evaluation_origin='Start MUC Session' then begins:=clock_timestamp();ends:=begins+interval '2 hours';
 elsif evaluation_origin='Record Past Session' then begins:=actual_start;ends:=actual_end;if begins is null or ends is null or begins>=ends or ends>clock_timestamp() or ends>begins+interval '2 hours' then raise exception 'Enter valid historical attendance.'; end if;
 else begins:=coalesce(actual_start,clock_timestamp());ends:=begins;if begins>clock_timestamp() then raise exception 'Evaluation date cannot be in the future.'; end if; end if;
 if evaluation_origin<>'Evaluation Only' and muc_management.activity_conflict(target_teacher,begins,ends,true) then raise exception 'Activity time conflict.'; end if;
 if evaluation_origin<>'Evaluation Only' and exists(select from muc_management.recap_periods where month=date_trunc('month',begins at time zone 'Asia/Jakarta')::date and status='Finalized') then raise exception 'Reopen the finalized period first.'; end if;
 insert into muc_management.muc_bookings(starts,teacher_id,version_id,group_code,mode,booked_by,origin,origin_reason,session_end,checked_in,checked_out)
 values(begins,target_teacher,curriculum,lesson_group,session_mode,auth.uid(),evaluation_origin,btrim(reason),ends,case when evaluation_origin<>'Evaluation Only' then begins end,case when evaluation_origin='Record Past Session' then ends end) returning id into result;
 return result;
end $$;

alter function public.muc_evaluate(uuid,text,int,text,jsonb,text) rename to muc_evaluate_scheduled;
revoke all on function public.muc_evaluate_scheduled(uuid,text,int,text,jsonb,text) from public,anon,authenticated;
create function public.muc_evaluate(target uuid,operation text default 'open',expected_revision int default null,assessed text default '',ratings jsonb default '{}',notes text default '') returns jsonb language plpgsql security definer set search_path='' as $$
declare b muc_management.muc_bookings; e muc_management.evaluations; data jsonb; choices text[]; points int; final boolean:=operation in ('save','finish');
 weights constant jsonb:='{"preparation":10,"opening":10,"technical":20,"delivery":20,"communication":10,"interaction":15,"management":10,"closing":5}';
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtext('management-muc'));
 select * into b from muc_management.muc_bookings where id=target and cancelled_at is null for update;
 if not found then raise exception 'Booking unavailable.'; end if;
 if b.origin='Scheduled' then return public.muc_evaluate_scheduled(target,operation,expected_revision,assessed,ratings,notes);end if;
 if operation='checkout' then
  if b.checked_in is null or b.checked_out is not null then raise exception 'No active check-in.'; end if;
  update muc_management.muc_bookings set checked_out=clock_timestamp() where id=target;return '{}';
 end if;
 if b.evaluated_at is not null then raise exception 'Evaluation already saved.'; end if;
 select * into e from muc_management.evaluations where booking_id=target;
 select array_agg(code order by position) into choices from muc_management.learning_units where version_id=b.version_id and group_code=b.group_code;
 select jsonb_build_object('candidate',t.name,'topic',m.name,'lesson',b.group_code,'evaluator',public.muc_management_identity()->>'name','date',(b.starts at time zone 'Asia/Jakarta')::date,'branch','Yogyakarta','override','automatic','ratings',coalesce(e.details->'ratings','{}'),'notes',coalesce(e.details->>'notes',''),'assessed',coalesce(e.details->>'assessed',''),'mode',b.mode) into data from public.muc_teachers t,muc_management.curriculum_versions v join public.muc_modules m on m.id=v.module_id where t.id=b.teacher_id and v.id=b.version_id;
 if operation='open' then return jsonb_build_object('details',data,'choices',choices,'revision',coalesce(e.revision,0),'checked_out',b.checked_out is not null or b.origin='Evaluation Only');end if;
 if operation not in ('draft','save','finish') or expected_revision is distinct from coalesce(e.revision,0) or (operation='finish' and (b.checked_in is null or b.checked_out is not null)) then raise exception 'Session changed.'; end if;
 if notes is null or length(notes)>4000 or assessed is null or ((final or assessed<>'') and not assessed=any(choices)) then raise exception 'Invalid lesson or notes.';end if;
 if jsonb_typeof(ratings) is distinct from 'object' or exists(select from jsonb_each(ratings) r where not weights?r.key or r.value::text !~ '^[1-5]$') then raise exception 'Invalid rubric.';end if;
 if final then if (select count(*) from jsonb_object_keys(ratings))<>8 then raise exception 'Complete all eight ratings.';end if;select sum(value::int*(weights->>key)::int/5) into points from jsonb_each_text(ratings);end if;
 data:=data||jsonb_build_object('ratings',ratings,'notes',notes,'assessed',assessed);
 insert into muc_management.evaluations values(target,auth.uid(),expected_revision+1,data,points) on conflict(booking_id) do update set revision=excluded.revision,details=excluded.details,score=excluded.score,actor=excluded.actor;
 if final then
  update muc_management.muc_bookings set evaluated_at=clock_timestamp(),checked_out=case when operation='finish' then clock_timestamp() else checked_out end where id=target;
  if points>=60 then insert into muc_management.unit_qualifications(teacher_id,unit_id,source,actor_id,reason,source_evaluation) select b.teacher_id,id,'MUC Evaluation',auth.uid(),b.origin_reason,target from muc_management.learning_units where version_id=b.version_id and group_code=b.group_code on conflict do nothing;end if;
 end if;
 return jsonb_build_object('revision',expected_revision+1,'score',points);
end $$;

alter function public.muc_agenda() rename to muc_agenda_base;
revoke all on function public.muc_agenda_base() from public,anon,authenticated;
create function public.muc_agenda() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare data jsonb:=public.muc_agenda_base();
begin
 return data||jsonb_build_object('available',coalesce((select jsonb_agg(s order by s) from jsonb_array_elements_text(data->'available') s
 where not exists(select from muc_management.activities a where a.kind='Training' and a.status in ('Scheduled','In Progress') and a.starts<s::timestamptz+interval '2 hours' and a.ends>s::timestamptz)),'[]'::jsonb),
 'bookings',coalesce((select jsonb_agg(r||jsonb_build_object('origin',b.origin) order by b.starts) from jsonb_array_elements(data->'bookings') r join muc_management.muc_bookings b on b.id=(r->>'id')::uuid where not(b.origin='Evaluation Only' and b.evaluated_at is not null)),'[]'::jsonb));
end $$;
revoke all on function public.muc_agenda() from public,anon;
grant execute on function public.muc_agenda() to authenticated;

create or replace view muc_management.attendance_source as
 select b.id,b.teacher_id,'MUC'::text kind,b.starts,coalesce(b.session_end,b.starts+interval '2 hours') ends,b.checked_in,b.checked_out,true location_verified,m.name||' · '||b.group_code details
 from muc_management.muc_bookings b join muc_management.curriculum_versions v on v.id=b.version_id join public.muc_modules m on m.id=v.module_id where b.origin<>'Evaluation Only' and b.cancelled_at is null and (b.checked_in is not null or coalesce(b.session_end,b.starts+interval '2 hours')<=now())
 union all select a.id,p.teacher_id,a.kind,a.starts,a.ends,a.checked_in,a.checked_out,case when a.kind='Training' then true else coalesce(s.in_verified and s.out_verified,false) end,
 coalesce((select string_agg(m.name||' · '||u.code,', ' order by m.name,u.position) from muc_management.activity_units au join muc_management.learning_units u on u.id=au.unit_id join muc_management.curriculum_versions v on v.id=u.version_id join public.muc_modules m on m.id=v.module_id where au.activity_id=a.id),'')
 from muc_management.activities a join muc_management.activity_participants p on p.activity_id=a.id and p.present left join muc_management.self_learning_verification s on s.activity_id=a.id where a.status in ('Scheduled','In Progress','Completed') and (a.checked_in is not null or a.ends<=now());

revoke all on function public.muc_management_evaluation_groups(),public.muc_management_new_evaluation(uuid,uuid,text,text,text,text,timestamptz,timestamptz),public.muc_evaluate(uuid,text,int,text,jsonb,text) from public,anon;
grant execute on function public.muc_management_evaluation_groups(),public.muc_management_new_evaluation(uuid,uuid,text,text,text,text,timestamptz,timestamptz),public.muc_evaluate(uuid,text,int,text,jsonb,text) to authenticated;
notify pgrst,'reload schema';
commit;
