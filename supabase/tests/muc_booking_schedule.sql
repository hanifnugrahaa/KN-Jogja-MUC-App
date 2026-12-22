begin;
select has_function_privilege('authenticated','public.muc_schedule_book(uuid,uuid,uuid,text,text)','execute') as legacy_active \gset
\if :legacy_active
insert into auth.users(id,email,email_confirmed_at) values
 ('57000000-0000-4000-8000-000000000001','schedule-coordinator@test.example',now()),
 ('57000000-0000-4000-8000-000000000002','schedule-editor@test.example',now()),
 ('57000000-0000-4000-8000-000000000003','schedule-other@test.example',now());
insert into public.muc_trainers(email) values('schedule-coordinator@test.example');
insert into public.muc_schedule_editors(user_id) values('57000000-0000-4000-8000-000000000002');
insert into public.muc_teachers(id,name,employment_type) values
 ('57000000-0000-4000-8000-000000000011','Schedule Teacher A','part_time'),
 ('57000000-0000-4000-8000-000000000012','Schedule Teacher B','part_time'),
 ('57000000-0000-4000-8000-000000000013','Schedule Teacher C','part_time');
insert into public.muc_modules(id,name,track,age_range) values('57000000-0000-4000-8000-000000000021','Schedule Module','JK','8-12');
select set_config('request.jwt.claims','{"sub":"57000000-0000-4000-8000-000000000001","email":"schedule-coordinator@test.example"}',true);
do $$
declare sid uuid; bid uuid; second uuid; third uuid; rev uuid; payload jsonb; d date:=(now() at time zone 'Asia/Jakarta')::date+45;
begin
 sid:=public.muc_schedule_save_slot(jsonb_build_object('date',d,'start',540,'end',600,'kinds',array['MUC','Training']));
 select revision into rev from public.muc_schedule_slots where id=sid;
 perform public.muc_schedule_save_slot(jsonb_build_object('date',d,'start',540,'end',600,'kinds',array['MUC','Training']),sid,rev);
 begin
  perform public.muc_schedule_save_slot(jsonb_build_object('date',d,'start',540,'end',600,'kinds',array['MUC']),sid,rev);
  raise exception 'Stale slot edit accepted';
 exception when raise_exception then if sqlerrm<>'This slot changed. Reopen it and try again.' then raise; end if; end;
 perform set_config('request.jwt.claims','{"sub":"57000000-0000-4000-8000-000000000002","email":"schedule-editor@test.example"}',true);
 begin
  perform public.muc_schedule_save_slot(jsonb_build_object('date',d,'start',600,'end',660,'kinds',array['MUC']));
  raise exception 'Teacher opened slot';
 exception when insufficient_privilege then null; end;
 bid:=public.muc_schedule_book(sid,'57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000021','MUC','L1-L4');
 begin
  perform public.muc_schedule_book(sid,'57000000-0000-4000-8000-000000000011','57000000-0000-4000-8000-000000000021','MUC','L1-L4');
  raise exception 'Double teacher accepted';
 exception when raise_exception then if sqlerrm<>'This teacher already has a class or booking at this time.' then raise; end if; end;
 second:=public.muc_schedule_book(sid,'57000000-0000-4000-8000-000000000012','57000000-0000-4000-8000-000000000021','Training','L5-L8');
 begin
  perform public.muc_schedule_book(sid,'57000000-0000-4000-8000-000000000013','57000000-0000-4000-8000-000000000021','MUC','L1');
  raise exception 'Third booking accepted';
 exception when raise_exception then if sqlerrm<>'This slot is full. Choose another slot.' then raise; end if; end;
 select revision into rev from public.muc_schedule_bookings where id=bid;
 perform public.muc_schedule_request_cancel(bid,rev,'Private cancellation reason');
 payload:=public.muc_schedule_view(d,d);
 if payload::text like '%Private cancellation reason%' or payload::text like '%created_by%' then raise exception 'Public data leaked private fields'; end if;
 if jsonb_array_length(payload->'slots'->0->'bookings')<>2 then raise exception 'Pending request freed capacity'; end if;
 select revision into rev from public.muc_schedule_bookings where id=bid;
 begin perform public.muc_schedule_resolve_cancel(bid,rev,true,'Unauthorized');raise exception 'Teacher approved';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claims','{"sub":"57000000-0000-4000-8000-000000000001","email":"schedule-coordinator@test.example"}',true);
 perform public.muc_schedule_resolve_cancel(bid,rev,false,'Please keep this booking');
 if (select state from public.muc_schedule_bookings where id=bid)<>'scheduled' then raise exception 'Rejection failed'; end if;
 select revision into rev from public.muc_schedule_bookings where id=bid;
 perform public.muc_schedule_request_cancel(bid,rev,'Cannot attend revised date');
 select revision into rev from public.muc_schedule_bookings where id=bid;
 perform public.muc_schedule_resolve_cancel(bid,rev,true,'Approved by coordinator');
 if jsonb_array_length(public.muc_schedule_view(d,d)->'slots'->0->'bookings')<>1 then raise exception 'Approval failed to free one place'; end if;
 third:=public.muc_schedule_book(sid,'57000000-0000-4000-8000-000000000013','57000000-0000-4000-8000-000000000021','MUC','L1');
 foreach bid in array array[second,third] loop
  select revision into rev from public.muc_schedule_bookings where id=bid;
  perform public.muc_schedule_request_cancel(bid,rev,'Changed plans');
  select revision into rev from public.muc_schedule_bookings where id=bid;
  perform public.muc_schedule_resolve_cancel(bid,rev,true,'Approved');
 end loop;
 if jsonb_array_length(public.muc_schedule_view(d,d)->'slots'->0->'bookings')<>0 then raise exception 'Slot not available after all approvals'; end if;
 select revision into rev from public.muc_schedule_slots where id=sid;
 perform public.muc_schedule_close_slot(sid,rev,false);
 if jsonb_array_length(public.muc_schedule_view(d,d)->'slots')<>0 then raise exception 'Removed slot visible'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"57000000-0000-4000-8000-000000000003","email":"schedule-other@test.example"}',true);
do $$ begin
 begin perform public.muc_schedule_catalog();raise exception 'Other user read directory';exception when insufficient_privilege then null;end;
 begin perform public.muc_schedule_requests();raise exception 'Other user read cancellation reasons';exception when insufficient_privilege then null;end;
end $$;
set local role anon;
select public.muc_schedule_view(current_date,current_date+6);
do $$ begin
 begin perform public.muc_schedule_book(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'MUC','L1');raise exception 'Anon booked';exception when insufficient_privilege then null;end;
 begin perform count(*) from public.muc_schedule_bookings;raise exception 'Anon read raw bookings';exception when insufficient_privilege then null;end;
end $$;
\else
do $$ begin
 if has_function_privilege('anon','public.muc_schedule_book(uuid,uuid,uuid,text,text)','execute')
 or has_function_privilege('authenticated','public.muc_schedule_request_cancel(uuid,uuid,text)','execute') then
  raise exception 'Legacy shared account can still modify bookings';
 end if;
end $$;
\endif
rollback;
