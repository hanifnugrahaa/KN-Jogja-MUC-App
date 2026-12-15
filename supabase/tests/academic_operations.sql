begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('51000000-0000-4000-8000-000000000001','academic-coordinator@test.example',now()),
 ('51000000-0000-4000-8000-000000000002','academic-teacher@test.example',now()),
 ('51000000-0000-4000-8000-000000000003','academic-other@test.example',now());
insert into public.muc_trainers(email) values('academic-coordinator@test.example');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"51000000-0000-4000-8000-000000000001","email":"academic-coordinator@test.example"}',true);

do $$
declare teacher uuid; other_teacher uuid; module uuid; student_a uuid; student_b uuid; session uuid;
  revision uuid; entries jsonb; details jsonb; entry public.muc_attendance; original_timestamp timestamptz; other_session uuid;
  session_date date := (now() at time zone 'Asia/Jakarta')::date-120;
begin
  insert into public.muc_teachers(name,email,employment_type) values('Academic Test Teacher','academic-teacher@test.example','part_time') returning id into teacher;
  insert into public.muc_teachers(name,email,employment_type) values('Academic Other Teacher','academic-other@test.example','part_time') returning id into other_teacher;
  insert into public.muc_modules(name,track) values('Academic Test Module','JK') returning id into module;
  insert into public.muc_students(name) values('Academic Student A') returning id into student_a;
  insert into public.muc_students(name) values('Academic Student B') returning id into student_b;
  details := jsonb_build_object('session_date',session_date,'teacher_id',teacher,'module_id',module,
    'room','pink','start_minute',540,'end_minute',600,'kind','Regular','term','Test term',
    'lesson_number',1,'students',jsonb_build_array(jsonb_build_object('student_id',student_a),jsonb_build_object('student_id',student_b)));
  session := public.muc_save_session(details);
  select s.revision into revision from public.muc_sessions s where s.id=session;
  select jsonb_agg(jsonb_build_object('id',a.id,'mode','Regular','presence','present','lesson_number',1)) into entries
    from public.muc_attendance a where a.session_id=session;
  perform public.muc_record_attendance(session,revision,entries,true);
  if (select classes from public.muc_teacher_activity a where a.session_id=session) <> 1 then raise exception 'Two students produced more than one class'; end if;
  if (select category from public.muc_teacher_activity a where a.session_id=session) <> 'Regular JK' then raise exception 'Wrong module category'; end if;
  begin
    perform public.muc_record_attendance(session,revision,entries,true);
    raise exception 'A stale save overwrote finalized attendance';
  exception when raise_exception then if sqlerrm not like 'This session changed.%' then raise; end if;
  end;
  select s.revision into revision from public.muc_sessions s where s.id=session;
  select recorded_at into original_timestamp from public.muc_attendance a where a.session_id=session limit 1;
  perform public.muc_record_attendance(session,revision,entries,true,false,null,'Corrected note','Coordinator test correction');
  if (select recorded_at from public.muc_attendance a where a.session_id=session limit 1) is distinct from original_timestamp then
    raise exception 'Saving notes changed the original attendance timestamp';
  end if;
  update public.muc_modules set track='LK' where id=module;
  if (select track from public.muc_sessions where id=session) <> 'JK' then raise exception 'Module edit rewrote historical category'; end if;
  details := details || jsonb_build_object('start_minute',600,'end_minute',660,'lesson_number',2);
  other_session := public.muc_save_session(details);
  select s.revision into revision from public.muc_sessions s where s.id=other_session;
  select jsonb_agg(jsonb_build_object('id',a.id,'mode','Regular','presence','absent','lesson_number',2)) into entries from public.muc_attendance a where a.session_id=other_session;
  perform public.muc_record_attendance(other_session,revision,entries,true);
  if (select classes from public.muc_teacher_activity a where a.session_id=other_session) <> 0 then raise exception 'All absent regular class earned credit'; end if;
  if (select state from public.muc_sessions where id=other_session) <> 'no_show' then raise exception 'All-absent session not finalized as no-show'; end if;
  details := details || jsonb_build_object('start_minute',660,'end_minute',720,'kind','MU','lesson_number',3);
  other_session := public.muc_save_session(details);
  select s.revision into revision from public.muc_sessions s where s.id=other_session;
  perform public.muc_cancel_session(other_session,revision,'Student cancelled the make-up class');
  if not (select cancellation from public.muc_teacher_activity a where a.session_id=other_session) then raise exception 'MU cancellation missing'; end if;
  if (select classes from public.muc_teacher_activity a where a.session_id=other_session) <> 0 then raise exception 'Cancelled class earned class credit'; end if;
  select s.revision into revision from public.muc_sessions s where s.id=other_session;
  perform public.muc_set_compensation(other_session,revision,'approved',50000);
  if (select compensation_rupiah from public.muc_teacher_activity a where a.session_id=other_session) <> 50000 then raise exception 'Compensation not recorded'; end if;
  details := details || jsonb_build_object('kind','CU','students',jsonb_build_array(jsonb_build_object('student_id',student_a)));
  other_session := public.muc_save_session(details);
  select s.revision into revision from public.muc_sessions s where s.id=other_session;
  select jsonb_agg(jsonb_build_object('id',a.id,'mode','CU','presence','present','lesson_number',1)) into entries
    from public.muc_attendance a where a.session_id=other_session;
  begin
    perform public.muc_record_attendance(other_session,revision,entries,true);
    raise exception 'A student completed the same enrollment lesson twice';
  exception when unique_violation then null; end;
  entries := jsonb_build_array((entries->0)||jsonb_build_object('lesson_number',2));
  perform public.muc_record_attendance(other_session,revision,entries,true);
  if (select classes from public.muc_teacher_activity a where a.session_id=other_session) <> 1 then raise exception 'Catch-up attendance not counted'; end if;
  details := details || jsonb_build_object('start_minute',720,'end_minute',810,'kind','Training','students','[]'::jsonb);
  other_session := public.muc_save_session(details);
  select s.revision into revision from public.muc_sessions s where s.id=other_session;
  perform public.muc_record_attendance(other_session,revision,'[]',true,true,90);
  if (select minutes from public.muc_teacher_activity a where a.session_id=other_session) <> 90 then raise exception 'Training minutes incorrect'; end if;
  details := details || jsonb_build_object('teacher_id',other_teacher,'start_minute',810,'end_minute',870,'kind','Trial',
    'students',jsonb_build_array(jsonb_build_object('student_id',student_b)));
  other_session := public.muc_save_session(details);
  perform set_config('academic_test.session',session::text,true);
  perform set_config('academic_test.other_session',other_session::text,true);
  perform set_config('academic_test.teacher',teacher::text,true);
  perform set_config('academic_test.other_teacher',other_teacher::text,true);
  perform set_config('academic_test.module',module::text,true);
  insert into public.muc_weekly_classes(weekday,room,start_minute,end_minute,teacher,module,term,lesson,status,students)
  values(extract(isodow from session_date+7),'purple',1080,1095,'Academic Test Teacher','Academic Test Module','Generated term','1','Reguler',array['Academic Student A']);
  perform set_config('academic_test.generated_date',(session_date+7)::text,true);
  begin
    details := details || jsonb_build_object('start_minute',750,'end_minute',780,'room','blue','kind','MUC','facilitator_id',teacher);
    perform public.muc_save_session(details);
    raise exception 'Facilitator double-booking was accepted';
  exception when exclusion_violation then null; end;
  perform public.muc_save_availability(teacher,(now() at time zone 'Asia/Jakarta')::date,
    (now() at time zone 'Asia/Jakarta')::date,array[1,2,3,4,5,6,7],600,660,true);
  if (select status from public.muc_teacher_readiness((now() at time zone 'Asia/Jakarta')::date,600,660) where id=teacher) not in ('Ready','Busy') then
    raise exception 'Confirmed availability was ignored';
  end if;
end;
$$;

select set_config('request.jwt.claims','{"sub":"51000000-0000-4000-8000-000000000002","email":"academic-teacher@test.example"}',true);
do $$
declare other_session uuid := current_setting('academic_test.other_session')::uuid; teacher uuid := current_setting('academic_test.teacher')::uuid;
begin
  if public.muc_teacher_id() <> teacher then raise exception 'Email profile did not map to teacher'; end if;
  if public.muc_materialize_day(current_setting('academic_test.generated_date')::date) <> 1 then raise exception 'Teacher did not generate own weekly session'; end if;
  if public.muc_materialize_day(current_setting('academic_test.generated_date')::date) <> 0 then raise exception 'Generated duplicate sessions'; end if;
  if (select count(*) from public.muc_students where name='Academic Student A') <> 1 then raise exception 'Generation duplicated the student'; end if;
  if exists(select from public.muc_sessions where id=other_session) then raise exception 'Teacher can read another teacher session'; end if;
  if exists(select from public.muc_attendance where session_id=other_session) then raise exception 'Teacher can read another teacher attendance'; end if;
  begin
    perform public.muc_record_attendance(other_session,gen_random_uuid(),'[]',true);
    raise exception 'Teacher changed another teacher attendance';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.muc_teachers(name,email) values('Privilege escalation','hacker@test.example');
    raise exception 'Teacher can grant teacher access';
  exception when insufficient_privilege then null; end;
  perform public.muc_save_availability(teacher,(now() at time zone 'Asia/Jakarta')::date,
    (now() at time zone 'Asia/Jakarta')::date,array[1,2,3,4,5,6,7],540,600,true);
  begin
    perform public.muc_save_availability(current_setting('academic_test.other_teacher')::uuid,
      (now() at time zone 'Asia/Jakarta')::date,(now() at time zone 'Asia/Jakarta')::date,array[1,2,3,4,5,6,7],540,600,true);
    raise exception 'Teacher changed another teacher availability';
  exception when insufficient_privilege then null; end;
end;
$$;

set local role anon;
do $$
begin
  begin perform 1 from public.muc_attendance; raise exception 'Anonymous access to attendance'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.muc_teacher_activity; raise exception 'Anonymous access to recap'; exception when insufficient_privilege then null; end;
  begin perform public.muc_materialize_day(current_date); raise exception 'Anonymous generated sessions'; exception when insufficient_privilege then null; end;
end;
$$;
rollback;
