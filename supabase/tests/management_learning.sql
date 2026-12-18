begin;

insert into auth.users(id,email) values
 ('10000000-0000-4000-8000-000000000101','hanif.ardiyanta@kodingnext.com'),
 ('10000000-0000-4000-8000-000000000102','teacher-a-management@example.com'),
 ('10000000-0000-4000-8000-000000000103','teacher-b-management@example.com');
insert into auth.identities(provider_id,user_id,identity_data,provider)
select id::text,id,jsonb_build_object('email',email,'email_verified',true,'sub',id::text),'google'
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
  perform public.muc_evaluate(bid,'draft',0,'Day 1',marks,'private');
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
rollback;

