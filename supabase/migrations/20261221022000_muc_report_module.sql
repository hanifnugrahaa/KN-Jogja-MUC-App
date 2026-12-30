begin;
-- Preserve the report module through draft and final saves without changing the booking curriculum.
drop function public.muc_evaluate(uuid,text,int,text,jsonb,text);
drop function public.muc_evaluate_scheduled(uuid,text,int,text,jsonb,text);

create function public.muc_evaluate_scheduled(target uuid, operation text default 'open', expected_revision int default null,
 assessed text default '', ratings jsonb default '{}', notes text default '', topic text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 b muc_management.muc_bookings; e muc_management.evaluations; data jsonb; choices text[];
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
 if operation='checkin' then
  if b.checked_in is not null or now()<b.starts-interval '15 minutes' or now()>=b.starts+interval '2 hours' then
   raise exception 'Check-in unavailable.'; end if;
  update muc_management.muc_bookings set checked_in=clock_timestamp(),request_reason=null,requested_start=null where id=target;
  return '{}';
 end if;
 if b.checked_in is null then raise exception 'Check in before evaluating.'; end if;
 select * into e from muc_management.evaluations where booking_id=target;
 select array_agg(u.code order by u.position) into choices from muc_management.learning_units u
 where u.version_id=b.version_id and u.group_code=b.group_code;
 select jsonb_build_object('candidate',t.name,'topic',coalesce(btrim(topic),e.details->>'topic',m.name),'lesson',b.group_code,'evaluator',public.muc_management_identity()->>'name',
 'date',(b.starts at time zone 'Asia/Jakarta')::date,'branch','Yogyakarta','override','automatic',
 'ratings',coalesce(e.details->'ratings','{}'),'notes',coalesce(e.details->>'notes',''),'assessed',coalesce(e.details->>'assessed',''),
 'mode',b.mode) into data from public.muc_teachers t,muc_management.curriculum_versions v join public.muc_modules m on m.id=v.module_id
 where t.id=b.teacher_id and v.id=b.version_id;
 if operation='open' then
  return jsonb_build_object('details',data,'choices',choices,'revision',coalesce(e.revision,0),'checked_out',b.checked_out is not null);
 end if;
 if operation is null or operation not in ('draft','save','finish') or expected_revision is distinct from coalesce(e.revision,0)
  or (operation='finish' and b.checked_out is not null) then raise exception 'Session changed. Reopen the evaluation.'; end if;
 if notes is null or length(notes)>4000 or assessed is null or choices is null
  or ((final or assessed<>'') and not assessed=any(choices)) then raise exception 'Invalid lesson or notes.'; end if;
 if jsonb_typeof(ratings) is distinct from 'object' or exists(
  select from jsonb_each(ratings) r where not weights ? r.key or r.value::text !~ '^[1-5]$'
 ) then raise exception 'Invalid rubric.'; end if;
 if final then
  if (select count(*) from jsonb_object_keys(ratings))<>8 then raise exception 'Complete all eight ratings.'; end if;
  if not exists(select from muc_management.groups_for(b.teacher_id) g where g.booking=target and not g.passed and cardinality(g.missing)=0) then
   raise exception 'Check group submissions before saving.'; end if;
  select sum(value::int*(weights->>key)::int/5) into points from jsonb_each_text(ratings);
 end if;
 data:=data||jsonb_build_object('ratings',ratings,'notes',notes,'assessed',assessed);
 insert into muc_management.evaluations values(target,auth.uid(),expected_revision+1,data,points)
 on conflict(booking_id) do update set revision=excluded.revision,details=excluded.details,score=excluded.score,actor=excluded.actor;
 if final then
  update muc_management.muc_bookings set evaluated_at=clock_timestamp(),
   checked_out=case when operation='finish' then clock_timestamp() else checked_out end where id=target;
  if points>=60 then
   insert into muc_management.unit_qualifications(teacher_id,unit_id)
    select b.teacher_id,id from muc_management.learning_units where version_id=b.version_id and group_code=b.group_code
    on conflict do nothing;
  end if;
 end if;
 return jsonb_build_object('revision',expected_revision+1,'score',points);
end $$;
revoke all on function public.muc_evaluate_scheduled(uuid,text,int,text,jsonb,text,text) from public,anon,authenticated;

create function public.muc_evaluate(target uuid,operation text default 'open',expected_revision int default null,assessed text default '',ratings jsonb default '{}',notes text default '', topic text default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare b muc_management.muc_bookings; e muc_management.evaluations; data jsonb; choices text[]; points int; final boolean:=operation in ('save','finish');
 weights constant jsonb:='{"preparation":10,"opening":10,"technical":20,"delivery":20,"communication":10,"interaction":15,"management":10,"closing":5}';
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtext('management-muc'));
 select * into b from muc_management.muc_bookings where id=target and cancelled_at is null for update;
 if not found then raise exception 'Booking unavailable.'; end if;
 if topic is not null and length(btrim(topic)) not between 1 and 120 then raise exception 'Invalid module name.'; end if;
 if b.origin='Scheduled' then return public.muc_evaluate_scheduled(target,operation,expected_revision,assessed,ratings,notes,topic);end if;
 if operation='checkout' then
  if b.checked_in is null or b.checked_out is not null then raise exception 'No active check-in.'; end if;
  update muc_management.muc_bookings set checked_out=clock_timestamp() where id=target;return '{}';
 end if;
 if b.evaluated_at is not null then raise exception 'Evaluation already saved.'; end if;
 select * into e from muc_management.evaluations where booking_id=target;
 select array_agg(code order by position) into choices from muc_management.learning_units where version_id=b.version_id and group_code=b.group_code;
 select jsonb_build_object('candidate',t.name,'topic',coalesce(btrim(topic),e.details->>'topic',m.name),'lesson',b.group_code,'evaluator',public.muc_management_identity()->>'name','date',(b.starts at time zone 'Asia/Jakarta')::date,'branch','Yogyakarta','override','automatic','ratings',coalesce(e.details->'ratings','{}'),'notes',coalesce(e.details->>'notes',''),'assessed',coalesce(e.details->>'assessed',''),'mode',b.mode) into data from public.muc_teachers t,muc_management.curriculum_versions v join public.muc_modules m on m.id=v.module_id where t.id=b.teacher_id and v.id=b.version_id;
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
revoke all on function public.muc_evaluate(uuid,text,int,text,jsonb,text,text) from public,anon;
grant execute on function public.muc_evaluate(uuid,text,int,text,jsonb,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
