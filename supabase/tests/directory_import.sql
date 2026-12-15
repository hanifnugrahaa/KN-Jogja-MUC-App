begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('52000000-0000-4000-8000-000000000001','directory-import-coordinator@test.example',now()),
 ('52000000-0000-4000-8000-000000000002','directory-import-other@test.example',now());
insert into public.muc_trainers(email) values('directory-import-coordinator@test.example');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"52000000-0000-4000-8000-000000000001","email":"directory-import-coordinator@test.example"}',true);
do $$
declare result jsonb;
begin
  result:=public.muc_import_directory_file('students','[{"name":"Directory Import Learner","parent_name":"Parent","phone":"081234567890","active":true}]');
  if result->>'inserted'<>'1' then raise exception 'Insert failed'; end if;
  result:=public.muc_import_directory_file('students','[{"name":" DIRECTORY   IMPORT LEARNER ","parent_name":"Changed","phone":"Changed","active":false}]');
  if result->>'skipped'<>'1' then raise exception 'Repeat import duplicated a student'; end if;
  if not exists(select from public.muc_students where name='Directory Import Learner' and phone='081234567890' and parent_name='Parent' and active) then raise exception 'Existing identity was overwritten'; end if;
  begin
    perform public.muc_import_directory_file('students','[{"name":"Directory Atomic Learner","parent_name":"","phone":"","active":true},{"name":"00-14.00","parent_name":"","phone":"","active":true}]');
    raise exception 'Invalid batch accepted';
  exception when raise_exception then if sqlerrm<>'Invalid name or active status.' then raise; end if; end;
  if exists(select from public.muc_students where name='Directory Atomic Learner') then raise exception 'Partial import persisted'; end if;
  result:=public.muc_import_directory_file('teachers','[{"name":"Directory Import Teacher","email":null,"employment_type":"part_time","active":true}]');
  if result->>'inserted'<>'1' then raise exception 'Teacher import failed'; end if;
  result:=public.muc_import_directory_file('modules','[{"name":"Directory Import Module","track":"JK","active":true}]');
  if result->>'inserted'<>'1' then raise exception 'Module import failed'; end if;
  begin
    insert into public.muc_students(name) values('30');
    raise exception 'Manual numeric student accepted';
  exception when check_violation then null; end;
  begin
    perform public.muc_import_directory_file('modules','[{"name":"Directory Invalid Module","track":"XX","active":true}]');
    raise exception 'Invalid category accepted';
  exception when raise_exception then if sqlerrm<>'Module category must be JK or LK.' then raise; end if; end;
end $$;
select set_config('request.jwt.claims','{"sub":"52000000-0000-4000-8000-000000000002","email":"directory-import-other@test.example"}',true);
do $$ begin
  begin
    perform public.muc_import_directory_file('students','[{"name":"Unauthorized","parent_name":"","phone":"","active":true}]');
    raise exception 'Unregistered user imported data';
  exception when insufficient_privilege then null; end;
end $$;
set local role anon;
do $$ begin
  begin
    perform public.muc_import_directory_file('students','[]');
    raise exception 'Anonymous import allowed';
  exception when insufficient_privilege then null; end;
end $$;
rollback;
