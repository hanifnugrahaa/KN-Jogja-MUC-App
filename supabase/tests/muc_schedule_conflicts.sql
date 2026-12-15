begin;
insert into auth.users(id,email,email_confirmed_at) values('58000000-0000-4000-8000-000000000001','muc-schedule-conflict@test.example',now());
insert into public.muc_trainers(email) values('muc-schedule-conflict@test.example');
insert into public.muc_teachers(id,name,employment_type) values('58000000-0000-4000-8000-000000000011','MUC Conflict Teacher','part_time');
insert into public.muc_modules(id,name,track,age_range) values('58000000-0000-4000-8000-000000000021','MUC Conflict Module','JK','8-12');
select set_config('request.jwt.claims','{"sub":"58000000-0000-4000-8000-000000000001","email":"muc-schedule-conflict@test.example"}',true);
do $$
declare d date:=(now() at time zone 'Asia/Jakarta')::date+55; sid uuid; details jsonb; old_id uuid; old_rev uuid;
begin
 details:=jsonb_build_object('date',d,'start',1080,'end',1140,'kinds',array['MUC']);
 sid:=public.muc_schedule_save_slot(details);
 insert into public.muc_sessions(session_date,room,start_minute,end_minute,teacher_id,teacher_name,employment_type,module_id,module_name,track,kind)
 values(d,'blue',1080,1140,'58000000-0000-4000-8000-000000000011','MUC Conflict Teacher','part_time','58000000-0000-4000-8000-000000000021','MUC Conflict Module','JK','Training');
 begin
  perform public.muc_schedule_book(sid,'58000000-0000-4000-8000-000000000011','58000000-0000-4000-8000-000000000021','MUC','L1');
  raise exception 'Academic class conflict not blocked';
 exception when raise_exception then if sqlerrm<>'This teacher already has a class or booking at this time.' then raise; end if; end;
 begin
  perform public.muc_schedule_save_slot(details||jsonb_build_object('supervisor_id','58000000-0000-4000-8000-000000000011'));
  raise exception 'Busy supervisor accepted';
 exception when raise_exception then if sqlerrm<>'This supervisor already has a class at this time.' then raise; end if; end;
 begin
  perform public.muc_schedule_save_slot(details||jsonb_build_object('start',1095));
  raise exception 'Overlapping slot accepted';
 exception when exclusion_violation then null; end;
 begin
  perform public.muc_schedule_save_slot(details||jsonb_build_object('date',d-56));
  raise exception 'Past slot accepted';
 exception when raise_exception then if sqlerrm<>'Choose a future time slot.' then raise; end if; end;
 insert into public.muc_schedule_slots(slot_date,start_minute,end_minute,kinds) values(d-56,540,600,array['MUC']) returning id,revision into old_id,old_rev;
 perform public.muc_schedule_close_slot(old_id,old_rev,true);
 if (select status from public.muc_schedule_slots where id=old_id)<>'completed' then raise exception 'Completion failed'; end if;
end $$;
rollback;
