-- One-time coordinator-approved catalog replacement based on the supplied reference.
-- LK 4-6 and 6-8 => 4-7; JK 8-12 unchanged; JK 12-16 => 13-17.
begin;
lock table public.muc_modules,public.muc_weekly_classes,public.muc_sessions,public.muc_enrollments in share row exclusive mode;
create temporary table canonical_modules(name text primary key,track text,age text,id uuid) on commit drop;
insert into canonical_modules(name,track,age) values
 ('2D Games and AI','JK','8-12'),('Roblox I','JK','8-12'),('Roblox II','JK','8-12'),
 ('Mobile Apps Development','JK','8-12'),('Website Development','JK','8-12'),('Cyber Agents Junior','JK','8-12'),
 ('2D & 3D Design','JK','8-12'),('Unity 2D','JK','8-12'),
 ('Python: First','JK','13-17'),('Web: Front End','JK','13-17'),('Web: Back End','JK','13-17'),
 ('Python: Arcade','JK','13-17'),('Cyber Agents Elite','JK','13-17'),('Internet of Things','JK','13-17'),('Unity 3D','JK','13-17'),
 ('Coding Stories','LK','4-7'),('Coding World Safari','LK','4-7'),('Coding Robot Adventure','LK','4-7'),
 ('Games & Apps','LK','4-7'),('Robot','LK','4-7'),('STEAM & Coding','LK','4-7'),
 ('Coding with Math','LK','4-7'),('Computer Programming','LK','4-7'),('Active AI','LK','4-7');

insert into public.muc_modules(name,track,age_range)
 select c.name,c.track,c.age from canonical_modules c
 where not exists(select from public.muc_modules m where lower(btrim(m.name))=lower(c.name));
update canonical_modules c set id=m.id from public.muc_modules m where lower(btrim(m.name))=lower(c.name);
update public.muc_modules m set name=c.name,track=c.track,age_range=c.age,active=true,merged_into=null
 from canonical_modules c where m.id=c.id;

create temporary table module_aliases(source_name text primary key,target_name text references canonical_modules(name)) on commit drop;
insert into module_aliases values
 ('2D Games With Roblox','2D Games and AI'),('JK 8-12 2D Games','2D Games and AI'),
 ('JK 8-11 Roblox I','Roblox I'),('JK 8-12 Roblox I','Roblox I'),('JK 8-12 Roblox II','Roblox II'),
 ('Unity 2D Game Development','Unity 2D'),('Unity 3D Development','Unity 3D'),
 ('Website Dev & AI','Website Development'),('JK 8-12 Website Development','Website Development'),('JK 8-12 Web Development','Website Development'),
 ('JK 12-16 Website Development','Web: Front End'),('JK 12-16 Web App: Front End','Web: Front End'),
 ('JK 12-16 AI Web App: Backend','Web: Back End'),('AI Web App: Backend','Web: Back End'),
 ('Python First','Python: First'),('Python: First Programmes','Python: First'),('Python 1','Python: First'),
 ('JK 12-16 Python First','Python: First'),('JK 12-16 Python 1','Python: First'),
 ('Python Arcade','Python: Arcade'),('Python: Arcade Games','Python: Arcade'),
 ('Cyber Agent Junior','Cyber Agents Junior'),('JK 8-12 Cyber Agent Junior','Cyber Agents Junior'),('JK 8-12 Cyber Agents Junior','Cyber Agents Junior'),
 ('Cyber Agent Elite','Cyber Agents Elite'),('Cyber Security','Cyber Agents Elite'),
 ('Internet of Things (IoT)','Internet of Things'),
 ('LK 4-6 Coding Stories','Coding Stories'),('LK 4-6 Coding World Safari','Coding World Safari'),('LK 4-6 Robots','Coding Robot Adventure'),
 ('LK 6-7 Games & Apps','Games & Apps'),('LK 6-8 Games & Apps','Games & Apps'),
 ('Robots','Robot'),('LK 6-7 Robots','Robot'),('LK 6-8 Robots','Robot'),
 ('LK 6-8 STEAM & Coding','STEAM & Coding'),('LK 6-8 Computer Programming','Computer Programming');

-- Retain old spellings as inactive redirects, including names saved in older browsers.
insert into public.muc_modules(name,track,age_range,active,merged_into)
 select a.source_name,c.track,c.age,false,c.id from module_aliases a join canonical_modules c on c.name=a.target_name
 where not exists(select from public.muc_modules m where lower(btrim(m.name))=lower(a.source_name));
create temporary table module_redirects(source_id uuid primary key,target_id uuid,target_name text) on commit drop;
insert into module_redirects
 select m.id,c.id,c.name from module_aliases a join canonical_modules c on c.name=a.target_name
 join public.muc_modules m on lower(btrim(m.name))=lower(a.source_name) where m.id<>c.id;

-- Redirect assignments, preserving enrollment IDs and original session/report snapshots.
update public.muc_weekly_classes w set module_id=r.target_id,module=r.target_name,revision=gen_random_uuid()
 from module_redirects r where w.module_id=r.source_id;
update public.muc_enrollments e set module_id=r.target_id from module_redirects r where e.module_id=r.source_id;
insert into public.muc_academic_audit(session_id,action,before_data,after_data)
 select s.id,'standardize_module_catalog',jsonb_build_object('module_id',s.module_id,'module_name',s.module_name),
 jsonb_build_object('module_id',r.target_id,'module_name',s.module_name)
 from public.muc_sessions s join module_redirects r on r.source_id=s.module_id;
update public.muc_sessions s set module_id=r.target_id,revision=gen_random_uuid(),updated_at=now()
 from module_redirects r where s.module_id=r.source_id;

-- Flatten earlier merges so all aliases resolve directly to their final master.
update public.muc_modules m set merged_into=r.target_id from module_redirects r where m.merged_into=r.source_id;
update public.muc_modules m set active=false,merged_into=r.target_id from module_redirects r where m.id=r.source_id;
update public.muc_modules set active=false where id not in(select id from canonical_modules);

do $$ begin
 if (select count(*) from public.muc_modules where active)<>24 then raise exception 'Expected exactly 24 active modules'; end if;
 if exists(select from public.muc_modules where active and (age_range is null or track is null or merged_into is not null)) then raise exception 'Incomplete module metadata'; end if;
 if exists(select from public.muc_weekly_classes w join public.muc_modules m on m.id=w.module_id where not m.active) then raise exception 'A weekly class still uses an inactive module'; end if;
 if exists(select from public.muc_modules a join public.muc_modules t on t.id=a.merged_into where t.merged_into is not null) then raise exception 'An alias has an unresolved redirect'; end if;
end $$;
select track,age_range,count(*) as modules from public.muc_modules where active group by track,age_range order by age_range;
commit;
