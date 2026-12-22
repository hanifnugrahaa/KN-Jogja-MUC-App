-- Run inside the generated transaction after the reviewed source manifests are loaded.
-- Suppress live notifications for historical activity; do not suppress validation or completion triggers.
alter table muc_management.assignment_history disable trigger notify_assignment;
alter table muc_management.submissions disable trigger notify_submission;
do $$
declare actor uuid; item record; module_id_value uuid; version_id_value uuid;
 teacher_id_value uuid; unit_id_value uuid; task_id uuid; source_row record;
 latest record; oldest record; revision_value int; report jsonb; points int; group_units int;
begin
 select id into strict actor from auth.users where email='hanif.ardiyanta@kodingnext.com';
 if exists(select from import_report_snapshot expected left join public.muc_private_evaluations actual on actual.id=expected.id and actual.owner_id=actor where actual.evaluation is distinct from expected.evaluation) then
  raise exception 'Historical report changed or is missing. Refresh and review the production snapshot before importing.';
 end if;
 for item in select * from import_catalog loop
  select id into strict module_id_value from public.muc_modules where name=item.name and active;
  select id into version_id_value from muc_management.curriculum_versions where module_id=module_id_value and current;
  if version_id_value is null then
   perform muc_management.build_curriculum(module_id_value,item.category,1,'Initial historical curriculum mapping');
  elsif not exists(select from muc_management.curriculum_versions where id=version_id_value and category=item.category and version=1) then
   raise exception 'Review current curriculum before importing %',item.name;
  end if;
 end loop;
 for item in select distinct teacher,module,unit from import_learning loop
  select id into strict teacher_id_value from public.muc_teachers where name=item.teacher and active;
  select u.id into strict unit_id_value from muc_management.learning_units u join muc_management.curriculum_versions v on v.id=u.version_id join public.muc_modules m on m.id=v.module_id
   where m.name=item.module and m.active and v.current and u.code=item.unit;
  select * into oldest from import_learning x where (x.teacher,x.module,x.unit)=(item.teacher,item.module,item.unit) order by submitted,source_row limit 1;
  select * into latest from import_learning x where (x.teacher,x.module,x.unit)=(item.teacher,item.module,item.unit) order by submitted desc,source_row desc limit 1;
  select id into task_id from muc_management.assignments where teacher_id=teacher_id_value and unit_id=unit_id_value and state<>'cancelled';
  if task_id is not null then
   if exists(select from muc_management.submissions where assignment_id=task_id and submitted_at=latest.submitted and drive=latest.drive) then continue;end if;
   raise exception 'Existing assignment conflicts with historical source: % % %',item.teacher,item.module,item.unit;
  end if;
  insert into muc_management.assignments(teacher_id,unit_id,batch_id,original_month,current_month,assigned_by,state)
   values(teacher_id_value,unit_id_value,gen_random_uuid(),date_trunc('month',oldest.submitted at time zone 'Asia/Jakarta')::date,date_trunc('month',oldest.submitted at time zone 'Asia/Jakarta')::date,actor,'completed') returning id into task_id;
  insert into muc_management.assignment_history(assignment_id,actor_id,event,to_month,revision,reason)
   values(task_id,actor,'assigned',date_trunc('month',oldest.submitted at time zone 'Asia/Jakarta')::date,1,'Historical Google Form response; month inferred from first submission date, original assignment date unavailable.');
  revision_value:=0;
  for source_row in select * from import_learning x where (x.teacher,x.module,x.unit)=(item.teacher,item.module,item.unit) order by submitted,source_row loop
   revision_value:=revision_value+1;
   if source_row.source_row<>latest.source_row then
    insert into muc_management.submission_versions(assignment_id,revision,drive,files,submitted_at,submitted_by)
     values(task_id,revision_value,source_row.drive,'[]',source_row.submitted,null);
   end if;
  end loop;
  insert into muc_management.submissions(assignment_id,drive,revision,submitted_at,submitted_by,files)
   values(task_id,latest.drive,revision_value,latest.submitted,null,'[]');
  update muc_management.assignments a set task_completed_at=q.granted_at
   from muc_management.unit_qualifications q where a.id=task_id and q.teacher_id=a.teacher_id and q.unit_id=a.unit_id;
 end loop;
 for item in select * from import_grants loop
  select id into strict teacher_id_value from public.muc_teachers where name=item.teacher and active;
  select v.id into strict version_id_value from muc_management.curriculum_versions v join public.muc_modules m on m.id=v.module_id where m.name=item.module and m.active and v.current;
  select evaluation into strict report from public.muc_private_evaluations where id=item.report_id and owner_id=actor;
  if report->>'candidate'<>item.teacher or (report->>'date')::date<>item.report_date then raise exception 'Mismatched historical source %',item.report_id;end if;
  if (select count(*) from jsonb_each_text(report->'ratings') where key in ('preparation','opening','technical','delivery','communication','interaction','management','closing') and value ~ '^[1-5]$')<>8 then raise exception 'Invalid historical ratings';end if;
  select sum(value::int*('{"preparation":10,"opening":10,"technical":20,"delivery":20,"communication":10,"interaction":15,"management":10,"closing":5}'::jsonb->>key)::int/5) into points from jsonb_each_text(report->'ratings');
  if points is distinct from item.score or points<60 then raise exception 'Invalid historical score';end if;
  select count(*) into group_units from muc_management.learning_units where version_id=version_id_value and group_code=item.lesson_group;
  if group_units=0 then raise exception 'Unknown historical group';end if;
  if exists(select from muc_management.muc_bookings where teacher_id=teacher_id_value and version_id=version_id_value and group_code=item.lesson_group and cancelled_at is null and evaluated_at is null) then raise exception 'Active booking needs review';end if;
  insert into muc_management.unit_qualifications(teacher_id,unit_id,granted_at,source,reason,actor_id,source_evaluation)
   select teacher_id_value,u.id,item.report_date::timestamp at time zone 'Asia/Jakarta','Historical Evaluation',item.reason,actor,item.report_id
   from muc_management.learning_units u where u.version_id=version_id_value and u.group_code=item.lesson_group on conflict do nothing;
 end loop;
end $$;
alter table muc_management.assignment_history enable trigger notify_assignment;
alter table muc_management.submissions enable trigger notify_submission;
