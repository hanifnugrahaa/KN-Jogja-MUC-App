begin;

-- A booked curriculum can outlive a version change. Other modules use their current curriculum.
create function muc_management.report_groups(b muc_management.muc_bookings)
returns table(version_id uuid,module text,group_code text,lessons text[]) language sql stable set search_path='' as $$
 select v.id,m.name,u.group_code,array_agg(u.code order by u.position)
 from muc_management.curriculum_versions v join public.muc_modules m on m.id=v.module_id
 join muc_management.learning_units u on u.version_id=v.id
 where u.group_code is not null and (v.id=b.version_id or (v.current and m.active and
  v.module_id<>(select orig.module_id from muc_management.curriculum_versions orig where orig.id=b.version_id)))
 group by v.id,m.name,u.group_code order by m.name,min(u.position)
$$;

create function muc_management.report_target(b muc_management.muc_bookings,topic text,lesson_group text)
returns uuid language plpgsql set search_path='' as $$
declare dest uuid;
begin
 select g.version_id into dest from muc_management.report_groups(b) g where g.module=topic and g.group_code=lesson_group;
 if dest is null then raise exception 'Invalid evaluation group.'; end if;
 if (dest,lesson_group) is distinct from (b.version_id,b.group_code) then
  if exists(select from muc_management.muc_bookings other where other.id<>b.id and other.teacher_id=b.teacher_id
    and other.version_id=dest and other.group_code=lesson_group and other.cancelled_at is null
    and (other.evaluated_at is null or other.starts>=b.starts)) then raise exception 'Conflicting MUC session.'; end if;
  if exists(select from muc_management.unit_qualifications q join muc_management.learning_units u on u.id=q.unit_id
    where q.teacher_id=b.teacher_id and u.version_id=dest and u.group_code=lesson_group)
    then raise exception 'Group already qualified.'; end if;
  if b.origin='Scheduled' and not exists(select from muc_management.groups_for(b.teacher_id) g
    where g.version_id=dest and g.group_code=lesson_group and cardinality(g.missing)=0)
    then raise exception 'Missing target submissions.'; end if;
 end if;
 return dest;
end $$;
revoke all on function muc_management.report_groups(muc_management.muc_bookings),
 muc_management.report_target(muc_management.muc_bookings,text,text) from public,anon,authenticated;

drop function public.muc_evaluate(uuid,text,int,text,jsonb,text,text);
drop function public.muc_evaluate_scheduled(uuid,text,int,text,jsonb,text,text);
create or replace function public.muc_evaluate(target uuid, operation text default 'open', expected_revision int default null,
 assessed text default '', ratings jsonb default '{}', notes text default '', topic text default null, lesson_group text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 dest uuid; grp text; b muc_management.muc_bookings; e muc_management.evaluations; data jsonb; choices text[];
 weights constant jsonb:='{"preparation":10,"opening":10,"technical":20,"delivery":20,"communication":10,"interaction":15,"management":10,"closing":5}';
 points int; final boolean:=operation in ('save','finish');
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtext('management-muc'));
 select * into b from muc_management.muc_bookings where id=target and cancelled_at is null for update;
 if not found then raise exception 'Booking unavailable.'; end if;
 if operation='checkout' then
  if b.checked_in is null or b.checked_out is not null then raise exception 'No active check-in.'; end if;
  update muc_management.muc_bookings set checked_out=clock_timestamp() where id=target;
  return '{}';
 end if;
 if b.evaluated_at is not null then raise exception 'Evaluation already saved.'; end if;
 if operation='checkin' and b.origin='Scheduled' then
  if b.checked_in is not null or now()<b.starts-interval '15 minutes' or now()>=b.starts+interval '2 hours' then
   raise exception 'Check-in unavailable.'; end if;
  update muc_management.muc_bookings set checked_in=clock_timestamp(),request_reason=null,requested_start=null where id=target;
  return '{}';
 end if;
 if b.origin='Scheduled' and b.checked_in is null then raise exception 'Check in before evaluating.'; end if;
 select * into e from muc_management.evaluations where booking_id=target;
 grp:=coalesce(lesson_group,e.details->>'lesson',b.group_code);
 select coalesce(btrim(topic),e.details->>'topic',m.name) into topic
 from muc_management.curriculum_versions v join public.muc_modules m on m.id=v.module_id where v.id=b.version_id;
 if operation='open' then
  -- Let the coordinator recover a draft even if the chosen group now has a conflicting session.
  select g.version_id into dest from muc_management.report_groups(b) g where g.module=topic and g.group_code=grp;
 else
  dest:=muc_management.report_target(b,topic,grp);
 end if;
 select array_agg(u.code order by u.position) into choices from muc_management.learning_units u
 where u.version_id=dest and u.group_code=grp;
 select jsonb_build_object('candidate',t.name,'topic',topic,'lesson',grp,'evaluator',public.muc_management_identity()->>'name',
 'date',(b.starts at time zone 'Asia/Jakarta')::date,'branch','Yogyakarta','override','automatic',
 'ratings',coalesce(e.details->'ratings','{}'),'notes',coalesce(e.details->>'notes',''),'assessed',coalesce(e.details->>'assessed',''),
 'mode',b.mode) into data from public.muc_teachers t where t.id=b.teacher_id;
 if operation='open' then
  return jsonb_build_object('details',data,'choices',coalesce(choices,'{}'::text[]),
   'groups',(select jsonb_agg(to_jsonb(g)) from muc_management.report_groups(b) g),'revision',coalesce(e.revision,0),'checked_out',b.checked_out is not null or b.origin='Evaluation Only');
 end if;
 if operation is null or operation not in ('draft','save','finish') or expected_revision is distinct from coalesce(e.revision,0)
  or (operation='finish' and (b.checked_in is null or b.checked_out is not null)) then raise exception 'Session changed. Reopen the evaluation.'; end if;
 if notes is null or length(notes)>4000 or assessed is null or choices is null
  or ((final or assessed<>'') and not assessed=any(choices)) then raise exception 'Invalid lesson or notes.'; end if;
 if jsonb_typeof(ratings) is distinct from 'object' or exists(
  select from jsonb_each(ratings) r where not weights ? r.key or r.value::text !~ '^[1-5]$'
 ) then raise exception 'Invalid rubric.'; end if;
 if final then
  if (select count(*) from jsonb_object_keys(ratings))<>8 then raise exception 'Complete all eight ratings.'; end if;
  if b.origin='Scheduled' and not exists(select from muc_management.groups_for(b.teacher_id) g where g.booking=target and not g.passed and cardinality(g.missing)=0) then
   raise exception 'Check group submissions before saving.'; end if;
  select sum(value::int*(weights->>key)::int/5) into points from jsonb_each_text(ratings);
 end if;
 data:=data||jsonb_build_object('ratings',ratings,'notes',notes,'assessed',assessed);
 insert into muc_management.evaluations values(target,auth.uid(),expected_revision+1,data,points)
 on conflict(booking_id) do update set revision=excluded.revision,details=excluded.details,score=excluded.score,actor=excluded.actor;
 if final then
  update muc_management.muc_bookings set version_id=dest,group_code=grp,evaluated_at=clock_timestamp(),
   checked_out=case when operation='finish' then clock_timestamp() else checked_out end where id=target;
  if points>=60 then
   insert into muc_management.unit_qualifications(teacher_id,unit_id,actor_id,reason,source_evaluation)
    select b.teacher_id,id,auth.uid(),b.origin_reason,target from muc_management.learning_units where version_id=dest and group_code=grp
    on conflict do nothing;
  end if;
 end if;
 return jsonb_build_object('revision',expected_revision+1,'score',points);
end $$;
revoke all on function public.muc_evaluate(uuid,text,int,text,jsonb,text,text,text) from public,anon;
grant execute on function public.muc_evaluate(uuid,text,int,text,jsonb,text,text,text) to authenticated;

create or replace function public.muc_management_correct_evaluation(target uuid, expected_revision int, assessed text, ratings jsonb, notes text, reason text,
 report_fields jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare dest uuid; grp text; moved boolean; b muc_management.muc_bookings; e muc_management.evaluations; points int; next_details jsonb; latest boolean; a record; month_now date;
 weights constant jsonb:='{"preparation":10,"opening":10,"technical":20,"delivery":20,"communication":10,"interaction":15,"management":10,"closing":5}';
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 if reason is null or length(btrim(reason)) not between 1 and 1500 or notes is null or length(notes)>4000 then raise exception 'A reason and valid notes are required.'; end if;
 perform pg_advisory_xact_lock(hashtext('management-muc'));
 select * into b from muc_management.muc_bookings where id=target and evaluated_at is not null and cancelled_at is null for update;
 select * into e from muc_management.evaluations where booking_id=target and score is not null for update;
 if b.id is null or e.booking_id is null or e.revision is distinct from expected_revision then raise exception 'Evaluation changed. Reload.'; end if;
 if jsonb_typeof(ratings) is distinct from 'object' or (select count(*) from jsonb_object_keys(ratings))<>8 or exists(select from jsonb_each(ratings) r where not weights ? r.key or r.value::text !~ '^[1-5]$') then raise exception 'Complete all ratings.'; end if;
 select sum(value::int*(weights->>key)::int/5) into points from jsonb_each_text(ratings);
 latest:=not exists(select from muc_management.muc_bookings later where later.teacher_id=b.teacher_id and later.version_id=b.version_id
 and later.group_code=b.group_code and later.cancelled_at is null and later.evaluated_at is not null and later.starts>b.starts);
 if report_fields is not null then
  if jsonb_typeof(report_fields) is distinct from 'object'
   or report_fields - array['candidate','topic','lesson','evaluator','date','branch'] <> '{}'::jsonb
   or exists (select from unnest(array['candidate','topic','lesson','evaluator','date','branch']) as f(key)
    where jsonb_typeof(report_fields->f.key) is distinct from 'string'
     or length(btrim(report_fields->>f.key))>120
     or (f.key<>'lesson' and btrim(report_fields->>f.key)=''))
   or report_fields->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   or (report_fields->>'date')::date is null
  then raise exception 'Invalid candidate information.'; end if;
 end if;
 next_details:=e.details||coalesce(report_fields,'{}'::jsonb)||jsonb_build_object('ratings',ratings,'notes',notes,'assessed',assessed);
 grp:=next_details->>'lesson';
 dest:=muc_management.report_target(b,next_details->>'topic',grp);
 if not exists(select from muc_management.learning_units where version_id=dest and group_code=grp and code=assessed) then raise exception 'Invalid assessed lesson.'; end if;
 moved:=(dest,grp) is distinct from (b.version_id,b.group_code);
 if moved then
  next_details:=next_details||jsonb_build_object('version_id',dest);
  update muc_management.muc_bookings set version_id=dest,group_code=grp where id=target;
 end if;
 insert into muc_management.evaluation_revisions values(target,e.revision,e.details,e.score,next_details,points,btrim(reason),auth.uid(),now());
 update muc_management.evaluations set revision=revision+1,score=points,details=next_details,actor=auth.uid() where booking_id=target;
 if e.score>=60 and (moved or (latest and points<60)) then
  delete from muc_management.unit_qualifications q using muc_management.learning_units u where q.teacher_id=b.teacher_id and q.unit_id=u.id
   and u.version_id=b.version_id and u.group_code=b.group_code and q.source='MUC Evaluation'
   and (q.source_evaluation=target or (q.source_evaluation is null and latest and not exists(
    select from muc_management.muc_bookings other join muc_management.evaluations oe on oe.booking_id=other.id
    where other.id<>target and other.teacher_id=b.teacher_id and other.version_id=b.version_id and other.group_code=b.group_code
     and other.cancelled_at is null and oe.score>=60)));
 end if;
 if latest and e.score>=60 and points<60 and not moved then
  month_now:=date_trunc('month',now() at time zone 'Asia/Jakarta')::date;
  for a in select x.* from muc_management.assignments x join muc_management.learning_units u on u.id=x.unit_id where x.teacher_id=b.teacher_id and u.version_id=b.version_id and u.group_code=b.group_code and x.state<>'cancelled' for update of x loop
   update muc_management.assignments set current_month=month_now,revision=revision+1 where id=a.id;
   insert into muc_management.assignment_history(assignment_id,actor_id,event,from_month,to_month,revision,reason)
   values(a.id,auth.uid(),'moved',a.current_month,month_now,a.revision+1,'Evaluation corrected: '||btrim(reason));
  end loop;
 end if;
 if (moved or (latest and e.score<60)) and points>=60 then
  insert into muc_management.unit_qualifications(teacher_id,unit_id,actor_id,source_evaluation)
  select b.teacher_id,u.id,auth.uid(),target from muc_management.learning_units u where u.version_id=dest and u.group_code=grp on conflict do nothing;
  update muc_management.muc_bookings set cancelled_at=now(),cancelled_by=auth.uid(),cancellation_reason='Evaluation corrected to Pass'
   where teacher_id=b.teacher_id and version_id=dest and group_code=grp and cancelled_at is null and evaluated_at is null and checked_in is null;
 end if;
 return jsonb_build_object('score',points,'revision',e.revision+1);
end $$;

create or replace function public.muc_management_correction_details(target uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 return (select jsonb_build_object('details',e.details,
 'groups',(select jsonb_agg(to_jsonb(g)) from muc_management.report_groups(b) g),'revision',e.revision,'choices',
 (select jsonb_agg(u.code order by u.position) from muc_management.learning_units u where u.version_id=b.version_id and u.group_code=b.group_code),
 'history',coalesce((select jsonb_agg(to_jsonb(r) order by r.revision desc) from muc_management.evaluation_revisions r where r.booking_id=target),'[]'::jsonb))
 from muc_management.evaluations e join muc_management.muc_bookings b on b.id=e.booking_id where e.booking_id=target and e.score is not null);
end $$;

notify pgrst,'reload schema';
commit;
