-- Apply after deploying the client that reads canonical ages (with legacy compatibility).
begin;
lock table public.muc_modules in share row exclusive mode;
update public.muc_modules set age_range='6-8',track='LK'
 where active and name in ('Games & Apps','Robot','STEAM & Coding','Coding with Math','Computer Programming','Active AI');
update public.muc_modules set age_range='4-6',track='LK'
 where active and name in ('Coding Stories','Coding World Safari','Coding Robot Adventure','HC Orangutan Rescue','HC Little Champions');
update public.muc_modules set age_range='8-12',track='JK' where active and age_range in ('8-11','8-12');
update public.muc_modules set age_range='12-16',track='JK' where active and age_range in ('12-17','13-17','12-16');

-- Archived aliases inherit their master metadata; historical session snapshots stay untouched.
update public.muc_modules a set age_range=m.age_range,track=m.track from public.muc_modules m where a.merged_into=m.id;
update public.muc_modules set age_range=case
 when name ~* '^LK (6-7|6-8) ' then '6-8'
 when name ~* '^LK (4-6|4-7) ' then '4-6'
 when name ~* '^JK (8-11|8-12) ' then '8-12'
 when name ~* '^JK 12-16 ' then '12-16'
 when age_range='4-7' then '4-6'
 when age_range='8-11' then '8-12'
 when age_range in ('12-17','13-17') then '12-16'
 else age_range end
 where not active and merged_into is null;
update public.muc_modules set track=case when age_range in ('4-6','6-8') then 'LK' else 'JK' end where age_range is not null;
alter table public.muc_modules drop constraint muc_modules_age_range_check;
alter table public.muc_modules add constraint muc_modules_age_range_check check (age_range in ('4-6','6-8','8-12','12-16'));
alter table public.muc_modules add constraint muc_module_age_category_check check
 (age_range is null or (track is not null and ((age_range in ('4-6','6-8') and track='LK') or (age_range in ('8-12','12-16') and track='JK'))));
do $$ begin
 if exists(select from public.muc_modules where active and (age_range is null or track is null)) then raise exception 'Incomplete module metadata'; end if;
end $$;
select track,age_range,count(*) as modules from public.muc_modules where active group by track,age_range order by age_range;
commit;
