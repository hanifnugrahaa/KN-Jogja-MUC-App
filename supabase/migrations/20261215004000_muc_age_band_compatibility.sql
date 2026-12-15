-- Backward-compatible rollout: deploy the canonical-age client before converting data.
alter table public.muc_modules drop constraint muc_modules_age_range_check;
alter table public.muc_modules add constraint muc_modules_age_range_check
 check (age_range in ('4-6','6-8','8-12','12-16','4-7','8-11','12-17','13-17'));

create or replace function public.muc_sync_browser_modules(entries jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare item jsonb; label text; age text; category text;
begin
 if not public.muc_is_trainer() then raise insufficient_privilege; end if;
 if jsonb_typeof(entries) is distinct from 'array' then raise exception 'Invalid module list.'; end if;
 if jsonb_array_length(entries)>500 then raise exception 'Too many modules.'; end if;
 lock table public.muc_modules in share row exclusive mode;
 for item in select value from jsonb_array_elements(entries) loop
  label:=btrim(item->>'name'); age:=item->>'age';
  if jsonb_typeof(item->'name') is distinct from 'string' or char_length(label) not between 1 and 120
   or label !~ '[[:alpha:]]' or (age is not null and age not in ('4-6','6-8','8-12','12-16','4-7','8-11','12-17','13-17')) then raise exception 'Invalid module name or age range.'; end if;
  if age='4-7' then
   age:=case when label ~* '^(LK\s+6-[0-9]|(Robots?|Games\s*&\s*Apps|STEAM\s*&\s*Coding|Coding\s+with\s+Math|Computer\s+Programming|Active\s+AI)$)' then '6-8' else '4-6' end;
  elsif age='8-11' then age:='8-12';
  elsif age in ('12-17','13-17') then age:='12-16'; end if;
  category:=case when age in ('4-6','6-8') then 'LK' when age in ('8-12','12-16') then 'JK' end;
  if exists(select from public.muc_modules where lower(btrim(name))=lower(label)) then
   update public.muc_modules set age_range=age,track=category
    where lower(btrim(name))=lower(label) and age_range is null and active and age is not null;
  else
   insert into public.muc_modules(name,age_range,track) values(label,age,category);
  end if;
 end loop;
end $$;
