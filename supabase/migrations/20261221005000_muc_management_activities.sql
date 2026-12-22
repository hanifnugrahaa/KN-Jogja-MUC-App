begin;
create table muc_management.activities(
 id uuid primary key default gen_random_uuid(), kind text not null check(kind in ('Training','Self Learning')),
 starts timestamptz not null, ends timestamptz not null check(ends>starts and ends<=starts+interval '2 hours'),
 mode text not null check(mode in ('Online','Offline')), status text not null check(status in ('Requested','Scheduled','In Progress','Completed','Cancelled','Declined')),
 created_by uuid not null, created_at timestamptz not null default now(), checked_in timestamptz, checked_out timestamptz,
 decision_reason text, check(kind<>'Self Learning' or mode='Offline')
);
create table muc_management.activity_participants(
 activity_id uuid references muc_management.activities, teacher_id uuid references public.muc_teachers,
 present boolean not null default true, primary key(activity_id,teacher_id)
);
create table muc_management.activity_units(activity_id uuid references muc_management.activities, unit_id uuid references muc_management.learning_units, primary key(activity_id,unit_id));
create table muc_management.instructor_learning(assignment_id uuid primary key references muc_management.assignments, activity_id uuid not null references muc_management.activities, completed_at timestamptz not null default now());
create table muc_management.center_location(singleton boolean primary key default true check(singleton), latitude double precision not null check(latitude between -90 and 90), longitude double precision not null check(longitude between -180 and 180));
create table muc_management.self_learning_verification(
 activity_id uuid primary key references muc_management.activities, photo_path text, in_lat double precision,in_lon double precision,out_lat double precision,out_lon double precision,
 in_verified boolean,out_verified boolean, verified_at timestamptz, review_reason text
);
create table muc_management.self_learning_outcomes(activity_id uuid references muc_management.activities,assignment_id uuid references muc_management.assignments, outcome text not null check(outcome in ('Complete','In Progress')), primary key(activity_id,assignment_id));
alter table muc_management.activities enable row level security;
alter table muc_management.activity_participants enable row level security;
alter table muc_management.activity_units enable row level security;
alter table muc_management.instructor_learning enable row level security;
alter table muc_management.center_location enable row level security;
alter table muc_management.self_learning_verification enable row level security;
alter table muc_management.self_learning_outcomes enable row level security;
revoke all on muc_management.activities,muc_management.activity_participants,muc_management.activity_units,muc_management.instructor_learning,muc_management.center_location,muc_management.self_learning_verification,muc_management.self_learning_outcomes from public,anon,authenticated;

create function muc_management.activity_conflict(target_teacher uuid, starts_at timestamptz, ends_at timestamptz, is_training boolean, except_activity uuid default null)
returns boolean language sql stable set search_path='' as $$
 select exists(select from muc_management.activities a where a.status in ('Scheduled','In Progress') and a.id is distinct from except_activity
 and a.starts<ends_at and a.ends>starts_at and ((is_training and a.kind='Training') or exists(select from muc_management.activity_participants p where p.activity_id=a.id and p.teacher_id=target_teacher)))
 or exists(select from muc_management.muc_bookings b where b.cancelled_at is null and b.starts<ends_at and b.starts+interval '2 hours'>starts_at and (is_training or b.teacher_id=target_teacher))
$$;
create function muc_management.muc_activity_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if new.cancelled_at is null and (tg_op='INSERT' or new.starts is distinct from old.starts) then
  perform pg_advisory_xact_lock(hashtext('management-muc'));
  if exists(select from muc_management.activities a where a.status in ('Scheduled','In Progress') and a.starts<new.starts+interval '2 hours' and a.ends>new.starts
   and (a.kind='Training' or exists(select from muc_management.activity_participants p where p.activity_id=a.id and p.teacher_id=new.teacher_id))) then raise exception 'Activity time conflict.'; end if;
 end if;
 return new;
end $$;
create trigger muc_activity_conflict before insert or update on muc_management.muc_bookings for each row execute function muc_management.muc_activity_guard();

create function public.muc_management_center(lat double precision,lon double precision) returns void language plpgsql security definer set search_path='' as $$
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 insert into muc_management.center_location values(true,lat,lon) on conflict(singleton) do update set latitude=excluded.latitude,longitude=excluded.longitude;
end $$;
create function muc_management.inside_center(lat double precision,lon double precision) returns boolean language sql stable set search_path='' as $$
 select coalesce((select lat between -90 and 90 and lon between -180 and 180 and 6371000*2*asin(sqrt(least(1,power(sin(radians(lat-l.latitude)/2),2)+cos(radians(lat))*cos(radians(l.latitude))*power(sin(radians(lon-l.longitude)/2),2))))<=100 from muc_management.center_location l),false)
$$;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('self-learning-checkin','self-learning-checkin',false,5242880,array['image/jpeg','image/png','image/webp']);
create function public.muc_self_photo_access(path text,operation text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from muc_management.activities a join muc_management.activity_participants p on p.activity_id=a.id
 where a.kind='Self Learning' and path=a.id::text||'/checkin.jpg' and
 ((operation='read' and (muc_management.is_coordinator() or p.teacher_id=muc_management.authorized_teacher('schedule')))
 or (operation='insert' and a.status='Scheduled' and p.teacher_id=muc_management.authorized_teacher('schedule') and now()>=a.starts-interval '15 minutes' and now()<a.ends)))
$$;
create policy self_photo_insert on storage.objects for insert to authenticated with check(bucket_id='self-learning-checkin' and public.muc_self_photo_access(name,'insert'));
create policy self_photo_read on storage.objects for select to authenticated using(bucket_id='self-learning-checkin' and public.muc_self_photo_access(name,'read'));

create function public.muc_management_create_activity(activity_kind text, starts_at timestamptz, ends_at timestamptz, session_mode text, teachers uuid[], units uuid[])
returns uuid language plpgsql security definer set search_path='' as $$
declare admin boolean:=muc_management.is_coordinator(); own_id uuid:=muc_management.authorized_teacher('schedule'); target uuid; person uuid; u uuid;
begin
 if not admin and own_id is null then raise insufficient_privilege; end if;
 if activity_kind not in ('Training','Self Learning') or starts_at is null or ends_at is null or starts_at<=clock_timestamp() or ends_at<=starts_at or ends_at>starts_at+interval '2 hours' then raise exception 'Invalid session period.'; end if;
 if cardinality(teachers) is null or cardinality(teachers)<1 or cardinality(units) is null or cardinality(units)<1 or array_position(teachers,null) is not null or array_position(units,null) is not null then raise exception 'Choose participants and lessons.'; end if;
 if (not admin and teachers<>array[own_id]) or (activity_kind='Self Learning' and (cardinality(teachers)<>1 or session_mode<>'Offline')) then raise insufficient_privilege; end if;
 if extract(isodow from starts_at at time zone 'Asia/Jakarta')=7 or (starts_at at time zone 'Asia/Jakarta')::date<>(ends_at at time zone 'Asia/Jakarta')::date or (starts_at at time zone 'Asia/Jakarta')::time<'08:00' or (ends_at at time zone 'Asia/Jakarta')::time>'21:00' then raise exception 'Center or session time unavailable.'; end if;
 if activity_kind='Training' and ((starts_at at time zone 'Asia/Jakarta')::time not in ('08:00','10:00','13:00','15:00','17:00','19:00') or ends_at<>starts_at+interval '2 hours') then raise exception 'Choose a fixed Training slot.'; end if;
 if session_mode not in ('Online','Offline') then raise exception 'Invalid mode.'; end if;
 perform pg_advisory_xact_lock(hashtext('management-muc'));
 foreach person in array teachers loop
  if not exists(select from public.muc_teachers where id=person and active) then raise exception 'Inactive teacher.'; end if;
  if muc_management.activity_conflict(person,starts_at,ends_at,activity_kind='Training') then raise exception 'Activity time conflict.'; end if;
  if activity_kind='Self Learning' then
   foreach u in array units loop
    if not exists(select from muc_management.assignments a where a.teacher_id=person and a.unit_id=u and a.state='open' and a.task_completed_at is null) then raise exception 'Choose unfinished assigned lessons.'; end if;
   end loop;
  end if;
 end loop;
 insert into muc_management.activities(kind,starts,ends,mode,status,created_by) values(activity_kind,starts_at,ends_at,session_mode,case when activity_kind='Training' and not admin then 'Requested' else 'Scheduled' end,auth.uid()) returning id into target;
 insert into muc_management.activity_participants select target,p from unnest(teachers) p;
 insert into muc_management.activity_units select target,u1 from unnest(units) u1;
 return target;
end $$;

create function public.muc_management_activity_action(target uuid,operation text,reason text default '',present_teachers uuid[] default null,lat double precision default null,lon double precision default null)
returns void language plpgsql security definer set search_path='' as $$
declare a muc_management.activities; admin boolean:=muc_management.is_coordinator(); person uuid:=muc_management.authorized_teacher('schedule'); p record; item record; evidence jsonb; stamp timestamptz:=clock_timestamp();
begin
 perform pg_advisory_xact_lock(hashtext('management-muc'));
 select * into a from muc_management.activities where id=target for update;
 if a.id is null or (not admin and not exists(select from muc_management.activity_participants where activity_id=target and teacher_id=person)) then raise insufficient_privilege; end if;
 if operation in ('approve','decline') then
  if not admin or a.kind<>'Training' or a.status<>'Requested' then raise insufficient_privilege; end if;
  if operation='approve' then
   if a.starts<=stamp then raise exception 'Session already started.'; end if;
   for p in select teacher_id from muc_management.activity_participants where activity_id=target loop
    if muc_management.activity_conflict(p.teacher_id,a.starts,a.ends,true,target) then raise exception 'Activity time conflict.'; end if;
   end loop;
  end if;
  if operation='decline' and length(btrim(reason))=0 then raise exception 'Reason required.'; end if;
  update muc_management.activities set status=case when operation='approve' then 'Scheduled' else 'Declined' end,decision_reason=reason where id=target;
 elsif operation='cancel' then
  if a.status not in ('Requested','Scheduled') or length(btrim(reason))=0 then raise exception 'Cancellation unavailable.'; end if;
  update muc_management.activities set status='Cancelled',decision_reason=reason where id=target;
 elsif operation='checkin' then
  if a.status<>'Scheduled' or stamp<a.starts-interval '15 minutes' or stamp>=a.ends then raise exception 'Check-in unavailable.'; end if;
  if a.kind='Training' then
   if not admin or cardinality(present_teachers) is null or cardinality(present_teachers)<1 or exists(select from unnest(present_teachers) t where not exists(select from muc_management.activity_participants where activity_id=target and teacher_id=t)) then raise exception 'Confirm participants present.'; end if;
   update muc_management.activity_participants set present=teacher_id=any(present_teachers) where activity_id=target;
  else
   if person is null or not exists(select from muc_management.activity_participants where activity_id=target and teacher_id=person) then raise insufficient_privilege; end if;
   if not exists(select from storage.objects where bucket_id='self-learning-checkin' and name=target::text||'/checkin.jpg') then raise exception 'Take your check-in photo.'; end if;
   if not exists(select from muc_management.center_location) then raise exception 'Coordinator must configure center location.'; end if;
   insert into muc_management.self_learning_verification(activity_id,photo_path,in_lat,in_lon,in_verified) values(target,target::text||'/checkin.jpg',lat,lon,muc_management.inside_center(lat,lon));
  end if;
  update muc_management.activities set status='In Progress',checked_in=stamp where id=target;
 elsif operation='checkout' then
  if a.status<>'In Progress' then raise exception 'No active check-in.'; end if;
  if a.kind='Training' then
   if not admin then raise insufficient_privilege; end if;
   for p in select teacher_id from muc_management.activity_participants where activity_id=target and present loop
    for item in select u.id unit_id, x.id assignment_id from muc_management.activity_units au join muc_management.learning_units u on u.id=au.unit_id
     left join muc_management.assignments x on x.unit_id=u.id and x.teacher_id=p.teacher_id and x.state<>'cancelled'
     where au.activity_id=target and not exists(select from muc_management.unit_qualifications q where q.teacher_id=p.teacher_id and q.unit_id=u.id) loop
      if item.assignment_id is null then
       perform public.muc_management_assign_lessons(p.teacher_id,array[item.unit_id],date_trunc('month',a.starts at time zone 'Asia/Jakarta')::date,gen_random_uuid());
       select id into item.assignment_id from muc_management.assignments where teacher_id=p.teacher_id and unit_id=item.unit_id and state<>'cancelled';
      end if;
      insert into muc_management.instructor_learning values(item.assignment_id,target,stamp) on conflict do nothing;
      update muc_management.assignments x set state='completed',revision=revision+1,task_completed_at=case when u.group_code is null then stamp else x.task_completed_at end from muc_management.learning_units u where x.id=item.assignment_id and u.id=x.unit_id;
    end loop;
   end loop;
  else
   if person is null or not exists(select from muc_management.activity_participants where activity_id=target and teacher_id=person) then raise insufficient_privilege; end if;
   for item in select x.id,s.submitted_at,s.drive,s.files from muc_management.activity_units au join muc_management.assignments x on x.unit_id=au.unit_id and x.teacher_id=person and x.state<>'cancelled'
    left join muc_management.submissions s on s.assignment_id=x.id where au.activity_id=target loop
    evidence:=coalesce(item.files,muc_management.lesson_files(item.id));
    if coalesce(item.drive,'')='' and evidence='[]' then raise exception 'Save project evidence for every selected lesson.'; end if;
    insert into muc_management.self_learning_outcomes values(target,item.id,case when item.submitted_at is not null then 'Complete' else 'In Progress' end);
   end loop;
   update muc_management.self_learning_verification set out_lat=lat,out_lon=lon,out_verified=muc_management.inside_center(lat,lon),verified_at=stamp where activity_id=target;
  end if;
  update muc_management.activities set status='Completed',checked_out=stamp where id=target;
 else raise exception 'Unknown activity action.'; end if;
end $$;

create function public.muc_management_activities() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare admin boolean:=muc_management.is_coordinator(); own_id uuid:=muc_management.authorized_teacher('schedule');
begin
 if not admin and own_id is null then raise insufficient_privilege; end if;
 return jsonb_build_object('center_configured',exists(select from muc_management.center_location),
 'teachers',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name) from public.muc_teachers where active and (admin or id=own_id)),'[]'),
 'units',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'label',m.name||' · '||u.code,'eligible',exists(select from muc_management.assignments a where a.teacher_id=own_id and a.unit_id=u.id and a.state='open')) order by m.name,u.position)
 from muc_management.learning_units u join muc_management.curriculum_versions v on v.id=u.version_id join public.muc_modules m on m.id=v.module_id where m.active),'[]'),
 'activities',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'kind',a.kind,'starts',a.starts,'ends',a.ends,'mode',a.mode,'status',a.status,'reason',a.decision_reason,
 'participants',(select jsonb_agg(jsonb_build_object('id',p.teacher_id,'name',t.name,'present',p.present)) from muc_management.activity_participants p join public.muc_teachers t on t.id=p.teacher_id where p.activity_id=a.id),
 'units',(select jsonb_agg(m.name||' · '||u.code) from muc_management.activity_units au join muc_management.learning_units u on u.id=au.unit_id join muc_management.curriculum_versions v on v.id=u.version_id join public.muc_modules m on m.id=v.module_id where au.activity_id=a.id),
 'checked_in',a.checked_in,'checked_out',a.checked_out,'verified',case when a.kind='Training' then true else sl.in_verified and sl.out_verified end) order by a.starts desc)
 from muc_management.activities a left join muc_management.self_learning_verification sl on sl.activity_id=a.id where admin or exists(select from muc_management.activity_participants p where p.activity_id=a.id and p.teacher_id=own_id)),'[]'));
end $$;

revoke all on function public.muc_management_center(double precision,double precision),public.muc_self_photo_access(text,text),public.muc_management_create_activity(text,timestamptz,timestamptz,text,uuid[],uuid[]),public.muc_management_activity_action(uuid,text,text,uuid[],double precision,double precision),public.muc_management_activities() from public,anon;
grant execute on function public.muc_management_center(double precision,double precision),public.muc_self_photo_access(text,text),public.muc_management_create_activity(text,timestamptz,timestamptz,text,uuid[],uuid[]),public.muc_management_activity_action(uuid,text,text,uuid[],double precision,double precision),public.muc_management_activities() to authenticated;

-- Training is a valid learning source without manufacturing a submission.
create or replace function muc_management.groups_for(t uuid)
returns table(version_id uuid,module text,group_code text,missing text[],unassigned text[],passed boolean,booking uuid,starts timestamptz,status text)
language sql stable set search_path='' as $$
 with groups as (
 select u.version_id,m.name,u.group_code,
 array_agg(u.code order by u.position) filter(where s.submitted_at is null and il.assignment_id is null and q.unit_id is null) missing,
 array_agg(u.code order by u.position) filter(where a.id is null and q.unit_id is null) unassigned,
 bool_and(q.unit_id is not null) passed
 from muc_management.learning_units u join muc_management.curriculum_versions v on v.id=u.version_id join public.muc_modules m on m.id=v.module_id
 left join muc_management.assignments a on a.teacher_id=t and a.unit_id=u.id and a.state<>'cancelled'
 left join muc_management.submissions s on s.assignment_id=a.id and a.state='completed'
 left join muc_management.instructor_learning il on il.assignment_id=a.id
 left join muc_management.unit_qualifications q on q.teacher_id=t and q.unit_id=u.id
 where u.group_code is not null group by u.version_id,m.name,u.group_code having count(a.id)>0 or count(q.unit_id)>0)
 select g.version_id,g.name,g.group_code,coalesce(g.missing,'{}'),coalesce(g.unassigned,'{}'),g.passed,b.id,b.starts,
 case when g.passed then 'Pass' when b.checked_out is not null or b.starts+interval '2 hours 1 minute'<=now() then 'Awaiting Evaluation'
 when b.id is not null then 'MUC Scheduled' when g.missing is not null then 'Waiting for Group'
 when exists(select from muc_management.muc_bookings past where past.teacher_id=t and past.version_id=g.version_id and past.group_code=g.group_code and past.evaluated_at is not null) then 'Retake MUC' else 'Ready to MUC' end
 from groups g left join muc_management.muc_bookings b on b.teacher_id=t and b.version_id=g.version_id and b.group_code=g.group_code and b.cancelled_at is null and b.evaluated_at is null
$$;
create or replace function muc_management.learning_status(target uuid) returns text language sql stable set search_path='' as $$
 select case when s.submitted_at is not null or il.assignment_id is not null then 'Complete'
 when q.unit_id is not null then 'Recognized' when exists(select from muc_management.refusals r where r.assignment_id=a.id) then 'Revision Required'
 when s.assignment_id is not null or exists(select from storage.objects o where o.bucket_id='lesson-evidence' and o.name like a.id::text||'/%') then 'In Progress' else 'Not Started' end
 from muc_management.assignments a left join muc_management.submissions s on s.assignment_id=a.id left join muc_management.instructor_learning il on il.assignment_id=a.id
 left join muc_management.unit_qualifications q on q.teacher_id=a.teacher_id and q.unit_id=a.unit_id where a.id=target
$$;
notify pgrst,'reload schema';
commit;
