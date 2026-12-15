begin;
insert into auth.users(id,email,email_confirmed_at) values('53000000-0000-4000-8000-000000000001','module-sync-coordinator@test.example',now());
insert into public.muc_trainers(email) values('module-sync-coordinator@test.example');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"53000000-0000-4000-8000-000000000001","email":"module-sync-coordinator@test.example"}',true);
do $$
declare module_id uuid;
begin
  perform public.muc_sync_browser_modules('[{"name":"Module Sync Learner","age":"4-7"}]');
  select id into module_id from public.muc_modules where name='Module Sync Learner';
  if module_id is null or (select age_range from public.muc_modules where id=module_id)<>'4-7' then raise exception 'Browser migration failed'; end if;
  perform public.muc_sync_browser_modules('[{"name":"module sync learner","age":"13-17"}]');
  if (select count(*) from public.muc_modules where lower(name)='module sync learner')<>1 then raise exception 'Duplicate import'; end if;
  if (select age_range from public.muc_modules where id=module_id)<>'4-7' then raise exception 'Migration overwrote shared age'; end if;
  update public.muc_modules set name='Module Sync Renamed',age_range='8-12',track='LK' where id=module_id;
  if not exists(select from public.muc_modules where id=module_id and name='Module Sync Renamed' and age_range='8-12' and track='LK') then raise exception 'Cloud edit failed'; end if;
  update public.muc_modules set active=false where id=module_id;
  perform public.muc_sync_browser_modules('[{"name":"Module Sync Renamed","age":"13-17"}]');
  if (select active from public.muc_modules where id=module_id) then raise exception 'Migration reactivated archive'; end if;
  begin
    perform public.muc_sync_browser_modules('[{"name":"Module Sync Bad","age":"12-16"}]');
    raise exception 'Invalid legacy age accepted';
  exception when raise_exception then if sqlerrm<>'Invalid module name or age range.' then raise; end if; end;
end $$;
select set_config('request.jwt.claims','{}',true);
do $$ begin
  begin perform public.muc_sync_browser_modules('[]'); raise exception 'Unauthenticated import allowed';
  exception when insufficient_privilege then null; end;
end $$;
rollback;
