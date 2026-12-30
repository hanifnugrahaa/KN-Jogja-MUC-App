begin;

insert into auth.users(id,email) values
 ('10000000-0000-4000-8000-000000000101','coordinator-management-fixture@example.com'),
 ('10000000-0000-4000-8000-000000000102','teacher-a-management@example.com'),
 ('10000000-0000-4000-8000-000000000103','teacher-b-management@example.com');
insert into auth.identities(provider_id,user_id,identity_data,provider)
select id::text,id,jsonb_build_object('email',case when id='10000000-0000-4000-8000-000000000101' then 'hanif.ardiyanta@kodingnext.com' else email end,'email_verified',true,'sub',id::text),'google'
from auth.users where id::text like '10000000-0000-4000-8000-00000000010%';
insert into auth.sessions(id,user_id) values
 ('20000000-0000-4000-8000-000000000101','10000000-0000-4000-8000-000000000101'),
 ('20000000-0000-4000-8000-000000000102','10000000-0000-4000-8000-000000000102'),
 ('20000000-0000-4000-8000-000000000103','10000000-0000-4000-8000-000000000103');
insert into public.muc_teachers(id,name) values
 ('30000000-0000-4000-8000-000000000101','Management Test Teacher A'),
 ('30000000-0000-4000-8000-000000000102','Management Test Teacher B');

insert into public.muc_modules(id,name,track,age_range) values('40000000-0000-4000-8000-000000000101','Learning Test Regular','JK','8-12'),('40000000-0000-4000-8000-000000000102','Learning Test HC','LK','4-6'),('40000000-0000-4000-8000-000000000103','Learning Test General','JK','8-12');
insert into muc_management.teacher_access(teacher_id,user_id,menus)
 values('30000000-0000-4000-8000-000000000101','10000000-0000-4000-8000-000000000102',array['monthly-task','module-tracking']);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000101","session_id":"20000000-0000-4000-8000-000000000101","email":"hanif.ardiyanta@kodingnext.com","amr":[{"method":"oauth"}]}',true);
set local role authenticated;
select public.muc_management_configure_curriculum('40000000-0000-4000-8000-000000000101','regular');
select public.muc_management_configure_curriculum('40000000-0000-4000-8000-000000000102','hc');
select public.muc_management_configure_curriculum('40000000-0000-4000-8000-000000000103','general');
reset role;
do $$
declare units uuid[]; teacher uuid:='30000000-0000-4000-8000-000000000101';batch uuid:='50000000-0000-4000-8000-000000000101'; task uuid;
begin
 if (select count(*) from muc_management.learning_units u join muc_management.curriculum_versions v on v.id=u.version_id where module_id='40000000-0000-4000-8000-000000000101')<>21 then raise exception 'Regular curriculum incomplete'; end if;
 if (select count(*) from muc_management.learning_units u join muc_management.curriculum_versions v on v.id=u.version_id where module_id='40000000-0000-4000-8000-000000000102')<>2 then raise exception 'HC curriculum incomplete'; end if;
 if (select count(*) from muc_management.learning_units u join muc_management.curriculum_versions v on v.id=u.version_id where module_id='40000000-0000-4000-8000-000000000103')<>1 then raise exception 'General curriculum incomplete'; end if;
 select array_agg(u.id order by u.position) into units from muc_management.learning_units u join muc_management.curriculum_versions v on v.id=u.version_id where module_id='40000000-0000-4000-8000-000000000101' and group_code='L1-L4';
 if public.muc_management_assign_lessons(teacher,units,'2026-12-01',batch)<>4 then raise exception 'Batch assignment failed'; end if;
 if public.muc_management_assign_lessons(teacher,units,'2026-12-01',batch)<>0 then raise exception 'Retry duplicated assignments'; end if;
 begin
  perform public.muc_management_assign_lessons(teacher,units,'2027-01-01',batch);
  raise exception 'Changed retry accepted';
 exception when raise_exception then
  if SQLERRM='Changed retry accepted' then raise; end if;
 end;
 select id into task from muc_management.assignments where teacher_id=teacher and unit_id=units[1];
 perform public.muc_management_change_assignment(task,1,'move','2027-01-01');
 begin
  perform public.muc_management_change_assignment(task,1,'cancel');
  raise exception 'Stale write accepted';
 exception when raise_exception then
  if SQLERRM='Stale write accepted' then raise; end if;
 end;
 perform public.muc_management_change_assignment(task,2,'cancel');
 if (select count(*) from muc_management.assignment_history where assignment_id=task)<>3 then raise exception 'History missing'; end if;
 insert into muc_management.unit_qualifications(teacher_id,unit_id) values(teacher,units[1]);
 begin
  perform public.muc_management_assign_lessons(teacher,array[units[1]],'2027-02-01',gen_random_uuid());
  raise exception 'Passed lesson could be assigned';
 exception when raise_exception then
  if SQLERRM='Passed lesson could be assigned' then raise; end if;
 end;
end $$;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000102","session_id":"20000000-0000-4000-8000-000000000102","email":"teacher-a-management@example.com","amr":[{"method":"oauth"}]}',true);
do $$ begin
 if jsonb_array_length(public.muc_management_monthly_tasks('30000000-0000-4000-8000-000000000101','2026-12-01'))<>3 then raise exception 'Own task list incorrect'; end if;
 begin
  perform public.muc_management_monthly_tasks('30000000-0000-4000-8000-000000000102','2026-12-01');
  raise exception 'Cross teacher read permitted';
 exception when insufficient_privilege then null;
 end;
 begin
  perform public.muc_management_configure_curriculum('40000000-0000-4000-8000-000000000101','regular');
  raise exception 'Teacher configured curriculum';
 exception when insufficient_privilege then null;
 end;
end $$;
do $$
declare
 teacher uuid:='30000000-0000-4000-8000-000000000101';
 task uuid:=(public.muc_management_monthly_tasks(teacher,'2026-12-01')->0->>'id')::uuid;
 url text:='https://drive.google.com/file/d/example/view?usp=sharing';
 path text:=task::text||'/'||gen_random_uuid()::text||'/proof.txt';
begin
 if public.muc_evidence_access(path,'insert',5242880) is not true
 or public.muc_evidence_access(path,'insert',5242881) is not false then raise exception 'Invalid attachment limit'; end if;
 begin
  perform public.muc_management_submission(task,'submit',0,'','[]');
  raise exception 'Empty submission accepted';
 exception when raise_exception then if sqlerrm<>'Add evidence first.' then raise; end if;
 end;
 begin
  perform public.muc_management_submission(task,'submit',0,'https://drive.google.com.fake.com/file/d/id','[]');
  raise exception 'Spoofed Drive accepted';
 exception when raise_exception then if sqlerrm<>'Invalid Drive link.' then raise; end if;
 end;
 perform public.muc_management_submission(task,'save',0,url);
 if public.muc_management_submission(task)->>'drive'<>url or public.muc_management_monthly_tasks(teacher,'2026-12-01')->0->>'state'<>'open' then raise exception 'Draft mismatch'; end if;
 begin
  perform public.muc_management_submission(task,'save',0,'');
  raise exception 'Stale write accepted';
 exception when raise_exception then if sqlerrm<>'Draft changed. Reopen this lesson.' then raise; end if;
 end;
 perform public.muc_management_submission(task,'submit',1,url,'[]');
 if public.muc_evidence_access(path,'delete') or public.muc_evidence_access(path,'insert',1) then raise exception 'Final files mutable'; end if;
 if public.muc_management_monthly_tasks(teacher,'2026-12-01')->0->>'state'<>'completed' then raise exception 'Not complete'; end if;
 begin
  perform public.muc_management_submission(task,'save',2,'');
  raise exception 'Submitted evidence overwritten';
 exception when insufficient_privilege then null;
 end;
 begin
  perform public.muc_refuse_submission(task,2,'Teacher self-refusal');
  raise exception 'Teacher refused submission';
 exception when insufficient_privilege then null;
 end;
 perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000101","session_id":"20000000-0000-4000-8000-000000000101","email":"hanif.ardiyanta@kodingnext.com","amr":[{"method":"oauth"}]}',true);
 begin
  perform public.muc_refuse_submission(task,2,'   ');
  raise exception 'Empty reason accepted';
 exception when raise_exception then if sqlerrm<>'Enter a reason.' then raise; end if;
 end;
 perform public.muc_refuse_submission(task,2,'Please include code');
 if not (public.muc_management_monthly_tasks(teacher,'2026-12-01')->0->>'revision_required')::boolean then raise exception 'Missing revision status'; end if;
 perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000102","session_id":"20000000-0000-4000-8000-000000000102","email":"teacher-a-management@example.com","amr":[{"method":"oauth"}]}',true);
 perform public.muc_management_submission(task,'save',3,url);
 perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000101","session_id":"20000000-0000-4000-8000-000000000101","email":"hanif.ardiyanta@kodingnext.com","amr":[{"method":"oauth"}]}',true);
 if public.muc_management_submission(task)->>'drive'<>'' then raise exception 'Coordinator sees draft'; end if;
 perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000102","session_id":"20000000-0000-4000-8000-000000000102","email":"teacher-a-management@example.com","amr":[{"method":"oauth"}]}',true);
 perform public.muc_management_submission(task,'submit',4,url,'[]');
 perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000101","session_id":"20000000-0000-4000-8000-000000000101","email":"hanif.ardiyanta@kodingnext.com","amr":[{"method":"oauth"}]}',true);
 if public.muc_management_submission(task)->'history'->0->>'reason'<>'Please include code' then raise exception 'Lost history'; end if;
 begin
  perform public.muc_refuse_submission(task,2,'Stale review');
  raise exception 'Stale review accepted';
 exception when raise_exception then if sqlerrm<>'Submission changed. Reload the lesson.' then raise; end if;
 end;
 perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000102","session_id":"20000000-0000-4000-8000-000000000102","email":"teacher-a-management@example.com","amr":[{"method":"oauth"}]}',true);
end $$;
reset role;
-- Use a separate HC group spanning two months. All fixtures roll back.
update muc_management.teacher_access set menus=array['monthly-task','schedule'] where teacher_id='30000000-0000-4000-8000-000000000101';
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000101","session_id":"20000000-0000-4000-8000-000000000101","email":"hanif.ardiyanta@kodingnext.com","amr":[{"method":"oauth"}]}',true);
do $$
declare
 day1 uuid; day2 uuid; teacher uuid:='30000000-0000-4000-8000-000000000101';
 starts timestamptz:=(date_trunc('week',now() at time zone 'Asia/Jakarta')+interval '7 days 8 hours') at time zone 'Asia/Jakarta';
begin
 select u.id into day1 from muc_management.learning_units u join muc_management.curriculum_versions v on v.id=u.version_id
 where v.module_id='40000000-0000-4000-8000-000000000102' and u.position=1;
 select u.id into day2 from muc_management.learning_units u join muc_management.curriculum_versions v on v.id=u.version_id
 where v.module_id='40000000-0000-4000-8000-000000000102' and u.position=2;
 perform public.muc_management_assign_lessons(teacher,array[day1],'2027-03-01',gen_random_uuid());
 perform public.muc_management_assign_lessons(teacher,array[day2],'2027-04-01',gen_random_uuid());
 perform public.muc_schedule_action('open',starts);
 perform public.muc_schedule_action('open',starts+interval '2 hours');
 begin
  perform public.muc_schedule_action('open',starts+interval '6 days');
  raise exception 'Sunday allowed';
 exception when check_violation then null; end;
end $$;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000102","session_id":"20000000-0000-4000-8000-000000000102","email":"teacher-a-management@example.com","amr":[{"method":"oauth"}]}',true);
set local role authenticated;
do $$
declare teacher uuid:='30000000-0000-4000-8000-000000000101';
 d1 jsonb:=public.muc_management_monthly_tasks(teacher,'2027-03-01')->0;
 d2 jsonb:=public.muc_management_monthly_tasks(teacher,'2027-04-01')->0;
 v uuid:=(d1->>'version_id')::uuid;
 slot timestamptz:=(date_trunc('week',now() at time zone 'Asia/Jakarta')+interval '7 days 8 hours') at time zone 'Asia/Jakarta';
 url text:='https://drive.google.com/file/d/staging/view';
begin
 begin
  perform public.muc_schedule_action('close',slot);
  raise exception 'Teacher closed slot';
 exception when insufficient_privilege then null; end;
 perform public.muc_management_submission((d1->>'id')::uuid,'submit',0,url,'[]');
 perform public.muc_management_submission((d2->>'id')::uuid,'save',0,url);
 begin
  perform public.muc_schedule_action('book',slot,v,'Day 1-2','Online');
  raise exception 'Draft counted as final';
 exception when raise_exception then if sqlerrm<>'This group is not ready for booking.' then raise; end if; end;
 perform public.muc_management_submission((d2->>'id')::uuid,'submit',1,url,'[]');
 perform public.muc_schedule_action('book',slot,v,'Day 1-2','Online');
 if public.muc_management_monthly_tasks(teacher,'2027-03-01')->0->>'muc_status' is distinct from 'MUC Scheduled' then raise exception 'Cross-month group failed'; end if;
 begin
  perform public.muc_schedule_action('book',slot+interval '2 hours',v,'Day 1-2','Offline');
  raise exception 'Duplicate group booked';
 exception when raise_exception then if sqlerrm<>'This group is not ready for booking.' then raise; end if; end;
end $$;
reset role;
do $$
declare b muc_management.muc_bookings;
begin
 select * into strict b from muc_management.muc_bookings where teacher_id='30000000-0000-4000-8000-000000000101';
 if (select array_agg(action order by id) from muc_management.calendar_changes where booking=b.id)
    is distinct from array['Booked'] then raise exception 'Missing or duplicate calendar job'; end if;
 begin
  insert into muc_management.muc_bookings(starts,teacher_id,version_id,group_code,mode,booked_by)
  values(b.starts,'30000000-0000-4000-8000-000000000102',b.version_id,b.group_code,'Offline',auth.uid());
  raise exception 'Second teacher occupied slot';
 exception when unique_violation then null; end;
 update muc_management.muc_bookings set booked_at=starts-interval '2 hours' where id=b.id;
 begin
  perform public.muc_schedule_action('request',booking_id=>b.id,reason=>'Illness');
  raise exception 'Short-notice cancellation accepted';
 exception when raise_exception then if sqlerrm<>'Changes unavailable.' then raise; end if; end;
end $$;
do $$
declare past_slot timestamptz:=(date_trunc('week',now() at time zone 'Asia/Jakarta')-interval '7 days'+interval '8 hours') at time zone 'Asia/Jakarta';
 teacher uuid:='30000000-0000-4000-8000-000000000101';
begin
 insert into muc_management.muc_slots(starts,opened_by) values(past_slot,auth.uid());
 update muc_management.muc_bookings set starts=past_slot where teacher_id=teacher;
 if public.muc_management_monthly_tasks(teacher,'2027-04-01')->0->>'muc_status' is distinct from 'Awaiting Evaluation' then raise exception 'Past status failed'; end if;
 update muc_management.muc_bookings set cancelled_at=now() where teacher_id=teacher;
 if (select array_agg(c.action order by c.id) from muc_management.calendar_changes c
     join muc_management.muc_bookings b on b.id=c.booking where b.teacher_id=teacher)
     is distinct from array['Booked','Rescheduled','Cancelled'] then raise exception 'Calendar changes out of order'; end if;
end $$;
-- In this rollback-only test DB use relative times to exercise the real check-in window.
alter table muc_management.muc_slots drop constraint muc_slots_starts_check;
update muc_management.teacher_access set menus=array['schedule','monthly-task','my-evaluations'] where teacher_id='30000000-0000-4000-8000-000000000101';
reset role;
do $$
declare teacher uuid:='30000000-0000-4000-8000-000000000101';
 v uuid:=(public.muc_management_monthly_tasks(teacher,'2027-03-01')->0->>'version_id')::uuid;
 slot timestamptz:=(date_trunc('week',now() at time zone 'Asia/Jakarta')+interval '7 days 8 hours') at time zone 'Asia/Jakarta';
 bid uuid; pub_id uuid; report jsonb;
 marks jsonb:='{"preparation":3,"opening":3,"technical":3,"delivery":3,"communication":3,"interaction":3,"management":3,"closing":2}';
begin
 for i in 1..2 loop
  perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000102","session_id":"20000000-0000-4000-8000-000000000102","email":"teacher-a-management@example.com","amr":[{"method":"oauth"}]}',true);
  perform public.muc_schedule_action('book',slot,v,'Day 1-2','Offline');
  select id into strict bid from muc_management.muc_bookings where teacher_id=teacher and starts=slot;
  begin
   perform public.muc_evaluate(bid,'checkin');
   raise exception 'Teacher checked in';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000101","session_id":"20000000-0000-4000-8000-000000000101","email":"hanif.ardiyanta@kodingnext.com","amr":[{"method":"oauth"}]}',true);
  begin
   perform public.muc_evaluate(bid,'checkin');
   raise exception 'Early check-in accepted';
  exception when raise_exception then if sqlerrm<>'Check-in unavailable.' then raise; end if; end;
  insert into muc_management.muc_slots(starts,opened_by) values(now()-make_interval(mins=>60-i),auth.uid());
  update muc_management.muc_bookings set starts=now()-make_interval(mins=>60-i) where id=bid;
  perform public.muc_evaluate(bid,'checkin');
  report:=public.muc_evaluate(bid);
  if report->'choices'<>'["Day 1","Day 2"]' or report->'details'->>'lesson'<>'Day 1-2' then raise exception 'Wrong HC group'; end if;
  perform public.muc_evaluate(bid,'draft',0,'Day 1',marks,'private','Learning Test HC');
  if public.muc_evaluate(bid)->'details'->>'topic' is distinct from 'Learning Test HC' then raise exception 'Draft module lost'; end if;
  perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000102","session_id":"20000000-0000-4000-8000-000000000102","email":"teacher-a-management@example.com","amr":[{"method":"oauth"}]}',true);
  if jsonb_array_length(public.muc_evaluation_history())<>i-1 then raise exception 'Draft exposed'; end if;
  begin
   perform public.muc_evaluate(bid,'save',1,'Day 1',marks);
   raise exception 'Teacher scored';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000101","session_id":"20000000-0000-4000-8000-000000000101","email":"hanif.ardiyanta@kodingnext.com","amr":[{"method":"oauth"}]}',true);
  begin
   perform public.muc_evaluate(bid,'save',1,'Trial',marks);
   raise exception 'Outside group accepted';
  exception when raise_exception then if sqlerrm<>'Invalid lesson or notes.' then raise; end if; end;
  begin
   perform public.muc_evaluate(bid,'save',1,'Day 1',marks-'delivery');
   raise exception 'Incomplete scores accepted';
  exception when raise_exception then if sqlerrm<>'Complete all eight ratings.' then raise; end if; end;
  if i=1 then
   report:=public.muc_evaluate(bid,'save',1,'Day 1',marks,'Retake');
   if report->>'score'<>'59' or (select checked_out from muc_management.muc_bookings where id=bid) is not null then raise exception 'Expected 59 with open timer'; end if;
   perform public.muc_evaluate(bid,'checkout');
  else
   perform public.muc_evaluate(bid,'checkout');
   if public.muc_management_monthly_tasks(teacher,'2027-03-01')->0->>'muc_status' is distinct from 'Awaiting Evaluation' then raise exception 'Early checkout missing status'; end if;
   report:=public.muc_evaluate(bid,'save',1,'Day 2',marks||'{"closing":3}'::jsonb,'Pass');
   if report->>'score'<>'60' then raise exception 'Expected 60'; end if;
  end if;
  begin
   perform public.muc_evaluate(bid,'save',2,'Day 2',marks);
   raise exception 'Double save accepted';
  exception when raise_exception then if sqlerrm<>'Evaluation already saved.' then raise; end if; end;
  perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000102","session_id":"20000000-0000-4000-8000-000000000102","email":"teacher-a-management@example.com","amr":[{"method":"oauth"}]}',true);
  if jsonb_array_length(public.muc_evaluation_history())<>i then raise exception 'Lost history'; end if;
  if i=1 then
   begin perform public.muc_set_publication(bid,true,false,null); raise exception 'Teacher published';
    exception when insufficient_privilege then null; end;
   perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000101","session_id":"20000000-0000-4000-8000-000000000101","email":"hanif.ardiyanta@kodingnext.com","amr":[{"method":"oauth"}]}',true);
   begin perform public.muc_set_publication(bid,true,false,null);
    raise exception 'Expected publication refusal';
   exception when raise_exception then
    if sqlerrm not in ('Expected publication refusal','Only a passing evaluation can be published.') then raise; end if;
    if sqlerrm='Expected publication refusal' then raise exception 'Retake published score %',report->>'score'; end if;
   end;
   if public.muc_public_evaluations_filtered(search_text=>'Learning Test HC')->>'total' is distinct from '0' then raise exception 'Retake evaluation was published'; end if;
  end if;
  if i=2 then
   perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000101","session_id":"20000000-0000-4000-8000-000000000101","email":"hanif.ardiyanta@kodingnext.com","amr":[{"method":"oauth"}]}',true);
   pub_id:=public.muc_set_publication(bid,true,false,null);
   if pub_id is null or public.muc_public_evaluations_filtered(search_text=>'Learning Test HC')->>'total' is distinct from '1' then raise exception 'Passing evaluation was not published'; end if;
   if public.muc_public_report(pub_id)->'evaluation'->>'notes'<>'' then raise exception 'Notes were exposed by default'; end if;
   update muc_management.publications set include_notes=true where id=pub_id;
   if public.muc_public_report(pub_id)->'evaluation'->>'notes'<>'Pass' then raise exception 'Included notes are missing'; end if;
   perform public.muc_set_publication(bid,false,false,pub_id);
   if public.muc_public_evaluations_filtered(search_text=>'Learning Test HC')->>'total' is distinct from '0'
      or public.muc_evaluation_history()->0->>'score' is distinct from '60' then raise exception 'Unpublish deleted record or kept it public'; end if;
  end if;
  for m in 3..4 loop
   report:=public.muc_management_monthly_tasks(teacher,make_date(2027,m,1))->0;
   if report->>'state' is distinct from 'completed' or report->>'muc_status' is distinct from (case when i=1 then 'Retake MUC' else 'Pass' end) then raise exception 'Group status failed %',report; end if;
  end loop;
  perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000102","session_id":"20000000-0000-4000-8000-000000000102","email":"teacher-a-management@example.com","amr":[{"method":"oauth"}]}',true);
 end loop;
end $$;
reset role;
update muc_management.teacher_access set menus=array['module-tracking'] where teacher_id='30000000-0000-4000-8000-000000000101';
set local role authenticated;
do $$ begin
 begin
  perform public.muc_management_monthly_tasks('30000000-0000-4000-8000-000000000101','2026-12-01');
  raise exception 'Revoked menu still accessible';
 exception when insufficient_privilege then null;
 end;
 begin
  perform public.muc_agenda();
  raise exception 'Schedule menu bypassed';
 exception when insufficient_privilege then null; end;
 begin
  perform public.muc_evaluation_history();
  raise exception 'Teacher read history without menu permission';
 exception when insufficient_privilege then null; end;
 if has_schema_privilege(current_user,'muc_management','usage') then raise exception 'Internal tables exposed'; end if;
end $$;
reset role;
-- Policy extensions: evaluation corrections, historical qualification, group attendance and recap.
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000101","session_id":"20000000-0000-4000-8000-000000000101","email":"hanif.ardiyanta@kodingnext.com","amr":[{"method":"oauth"}]}',true);
do $$
declare t uuid:='30000000-0000-4000-8000-000000000101'; b uuid; r int; result jsonb; v uuid;
begin
 select e.booking_id,e.revision into b,r from muc_management.evaluations e join muc_management.muc_bookings m on m.id=e.booking_id where m.teacher_id=t and e.score=60 order by m.starts desc limit 1;
 result:=public.muc_management_correct_evaluation(b,r,'Day 1','{"preparation":3,"opening":3,"technical":3,"delivery":3,"communication":3,"interaction":3,"management":3,"closing":2}', 'Corrected','Audit correction');
 if (result->>'score')::int<>59 then raise exception 'Correction score incorrect'; end if;
 if exists(select from muc_management.unit_qualifications q join muc_management.learning_units u on u.id=q.unit_id where q.teacher_id=t and u.group_code='Day 1-2') then raise exception 'Correction did not reopen qualification'; end if;
 if not exists(select from muc_management.evaluation_revisions where booking_id=b and previous_score=60 and next_score=59) then raise exception 'Correction audit missing'; end if;
 declare
  original jsonb:=public.muc_management_correction_details(b)->'details';
  fields jsonb:='{"candidate":"Ms Test","topic":"Learning Test HC","lesson":"Day 1-2","evaluator":"Test Supervisor","date":"2026-11-27","branch":"Test Center"}';
  corrected jsonb;
 begin
  begin
   perform public.muc_management_correct_evaluation(b,r+1,'Day 1',original->'ratings','Corrected','Invalid', fields||'{"branch":""}');
   raise exception 'Blank branch accepted';
  exception when raise_exception then
   if sqlerrm<>'Invalid candidate information.' then raise; end if;
  end;
  perform public.muc_management_correct_evaluation(b,r+1,'Day 1',original->'ratings','Corrected','Report fields',fields);
  corrected:=public.muc_management_correction_details(b)->'details';
  if corrected is distinct from (original || fields)
   or not exists(select from jsonb_array_elements(public.muc_evaluation_history()) item
    where item->>'id'=b::text and item->>'group_code'='Day 1-2' and item->'details' @> fields)
   or not exists(select from muc_management.evaluation_revisions where booking_id=b and revision=r+1 and previous_details=original and next_details=corrected)
   or not exists(select from muc_management.muc_bookings where id=b and teacher_id=t and group_code='Day 1-2')
  then raise exception 'Report correction lost fields, audit or original booking'; end if;
 end;
 select id into v from muc_management.curriculum_versions where module_id='40000000-0000-4000-8000-000000000103';
 if public.muc_management_grant(t,v,null,'Previously completed General Training')<>1 then raise exception 'General recognition failed'; end if;
end $$;
do $$
declare t uuid:='30000000-0000-4000-8000-000000000101'; t2 uuid:='30000000-0000-4000-8000-000000000102'; t3 uuid:='30000000-0000-4000-8000-000000000103'; units uuid[]; target uuid; slot timestamptz; started timestamptz; total int;
begin
 insert into public.muc_teachers(id,name) values(t3,'Management Test Teacher C');
 select array_agg(u.id order by u.position) into units from muc_management.learning_units u join muc_management.curriculum_versions v on v.id=u.version_id where v.module_id='40000000-0000-4000-8000-000000000101' and u.group_code='L9-L12';
 slot:=(date_trunc('week',now() at time zone 'Asia/Jakarta')+interval '14 days 8 hours') at time zone 'Asia/Jakarta';
 target:=public.muc_management_create_activity('Training',slot,slot+interval '2 hours','Offline',array[t,t2,t3],units);
 insert into muc_management.muc_slots(starts,opened_by) values(slot,auth.uid()) on conflict do nothing;
 if exists(select from jsonb_array_elements(public.muc_management_public_schedule((slot at time zone 'Asia/Jakarta')::date,(slot at time zone 'Asia/Jakarta')::date)) r where (r->>'starts')::timestamptz=slot) then raise exception 'Public schedule advertised occupied training slot'; end if;
 started:=clock_timestamp()-interval '90 minutes';
 update muc_management.activities set starts=started,ends=started+interval '2 hours' where id=target;
 perform public.muc_management_activity_action(target,'checkin',present_teachers=>array[t,t2,t3]);
 update muc_management.activities set checked_in=started where id=target;
 perform public.muc_management_activity_action(target,'checkout');
 if (select count(*) from muc_management.instructor_learning where activity_id=target)<>12 then raise exception 'Training learning completion failed'; end if;
 if (select count(*) from muc_management.attendance_credits where id=target and minutes>=90 and minutes<91 and credit_status='Verified')<>3 then raise exception 'Training duration counted per lesson or incorrect'; end if;
 if not exists(select from muc_management.groups_for(t2) where group_code='L9-L12' and status='Ready to MUC') then raise exception 'Training did not unlock MUC'; end if;
 select count(*) into total from muc_management.notifications where teacher_id=t2;
 if total=0 then raise exception 'Activity notification missing'; end if;
end $$;
do $$
declare t uuid:='30000000-0000-4000-8000-000000000101'; u uuid; a uuid; target uuid; slot timestamptz; started timestamptz;
begin
 select id into u from muc_management.learning_units where version_id=(select id from muc_management.curriculum_versions where module_id='40000000-0000-4000-8000-000000000101') and code='L5';
 perform public.muc_management_assign_lessons(t,array[u],date_trunc('month',now() at time zone 'Asia/Jakarta')::date,gen_random_uuid());
 select id into a from muc_management.assignments where teacher_id=t and unit_id=u and state<>'cancelled';
 update muc_management.teacher_access set menus=array['schedule','monthly-task','activity-recap'] where teacher_id=t;
 perform public.muc_management_center(0,0);
 perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000102","session_id":"20000000-0000-4000-8000-000000000102","email":"teacher-a-management@example.com","amr":[{"method":"oauth"}]}',true);
 slot:=(date_trunc('week',now() at time zone 'Asia/Jakarta')+interval '14 days 13 hours') at time zone 'Asia/Jakarta';
 target:=public.muc_management_create_activity('Self Learning',slot,slot+interval '2 hours','Offline',array[t],array[u]);
 started:=clock_timestamp()-interval '85 minutes'; update muc_management.activities set starts=started,ends=started+interval '2 hours' where id=target;
 insert into storage.objects(bucket_id,name,metadata) values('self-learning-checkin',target::text||'/checkin.jpg','{"size":100,"mimetype":"image/jpeg"}');
 perform public.muc_management_activity_action(target,'checkin',lat=>0,lon=>0);
 update muc_management.activities set checked_in=started where id=target;
 begin perform public.muc_management_activity_action(target,'checkout',lat=>0,lon=>0); raise exception 'Missing evidence accepted'; exception when raise_exception then if sqlerrm<>'Save project evidence for every selected lesson.' then raise; end if; end;
 perform public.muc_management_submission(a,'save',0,'https://drive.google.com/file/d/self-learning-test/view');
 perform public.muc_management_activity_action(target,'checkout',lat=>0,lon=>0);
 if not exists(select from muc_management.self_learning_outcomes where activity_id=target and outcome='In Progress') then raise exception 'Progress not retained'; end if;
 if not exists(select from muc_management.attendance_credits where id=target and minutes>=85 and minutes<86 and credit_status='Verified') then raise exception 'Self Learning credit incorrect'; end if;
 update muc_management.self_learning_verification set out_verified=false where activity_id=target;
 if not exists(select from muc_management.attendance_credits where id=target and minutes=0 and credit_status='Needs Review') then raise exception 'Outside radius checkout must immediately require review without credit'; end if;
 update muc_management.self_learning_verification set out_verified=true where activity_id=target;
 if muc_management.learning_status(a)<>'In Progress' then raise exception 'Draft learning status incorrect'; end if;
 if public.muc_management_recap(date_trunc('month',now() at time zone 'Asia/Jakarta')::date)->>'status'<>'Open' then raise exception 'Recap not accessible'; end if;
 if not public.muc_self_photo_access(target::text||'/checkin.jpg','read') then raise exception 'Teacher cannot read own current photo'; end if;
 update muc_management.activities set starts=starts-interval '91 days',ends=ends-interval '91 days' where id=target;
 if public.muc_self_photo_access(target::text||'/checkin.jpg','read') then raise exception 'Expired photo remains accessible'; end if;
 update muc_management.activities set starts=starts+interval '91 days',ends=ends+interval '91 days' where id=target;
 if jsonb_array_length(public.muc_management_notifications())=0 then raise exception 'Own notifications unavailable'; end if;
end $$;
do $$
declare t uuid:='30000000-0000-4000-8000-000000000101'; a uuid; rev int; payload jsonb; old_month date;
begin
 select x.id,x.current_month into a,old_month from muc_management.assignments x join muc_management.learning_units u on u.id=x.unit_id join muc_management.curriculum_versions v on v.id=u.version_id where x.teacher_id=t and u.code='L5' and v.module_id='40000000-0000-4000-8000-000000000101';
 rev:=(public.muc_management_submission(a)->>'revision')::int;
 payload:=public.muc_management_submission(a,'submit',rev,'https://drive.google.com/file/d/original/view','[]');
 if (select task_completed_at from muc_management.assignments where id=a) is not null then raise exception 'Regular submission completed task before Pass'; end if;
 payload:=public.muc_management_submission(a,'edit',(payload->>'revision')::int);
 payload:=public.muc_management_submission(a,'edit-save',(payload->>'revision')::int,'https://drive.google.com/file/d/revised/view');
 if (select drive from muc_management.submissions where assignment_id=a)<>'https://drive.google.com/file/d/original/view' then raise exception 'Draft changed final submission'; end if;
 payload:=public.muc_management_submission(a,'edit-submit',(payload->>'revision')::int,'https://drive.google.com/file/d/revised/view','[]');
 if not exists(select from muc_management.submission_versions where assignment_id=a and drive='https://drive.google.com/file/d/original/view') then raise exception 'Previous version missing'; end if;
 perform muc_management.carry_over(t,(old_month+interval '1 month')::date);
 if not exists(select from muc_management.assignments where id=a and current_month=(old_month+interval '1 month')::date and original_month=old_month) then raise exception 'Carry-over lost original month'; end if;
end $$;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000101","session_id":"20000000-0000-4000-8000-000000000101","email":"hanif.ardiyanta@kodingnext.com","amr":[{"method":"oauth"}]}',true);
do $$
declare t uuid:='30000000-0000-4000-8000-000000000102'; v uuid; b uuid; report jsonb;
begin
 select id into v from muc_management.curriculum_versions where module_id='40000000-0000-4000-8000-000000000102';
 b:=public.muc_management_new_evaluation(t,v,'Day 1-2','Offline','Evaluation Only','Historical competency assessment');
 begin
  perform public.muc_evaluate(b,'draft',0,'Day 1',topic=>'Learning Test Regular',lesson_group=>'L5-L8');
  raise exception 'Wrong assessed lesson accepted';
 exception when raise_exception then
  if sqlerrm<>'Invalid lesson or notes.' then raise; end if;
 end;
 perform public.muc_evaluate(b,'draft',0,'L6',topic=>'Learning Test Regular',lesson_group=>'L5-L8');
 if public.muc_evaluate(b)->'details'->>'topic' is distinct from 'Learning Test Regular' then raise exception 'Evaluation Only module lost'; end if;
 report:=public.muc_evaluate(b,'save',1,'L6','{"preparation":3,"opening":3,"technical":3,"delivery":3,"communication":3,"interaction":3,"management":3,"closing":3}','Pass');
 if (select details->>'topic' from muc_management.evaluations where booking_id=b) is distinct from 'Learning Test Regular' then raise exception 'Final module lost'; end if;
 if report->>'score'<>'60' or (select count(*) from muc_management.unit_qualifications where source_evaluation=b)<>4 then raise exception 'Evaluation did not qualify the new group'; end if;
 perform public.muc_management_correct_evaluation(b,2,'Day 2',(public.muc_management_correction_details(b)->'details'->'ratings'),'Pass','Move to HC',
  ((public.muc_management_correction_details(b)->'details') - array['ratings','notes','mode','assessed','override']) || '{"topic":"Learning Test HC","lesson":"Day 1-2"}');
 if (select count(*) from muc_management.unit_qualifications where source_evaluation=b)<>2
  or not exists(select from muc_management.muc_bookings where id=b and version_id=v and group_code='Day 1-2')
  or exists(select from muc_management.unit_qualifications q join muc_management.learning_units u on u.id=q.unit_id where q.source_evaluation=b and u.version_id<>v)
 then raise exception 'Pass transfer failed';end if;
 declare
  snapshot jsonb:=public.muc_management_correction_details(b)->'details';
  labels jsonb:=snapshot - array['ratings','notes','mode','assessed','override','version_id'];
 begin
  begin
   perform public.muc_management_correct_evaluation(b,3,'L9',snapshot->'ratings','Pass','Invalid lesson',
    labels||'{"topic":"Learning Test Regular","lesson":"L5-L8"}');
   raise exception 'Invalid correction accepted';
  exception when raise_exception then
   if sqlerrm<>'Invalid assessed lesson.' then raise; end if;
  end;
  if (select count(*) from muc_management.unit_qualifications where source_evaluation=b)<>2 then raise exception 'Rejected move lost qualifications'; end if;
  perform public.muc_management_correct_evaluation(b,3,'L2',(snapshot->'ratings')||'{"closing":2}','Retake','Move to regular',
   labels||'{"topic":"Learning Test Regular","lesson":"L1-L4"}');
  if exists(select from muc_management.unit_qualifications where source_evaluation=b)
   or not exists(select from jsonb_array_elements(public.muc_evaluation_history()) item where item->>'id'=b::text and item->>'group_code'='L1-L4' and item->>'score'='59')
  then raise exception 'Retake transfer failed'; end if;
 end;
 if exists(select from muc_management.attendance_credits where id=b) or exists(select from muc_management.calendar_changes where booking=b) then raise exception 'Administrative evaluation created attendance or calendar'; end if;
end $$;
do $$
declare t uuid:='30000000-0000-4000-8000-000000000102'; v uuid; b uuid; new_v uuid;
begin
 select id into v from muc_management.curriculum_versions where module_id='40000000-0000-4000-8000-000000000101' and current;
 b:=public.muc_management_new_evaluation(t,v,'Trial','Offline','Record Past Session','Release audit attendance','2025-02-10 10:00:00+07','2025-02-10 11:30:00+07');
 if not exists(select from muc_management.attendance_credits where id=b and minutes=90 and credit_status='Verified') then raise exception 'Past session not credited in original month';end if;
 perform public.muc_management_recap_period('2025-02-01','finalize','Release audit');
 begin
  perform public.muc_management_attendance_action(b,t,'MUC','adjust','Release audit correction','2025-02-10 10:00:00+07','2025-02-10 11:00:00+07');
  raise exception 'Finalized recap accepted adjustment';
 exception when raise_exception then if sqlerrm<>'Reopen the finalized period first.' then raise;end if;end;
 perform public.muc_management_recap_period('2025-02-01','reopen','Release audit');
 perform public.muc_management_attendance_action(b,t,'MUC','adjust','Release audit correction','2025-02-10 10:00:00+07','2025-02-10 11:00:00+07');
 if not exists(select from muc_management.attendance_credits where id=b and minutes=60 and credit_status='Adjusted') then raise exception 'Reopened adjustment failed';end if;
 perform public.muc_management_recap_period('2025-02-01','finalize','Release audit');
 new_v:=public.muc_management_new_curriculum_version('40000000-0000-4000-8000-000000000101','regular','Release audit version');
 if not exists(select from muc_management.curriculum_versions where id=new_v and version=2 and current) or not exists(select from muc_management.curriculum_versions where id=v and not current) or not exists(select from muc_management.assignments a join muc_management.learning_units u on u.id=a.unit_id where u.version_id=v) then raise exception 'Curriculum version lost historical links';end if;
end $$;
do $$
declare target uuid; u uuid; slot timestamptz; t uuid:='30000000-0000-4000-8000-000000000101'; t2 uuid:='30000000-0000-4000-8000-000000000102';
begin
 select x.id into u from muc_management.learning_units x join muc_management.curriculum_versions v on v.id=x.version_id where v.module_id='40000000-0000-4000-8000-000000000101' and v.current and x.code='Trial';
 slot:=(date_trunc('week',now() at time zone 'Asia/Jakarta')+interval '28 days 8 hours') at time zone 'Asia/Jakarta';
 target:=public.muc_management_create_activity('Training',slot,slot+interval '2 hours','Online',array[t,t2],array[u]);
 update muc_management.activity_participants set present=false where activity_id=target and teacher_id=t2;
 if (select array_agg(action order by id) from muc_management.training_calendar_changes where activity_id=target) is distinct from array['Booked','Rescheduled'] then raise exception 'Training invitation recipients were not refreshed';end if;
end $$;
rollback;

