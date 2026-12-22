begin;
alter table muc_management.unit_qualifications add column source text not null default 'MUC Evaluation',
 add column reason text, add column actor_id uuid, add column source_evaluation uuid;
create table muc_management.evaluation_revisions(
 booking_id uuid not null references muc_management.evaluations,
 revision integer not null, previous_details jsonb not null, previous_score int not null,
 next_details jsonb not null, next_score int not null, reason text not null,
 actor_id uuid not null, changed_at timestamptz not null default now(), primary key(booking_id,revision)
);
alter table muc_management.evaluation_revisions enable row level security;
revoke all on muc_management.evaluation_revisions from public,anon,authenticated;

create function public.muc_management_grant(target_teacher uuid, target_version uuid, lesson_group text, reason text,
 source text default 'Coordinator Grant', historical_report uuid default null, effective_date date default (now() at time zone 'Asia/Jakarta')::date)
returns integer language plpgsql security definer set search_path='' as $$
declare unit_count int; report jsonb; group_units uuid[];
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 if reason is null or length(btrim(reason)) not between 1 and 1500 or source not in ('Coordinator Grant','Historical Evaluation')
 or effective_date is null or effective_date>(now() at time zone 'Asia/Jakarta')::date then raise exception 'Provide a valid reason, date and source.'; end if;
 perform pg_advisory_xact_lock(hashtext('management-muc'));
 if not exists(select from public.muc_teachers where id=target_teacher and active) then raise exception 'Teacher unavailable.'; end if;
 select array_agg(id) into group_units from muc_management.learning_units where version_id=target_version and group_code is not distinct from lesson_group;
 if group_units is null then raise exception 'Invalid lesson group.'; end if;
 if exists(select from muc_management.unit_qualifications where teacher_id=target_teacher and unit_id=any(group_units)) then raise exception 'Group already qualified.'; end if;
 if exists(select from muc_management.muc_bookings where teacher_id=target_teacher and version_id=target_version and group_code=lesson_group and cancelled_at is null and evaluated_at is null) then raise exception 'Resolve the active booking first.'; end if;
 if source='Historical Evaluation' then
  select evaluation into report from public.muc_shared_evaluations where id=historical_report;
  if report is null then select evaluation into report from public.muc_private_evaluations where id=historical_report; end if;
  if report is null then raise exception 'Historical report unavailable.'; end if;
  if not exists(select from public.muc_teachers where id=target_teacher and lower(name)=lower(report->>'candidate')) then raise exception 'Historical teacher does not match.'; end if;
  if not exists(select from public.muc_modules m join muc_management.curriculum_versions v on v.module_id=m.id where v.id=target_version and lower(m.name)=lower(report->>'topic')) then raise exception 'Historical module does not match.'; end if;
  if (select count(*) from jsonb_each_text(report->'ratings') where key in ('preparation','opening','technical','delivery','communication','interaction','management','closing') and value ~ '^[1-5]$')<>8 or
   (select sum(value::int* (('{"preparation":10,"opening":10,"technical":20,"delivery":20,"communication":10,"interaction":15,"management":10,"closing":5}'::jsonb)->>key)::int/5) from jsonb_each_text(report->'ratings'))<60 then raise exception 'Historical evaluation did not pass.'; end if;
 end if;
 insert into muc_management.unit_qualifications(teacher_id,unit_id,granted_at,source,reason,actor_id,source_evaluation)
 select target_teacher,u,(effective_date::timestamp at time zone 'Asia/Jakarta'),source,btrim(reason),auth.uid(),historical_report from unnest(group_units) u;
 get diagnostics unit_count=row_count;
 return unit_count;
end $$;
revoke all on function public.muc_management_grant(uuid,uuid,text,text,text,uuid,date) from public,anon;
grant execute on function public.muc_management_grant(uuid,uuid,text,text,text,uuid,date) to authenticated;

create function public.muc_management_correct_evaluation(target uuid, expected_revision int, assessed text, ratings jsonb, notes text, reason text)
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
 next_details:=e.details||jsonb_build_object('ratings',ratings,'notes',notes,'assessed',assessed);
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
revoke all on function public.muc_management_correct_evaluation(uuid,int,text,jsonb,text,text) from public,anon;
grant execute on function public.muc_management_correct_evaluation(uuid,int,text,jsonb,text,text) to authenticated;

create function public.muc_management_correction_details(target uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 return (select jsonb_build_object('details',e.details,'revision',e.revision,'choices',
 (select jsonb_agg(u.code order by u.position) from muc_management.learning_units u where u.version_id=b.version_id and u.group_code=b.group_code),
 'history',coalesce((select jsonb_agg(to_jsonb(r) order by r.revision desc) from muc_management.evaluation_revisions r where r.booking_id=target),'[]'::jsonb))
 from muc_management.evaluations e join muc_management.muc_bookings b on b.id=e.booking_id where e.booking_id=target and e.score is not null);
end $$;
revoke all on function public.muc_management_correction_details(uuid) from public,anon;
grant execute on function public.muc_management_correction_details(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
