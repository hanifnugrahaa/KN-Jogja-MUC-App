begin;
drop function public.muc_management_correct_evaluation(uuid,int,text,jsonb,text,text);
create function public.muc_management_correct_evaluation(target uuid, expected_revision int, assessed text, ratings jsonb, notes text, reason text,
 report_fields jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b muc_management.muc_bookings; e muc_management.evaluations; points int; next_details jsonb; latest boolean; a record; month_now date;
 weights constant jsonb:='{"preparation":10,"opening":10,"technical":20,"delivery":20,"communication":10,"interaction":15,"management":10,"closing":5}';
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 if reason is null or length(btrim(reason)) not between 1 and 1500 or notes is null or length(notes)>4000 then raise exception 'A reason and valid notes are required.'; end if;
 perform pg_advisory_xact_lock(hashtext('management-muc'));
 select * into b from muc_management.muc_bookings where id=target and evaluated_at is not null and cancelled_at is null for update;
 select * into e from muc_management.evaluations where booking_id=target and score is not null for update;
 if b.id is null or e.booking_id is null or e.revision is distinct from expected_revision then raise exception 'Evaluation changed. Reload.'; end if;
 if not exists(select from muc_management.learning_units where version_id=b.version_id and group_code=b.group_code and code=assessed) then raise exception 'Invalid assessed lesson.'; end if;
 if jsonb_typeof(ratings) is distinct from 'object' or (select count(*) from jsonb_object_keys(ratings))<>8 or exists(select from jsonb_each(ratings) r where not weights ? r.key or r.value::text !~ '^[1-5]$') then raise exception 'Complete all ratings.'; end if;
 select sum(value::int*(weights->>key)::int/5) into points from jsonb_each_text(ratings);
 latest:=not exists(select from muc_management.muc_bookings later where later.teacher_id=b.teacher_id and later.version_id=b.version_id
 and later.group_code=b.group_code and later.cancelled_at is null and later.evaluated_at is not null and later.starts>b.starts);
 -- Report labels are snapshots. Booking identity and qualification keys stay tied to the session.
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
 insert into muc_management.evaluation_revisions values(target,e.revision,e.details,e.score,next_details,points,btrim(reason),auth.uid(),now());
 update muc_management.evaluations set revision=revision+1,score=points,details=next_details,actor=auth.uid() where booking_id=target;
 if latest and e.score>=60 and points<60 then
  delete from muc_management.unit_qualifications q using muc_management.learning_units u where q.teacher_id=b.teacher_id and q.unit_id=u.id
   and u.version_id=b.version_id and u.group_code=b.group_code and q.source='MUC Evaluation';
  month_now:=date_trunc('month',now() at time zone 'Asia/Jakarta')::date;
  for a in select x.* from muc_management.assignments x join muc_management.learning_units u on u.id=x.unit_id where x.teacher_id=b.teacher_id and u.version_id=b.version_id and u.group_code=b.group_code and x.state<>'cancelled' for update of x loop
   update muc_management.assignments set current_month=month_now,revision=revision+1 where id=a.id;
   insert into muc_management.assignment_history(assignment_id,actor_id,event,from_month,to_month,revision,reason)
   values(a.id,auth.uid(),'moved',a.current_month,month_now,a.revision+1,'Evaluation corrected: '||btrim(reason));
  end loop;
 elsif latest and e.score<60 and points>=60 then
  insert into muc_management.unit_qualifications(teacher_id,unit_id,actor_id,source_evaluation)
  select b.teacher_id,u.id,auth.uid(),target from muc_management.learning_units u where u.version_id=b.version_id and u.group_code=b.group_code on conflict do nothing;
  update muc_management.muc_bookings set cancelled_at=now(),cancelled_by=auth.uid(),cancellation_reason='Evaluation corrected to Pass'
   where teacher_id=b.teacher_id and version_id=b.version_id and group_code=b.group_code and cancelled_at is null and evaluated_at is null and checked_in is null;
 end if;
 return jsonb_build_object('score',points,'revision',e.revision+1);
end $$;
revoke all on function public.muc_management_correct_evaluation(uuid,int,text,jsonb,text,text,jsonb) from public,anon;
grant execute on function public.muc_management_correct_evaluation(uuid,int,text,jsonb,text,text,jsonb) to authenticated;

-- Retake booking uses the original group even when the printed lesson label changes.
create or replace function public.muc_evaluation_history() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare t uuid:=muc_management.authorized_teacher('my-evaluations'); admin boolean:=muc_management.is_coordinator();
begin
 if not admin and t is null then raise insufficient_privilege; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'version',b.version_id,'group_code',b.group_code,'details',e.details,'score',e.score,
 'publication_id',p.id,'published_at',p.published_at,'include_notes',coalesce(p.include_notes,false),
 'can_retake',g.status='Retake MUC' and not exists(select from muc_management.muc_bookings later
 where later.teacher_id=b.teacher_id and later.version_id=b.version_id and later.group_code=b.group_code
 and later.evaluated_at is not null and later.starts>b.starts)) order by b.starts desc)
 from muc_management.evaluations e join muc_management.muc_bookings b on b.id=e.booking_id
 left join muc_management.publications p on p.booking_id=b.id
 left join lateral muc_management.groups_for(b.teacher_id) g on g.version_id=b.version_id and g.group_code=b.group_code
 where e.score is not null and b.evaluated_at is not null and (admin or b.teacher_id=t)),'[]');
end $$;

notify pgrst,'reload schema';
commit;
