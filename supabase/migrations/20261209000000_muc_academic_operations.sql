set search_path = public, extensions;

create table public.muc_teachers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  email text unique check (email = lower(btrim(email)) and email like '%@%.%' and char_length(email) <= 254),
  employment_type text not null default 'unspecified' check (employment_type in ('part_time','full_time','unspecified')),
  active boolean not null default true
);
create unique index muc_teacher_names on public.muc_teachers (lower(btrim(name)));

create table public.muc_modules (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  track text check (track in ('JK', 'LK')),
  active boolean not null default true
);
create unique index muc_module_names on public.muc_modules (lower(btrim(name)));

create table public.muc_students (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  parent_name text not null default '' check (char_length(parent_name) <= 120),
  phone text not null default '' check (char_length(phone) <= 40),
  active boolean not null default true
);

create function public.muc_teacher_id()
returns uuid language sql stable security definer set search_path = ''
as $$
  select id from public.muc_teachers
  where email = lower(auth.jwt()->>'email') and active;
$$;
create function public.muc_academic_access()
returns boolean language sql stable security definer set search_path = ''
as $$ select public.muc_is_trainer() or public.muc_teacher_id() is not null; $$;
revoke all on function public.muc_teacher_id(), public.muc_academic_access() from public, anon;
grant execute on function public.muc_teacher_id(), public.muc_academic_access() to authenticated;

alter table public.muc_weekly_classes
  add column teacher_id uuid references public.muc_teachers(id),
  add column module_id uuid references public.muc_modules(id);
alter table public.muc_weekly_classes drop constraint muc_weekly_classes_status_check;
alter table public.muc_weekly_classes add check (status in ('Reguler', 'MU', 'CU', 'CC', 'HC', 'Trial', 'Training', 'MUC'));

insert into public.muc_teachers(name)
select distinct on (lower(btrim(name))) btrim(name) from (
  select teacher as name from public.muc_weekly_classes
  union select unnest(array['Mr Ahsan','Mr Luthfi','Ms Karin','Ms Azizah','Mr Roy','Ms Audia'])
) names on conflict do nothing;
insert into public.muc_modules(name)
select distinct on (lower(btrim(module))) btrim(module) from public.muc_weekly_classes on conflict do nothing;
update public.muc_weekly_classes w set teacher_id = t.id from public.muc_teachers t where lower(btrim(w.teacher)) = lower(btrim(t.name));
update public.muc_weekly_classes w set module_id = m.id from public.muc_modules m where lower(btrim(w.module)) = lower(btrim(m.name));

create function public.muc_link_weekly_directory()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.teacher is distinct from old.teacher or new.teacher_id is null then
    insert into public.muc_teachers(name) values (btrim(new.teacher)) on conflict do nothing;
    select id into new.teacher_id from public.muc_teachers where lower(btrim(name)) = lower(btrim(new.teacher));
  end if;
  if tg_op = 'INSERT' or new.module is distinct from old.module or new.module_id is null then
    insert into public.muc_modules(name) values (btrim(new.module)) on conflict do nothing;
    select id into new.module_id from public.muc_modules where lower(btrim(name)) = lower(btrim(new.module));
  end if;
  return new;
end;
$$;
create trigger muc_weekly_directory before insert or update on public.muc_weekly_classes
for each row execute function public.muc_link_weekly_directory();

create table public.muc_enrollments (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid references public.muc_weekly_classes(id) on delete set null,
  student_id uuid not null references public.muc_students(id),
  module_id uuid not null references public.muc_modules(id),
  term text not null check (char_length(btrim(term)) between 1 and 80),
  active boolean not null default true
);
create unique index muc_enrollment_roster on public.muc_enrollments (schedule_id, student_id, term) where schedule_id is not null;

create table public.muc_sessions (
  id uuid primary key default gen_random_uuid(),
  revision uuid not null default gen_random_uuid(),
  schedule_id uuid references public.muc_weekly_classes(id) on delete set null,
  session_date date not null,
  room text check (room in ('pink','purple','yellow','blue')),
  start_minute integer not null check (start_minute >= 540 and start_minute % 15 = 0),
  end_minute integer not null check (end_minute <= 1140 and end_minute > start_minute and end_minute % 15 = 0),
  teacher_id uuid not null references public.muc_teachers(id),
  teacher_name text not null,
  employment_type text not null check (employment_type in ('part_time','full_time','unspecified')),
  facilitator_id uuid references public.muc_teachers(id),
  module_id uuid not null references public.muc_modules(id),
  module_name text not null,
  track text check (track in ('JK','LK')),
  term text not null default '' check (char_length(term) <= 80),
  lesson_number smallint check (lesson_number between 1 and 20),
  kind text not null check (kind in ('Regular','MU','CU','Trial','Training','MUC','CC','HC')),
  state text not null default 'scheduled' check (state in ('scheduled','in_progress','completed','cancelled','no_show')),
  actual_minutes integer check (actual_minutes between 1 and 600),
  activity_attended boolean not null default false,
  notes text not null default '' check (char_length(notes) <= 5000),
  cancellation_reason text not null default '' check (char_length(cancellation_reason) <= 1000),
  compensation_state text not null default 'pending' check (compensation_state in ('pending','approved','declined')),
  compensation_rupiah integer check (compensation_rupiah >= 0),
  started_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (schedule_id, session_date),
  check (compensation_state <> 'approved' or compensation_rupiah is not null),
  check (kind in ('Training','MUC') or room is not null),
  exclude using gist (session_date with =, room with =, int4range(start_minute,end_minute) with &&)
    where (state not in ('cancelled','no_show')),
  exclude using gist (session_date with =, teacher_id with =, int4range(start_minute,end_minute) with &&)
    where (state not in ('cancelled','no_show'))
);
create index muc_session_teacher_date on public.muc_sessions(teacher_id, session_date);

create table public.muc_session_assignments (
  session_id uuid not null references public.muc_sessions(id),
  teacher_id uuid not null references public.muc_teachers(id),
  session_date date not null,
  start_minute integer not null,
  end_minute integer not null,
  primary key(session_id,teacher_id),
  exclude using gist(session_date with =,teacher_id with =,int4range(start_minute,end_minute) with &&)
);
create function public.muc_sync_session_assignments()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.muc_session_assignments where session_id=new.id;
  if new.state not in ('cancelled','no_show') then
    insert into public.muc_session_assignments(session_id,teacher_id,session_date,start_minute,end_minute)
    select new.id,teacher,new.session_date,new.start_minute,new.end_minute
    from (select distinct unnest(array[new.teacher_id,new.facilitator_id]) as teacher) assigned where teacher is not null;
  end if;
  return new;
end;
$$;
create trigger muc_sync_session_assignments after insert or update on public.muc_sessions
for each row execute function public.muc_sync_session_assignments();
alter table public.muc_session_assignments enable row level security;
revoke all on public.muc_session_assignments from public,anon,authenticated;
revoke all on function public.muc_sync_session_assignments() from public,anon,authenticated;

create table public.muc_attendance (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.muc_sessions(id),
  student_id uuid not null references public.muc_students(id),
  student_name text not null,
  enrollment_id uuid references public.muc_enrollments(id),
  lesson_number smallint check (lesson_number between 1 and 20),
  mode text not null check (mode in ('Regular','MU','CU','Trial','CC','HC')),
  presence text not null default 'pending' check (presence in ('pending','present','absent','excused')),
  recorded_at timestamptz,
  recorded_by uuid references auth.users(id),
  unique(session_id, student_id)
);
create unique index muc_one_completed_lesson on public.muc_attendance(enrollment_id, lesson_number)
where presence = 'present' and enrollment_id is not null and lesson_number is not null;

create table public.muc_teacher_availability (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.muc_teachers(id),
  available_date date not null,
  start_minute integer not null check (start_minute >= 540 and start_minute % 15 = 0),
  end_minute integer not null check (end_minute <= 1140 and end_minute > start_minute and end_minute % 15 = 0),
  confirmed boolean not null default true,
  updated_at timestamptz not null default now(),
  exclude using gist (teacher_id with =, available_date with =, int4range(start_minute,end_minute) with &&)
);

create table public.muc_academic_audit (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.muc_sessions(id),
  actor uuid references auth.users(id),
  action text not null,
  changed_at timestamptz not null default now(),
  before_data jsonb,
  after_data jsonb
);

create function public.muc_can_access_session(session uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select public.muc_is_trainer() or exists(
    select from public.muc_sessions where id = session and
    (teacher_id = public.muc_teacher_id() or facilitator_id = public.muc_teacher_id())
  );
$$;
revoke all on function public.muc_can_access_session(uuid) from public, anon;
grant execute on function public.muc_can_access_session(uuid) to authenticated;

alter table public.muc_teachers enable row level security;
alter table public.muc_modules enable row level security;
alter table public.muc_students enable row level security;
alter table public.muc_enrollments enable row level security;
alter table public.muc_sessions enable row level security;
alter table public.muc_attendance enable row level security;
alter table public.muc_teacher_availability enable row level security;
alter table public.muc_academic_audit enable row level security;
revoke all on public.muc_teachers, public.muc_modules, public.muc_students, public.muc_enrollments,
  public.muc_sessions, public.muc_attendance, public.muc_teacher_availability, public.muc_academic_audit from public, anon, authenticated;
grant select on public.muc_teachers, public.muc_modules, public.muc_students, public.muc_enrollments,
  public.muc_sessions, public.muc_attendance, public.muc_teacher_availability, public.muc_academic_audit to authenticated;
grant insert, update on public.muc_teachers, public.muc_modules, public.muc_students to authenticated;

create policy "Coordinator manages teacher directory" on public.muc_teachers for all to authenticated
using (public.muc_is_trainer()) with check (public.muc_is_trainer());
create policy "Teachers see own profile" on public.muc_teachers for select to authenticated using (id = public.muc_teacher_id());
create policy "Staff read modules" on public.muc_modules for select to authenticated using (public.muc_academic_access());
create policy "Coordinator manages modules" on public.muc_modules for all to authenticated
using (public.muc_is_trainer()) with check (public.muc_is_trainer());
create policy "Coordinator manages students" on public.muc_students for all to authenticated
using (public.muc_is_trainer()) with check (public.muc_is_trainer());
create policy "Teachers see assigned students" on public.muc_students for select to authenticated
using (exists(select from public.muc_attendance a where a.student_id = muc_students.id and public.muc_can_access_session(a.session_id)));
create policy "Staff read assigned enrollments" on public.muc_enrollments for select to authenticated
using (public.muc_is_trainer() or exists(select from public.muc_attendance a
  where a.student_id = muc_enrollments.student_id and public.muc_can_access_session(a.session_id)));
create policy "Staff read assigned sessions" on public.muc_sessions for select to authenticated using(public.muc_can_access_session(id));
create policy "Staff read assigned attendance" on public.muc_attendance for select to authenticated using(public.muc_can_access_session(session_id));
create policy "Staff read own availability" on public.muc_teacher_availability for select to authenticated
using(public.muc_is_trainer() or teacher_id = public.muc_teacher_id());
create policy "Teachers read own weekly classes" on public.muc_weekly_classes for select to authenticated
using(teacher_id=public.muc_teacher_id());
create policy "Coordinator reads audit" on public.muc_academic_audit for select to authenticated using(public.muc_is_trainer());

create function public.muc_academic_identity()
returns jsonb language sql stable security definer set search_path = ''
as $$ select jsonb_build_object('coordinator', public.muc_is_trainer(), 'teacher_id',public.muc_teacher_id()); $$;
revoke all on function public.muc_academic_identity() from public, anon;
grant execute on function public.muc_academic_identity() to authenticated;

create function public.muc_materialize_day(target_date date)
returns integer language plpgsql security definer set search_path = ''
as $$
declare w public.muc_weekly_classes; sid uuid; student text; learner uuid; enrollment uuid; matches integer; result integer := 0;
begin
  if not public.muc_academic_access() then raise insufficient_privilege; end if;
  if target_date is null then raise exception 'Select a date.'; end if;
  perform pg_advisory_xact_lock(hashtext('muc-day-' || target_date::text));
  for w in select * from public.muc_weekly_classes
    where weekday = extract(isodow from target_date)
    and (public.muc_is_trainer() or teacher_id=public.muc_teacher_id()) and not exists(
      select from public.muc_sessions where schedule_id = muc_weekly_classes.id and session_date = target_date)
  loop
    if (select employment_type from public.muc_teachers where id=w.teacher_id)='unspecified' then
      raise exception 'Classify % as part-time or full-time in Academic Directory first.',w.teacher;
    end if;
    if w.status in ('Reguler','MU','CU','CC','HC') and
      (btrim(w.term) = '' or (select track from public.muc_modules where id=w.module_id) is null) then
      raise exception 'Set a term and JK/LK category for module % before generating sessions.', w.module;
    end if;
    insert into public.muc_sessions(schedule_id,session_date,room,start_minute,end_minute,teacher_id,
      teacher_name,employment_type,module_id,module_name,track,term,kind)
    select w.id,target_date,w.room,w.start_minute,w.end_minute,w.teacher_id,t.name,t.employment_type,w.module_id,m.name,m.track,
      w.term,case when w.status='Reguler' then 'Regular' else w.status end
    from public.muc_teachers t, public.muc_modules m where t.id=w.teacher_id and m.id=w.module_id
    returning id into sid;
    if w.status not in ('Training','MUC') then
      for student in select distinct btrim(name) from unnest(w.students) name where btrim(name) <> '' loop
        select e.student_id, e.id into learner,enrollment from public.muc_enrollments e
          join public.muc_students s on s.id=e.student_id
          where e.schedule_id=w.id and e.term=w.term and s.name=student limit 1;
        if learner is null then
          select count(*),min(id::text)::uuid into matches,learner from public.muc_students where name=student and active;
          if matches>1 then raise exception 'More than one student is named %. Select the student ID in a dated session.',student; end if;
          if learner is null then insert into public.muc_students(name) values(student) returning id into learner; end if;
          enrollment := null;
          if btrim(w.term) <> '' then
            select count(*),min(id::text)::uuid into matches,enrollment from public.muc_enrollments
            where student_id=learner and module_id=w.module_id and term=w.term and schedule_id is null;
            if matches>1 then raise exception 'Choose the regular class enrollment for % in a dated session.',student; end if;
            if enrollment is null then
              insert into public.muc_enrollments(schedule_id, student_id, module_id, term)
              values(w.id,learner,w.module_id,w.term) returning id into enrollment;
            else
              update public.muc_enrollments set schedule_id=w.id where id=enrollment;
            end if;
          end if;
        end if;
        insert into public.muc_attendance(session_id,student_id,student_name,enrollment_id,mode)
        values(sid,learner,student,enrollment,case when w.status='Reguler' then 'Regular' else w.status end);
        learner := null; enrollment := null;
      end loop;
    end if;
    result := result+1;
  end loop;
  return result;
end;
$$;

create function public.muc_save_session(details jsonb, session_id uuid default null, expected_revision uuid default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare previous public.muc_sessions; stored public.muc_sessions; teacher public.muc_teachers; module public.muc_modules;
  item jsonb; student public.muc_students; enrollment uuid; matches integer; term_name text := btrim(coalesce(details->>'term',''));
begin
  if not public.muc_is_trainer() then raise insufficient_privilege; end if;
  if session_id is not null then
    select * into previous from public.muc_sessions where id=session_id for update;
    if not found or previous.revision is distinct from expected_revision then
      raise exception 'This session changed. Reopen it before saving.';
    end if;
    if previous.state <> 'scheduled' then raise exception 'Only scheduled sessions can be rescheduled.'; end if;
  end if;
  select * into teacher from public.muc_teachers where id=(details->>'teacher_id')::uuid and active;
  select * into module from public.muc_modules where id=(details->>'module_id')::uuid and active;
  if teacher.id is null or module.id is null then raise exception 'Select an active teacher and module.'; end if;
  if teacher.employment_type='unspecified' then raise exception 'Classify the teacher as part-time or full-time first.'; end if;
  if details->>'kind' in ('Regular','MU','CU','CC','HC') and (module.track is null or term_name='') then
    raise exception 'Set the module category (JK/LK) and term first.';
  end if;
  if jsonb_typeof(details->'students') is distinct from 'array' or jsonb_array_length(details->'students') > 100 then
    raise exception 'Select up to 100 students.';
  end if;
  if previous.id is null then
    insert into public.muc_sessions(session_date,room,start_minute,end_minute,teacher_id,teacher_name,
      employment_type,facilitator_id,module_id,module_name,track,term,lesson_number,kind,notes)
    values((details->>'session_date')::date,nullif(details->>'room',''),(details->>'start_minute')::int,
      (details->>'end_minute')::int,teacher.id,teacher.name,teacher.employment_type,nullif(details->>'facilitator_id','')::uuid,
      module.id,module.name,module.track,term_name,nullif(details->>'lesson_number','')::smallint,
      details->>'kind',coalesce(details->>'notes','')) returning * into stored;
  else
    update public.muc_sessions set session_date=(details->>'session_date')::date,room=nullif(details->>'room',''),
      start_minute=(details->>'start_minute')::int,end_minute=(details->>'end_minute')::int,
      teacher_id=teacher.id,teacher_name=teacher.name,employment_type=teacher.employment_type,facilitator_id=nullif(details->>'facilitator_id','')::uuid,
      module_id=module.id,module_name=module.name,track=module.track,term=term_name,
      lesson_number=nullif(details->>'lesson_number','')::smallint,kind=details->>'kind',
      notes=coalesce(details->>'notes',''),revision=gen_random_uuid(),updated_at=now()
    where id=previous.id returning * into stored;
    if exists(select from public.muc_attendance where muc_attendance.session_id=stored.id and presence<>'pending') then
      raise exception 'Preserve recorded attendance. Correct this session through the attendance form.';
    end if;
    delete from public.muc_attendance where muc_attendance.session_id=stored.id;
  end if;
  if stored.kind not in ('Training','MUC') then
    for item in select value from jsonb_array_elements(details->'students') loop
      select * into student from public.muc_students where id=(item->>'student_id')::uuid and active;
      if student.id is null then raise exception 'Select an active student.'; end if;
      enrollment := nullif(item->>'enrollment_id','')::uuid;
      if enrollment is not null and not exists(select from public.muc_enrollments e
        where e.id=enrollment and e.student_id=student.id and e.term=term_name and e.module_id=module.id) then
        raise exception 'The enrollment must match this student, term, and module.';
      end if;
      if enrollment is null and stored.kind <> 'Trial' then
        select count(*),min(id::text)::uuid into matches,enrollment from public.muc_enrollments e
        where e.student_id=student.id and e.module_id=module.id and e.term=term_name and e.active;
        if matches>1 then raise exception 'Choose the existing regular class enrollment for this student.'; end if;
        if enrollment is null then
          insert into public.muc_enrollments(student_id,module_id,term) values(student.id,module.id,term_name) returning id into enrollment;
        end if;
      end if;
      insert into public.muc_attendance(session_id,student_id,student_name,enrollment_id,lesson_number,mode)
      values(stored.id,student.id,student.name,enrollment,stored.lesson_number,
        case when stored.kind='Regular' then 'Regular' else stored.kind end);
    end loop;
  end if;
  insert into public.muc_academic_audit(session_id,actor,action,before_data,after_data)
    values(stored.id,auth.uid(),'session_saved',to_jsonb(previous),to_jsonb(stored));
  return stored.id;
end;
$$;

create function public.muc_record_attendance(session_id uuid, expected_revision uuid, entries jsonb,
  finish boolean default false, activity_attended boolean default false, actual_minutes integer default null,
  notes text default '', correction_reason text default '')
returns void language plpgsql security definer set search_path = ''
as $$
declare s public.muc_sessions; item jsonb; old_entry public.muc_attendance; new_entry public.muc_attendance;
  coordinator boolean := public.muc_is_trainer(); present_count int;
begin
  if not public.muc_can_access_session(session_id) then raise insufficient_privilege; end if;
  select * into s from public.muc_sessions where id=session_id for update;
  if not found or s.revision is distinct from expected_revision then raise exception 'This session changed. Reopen it before saving.'; end if;
  if s.state='cancelled' then raise exception 'This session was cancelled. Create a new session to record teaching.'; end if;
  if s.state in ('completed','cancelled','no_show') and (not coordinator or btrim(correction_reason)='') then
    raise exception 'A coordinator and correction reason are required to change a finalized session.';
  end if;
  if s.session_date > (now() at time zone 'Asia/Jakarta')::date then raise exception 'Attendance cannot be recorded before the session date.'; end if;
  finish := finish or s.state in ('completed','no_show');
  if jsonb_typeof(entries) is distinct from 'array' or jsonb_array_length(entries) > 100 then raise exception 'Invalid attendance list.'; end if;
  if char_length(notes)>5000 or char_length(correction_reason)>1000 then raise exception 'Notes are too long.'; end if;
  for item in select value from jsonb_array_elements(entries) loop
    select * into old_entry from public.muc_attendance where id=(item->>'id')::uuid and muc_attendance.session_id=s.id for update;
    if not found then raise exception 'Student does not belong to this session.'; end if;
    if s.kind='Trial' and item->>'mode'<>'Trial' then raise exception 'Trial sessions use trial attendance.'; end if;
    if s.kind in ('Regular','MU','CU') and item->>'mode' not in ('Regular','MU','CU') then raise exception 'Choose Regular, MU, or CU.'; end if;
    update public.muc_attendance a set presence=item->>'presence',mode=item->>'mode',
      lesson_number=nullif(item->>'lesson_number','')::smallint,
      recorded_at=case when item->>'presence'='pending' then null else now() end,
      recorded_by=case when item->>'presence'='pending' then null else auth.uid() end
    where a.id=old_entry.id and (a.presence is distinct from item->>'presence'
      or a.mode is distinct from item->>'mode' or a.lesson_number is distinct from nullif(item->>'lesson_number','')::smallint)
    returning * into new_entry;
    if found then
      insert into public.muc_academic_audit(session_id,actor,action,before_data,after_data)
      values(s.id,auth.uid(),'attendance',to_jsonb(old_entry),to_jsonb(new_entry));
    end if;
  end loop;
  if finish and s.kind not in ('Training','MUC') and (
    not exists(select from public.muc_attendance a where a.session_id=s.id) or
    exists(select from public.muc_attendance a where a.session_id=s.id and a.presence='pending')) then
    raise exception 'Record every student as present, absent, or excused before completing.';
  end if;
  if finish and s.kind in ('Regular','MU','CU') and exists(
    select from public.muc_attendance a where a.session_id=s.id and a.presence='present' and a.lesson_number is null) then
    raise exception 'Choose the lesson for each present student.';
  end if;
  if finish and s.kind in ('Training','MUC') and (not activity_attended or actual_minutes is null) then
    raise exception 'Confirm activity attendance and duration.';
  end if;
  select count(*) into present_count from public.muc_attendance a where a.session_id=s.id and a.presence='present';
  update public.muc_sessions set
    state=case when finish then case when s.kind in ('Training','MUC') or present_count>0 then 'completed' else 'no_show' end
      when present_count>0 or muc_record_attendance.activity_attended then 'in_progress' else 'scheduled' end,
    activity_attended=muc_record_attendance.activity_attended,actual_minutes=muc_record_attendance.actual_minutes,
    notes=muc_record_attendance.notes,started_at=case when present_count>0 or muc_record_attendance.activity_attended then coalesce(s.started_at,now()) else s.started_at end,
    completed_at=case when finish then now() else null end,cancelled_at=null,cancellation_reason='',
    compensation_state='pending',compensation_rupiah=null,revision=gen_random_uuid(),updated_at=now()
  where id=s.id;
  insert into public.muc_academic_audit(session_id,actor,action,before_data,after_data)
  values(s.id,auth.uid(),case when s.state in ('completed','cancelled','no_show') then 'correction: '||correction_reason
    when finish then 'session_completed' else 'attendance_saved' end,to_jsonb(s),
    (select to_jsonb(updated) from public.muc_sessions updated where id=s.id));
end;
$$;

create function public.muc_cancel_session(session_id uuid, expected_revision uuid, reason text)
returns void language plpgsql security definer set search_path = ''
as $$
declare s public.muc_sessions;
begin
  if not public.muc_can_access_session(session_id) then raise insufficient_privilege; end if;
  select * into s from public.muc_sessions where id=session_id for update;
  if not found or s.revision is distinct from expected_revision then raise exception 'This session changed. Reopen it before cancelling.'; end if;
  if s.state not in ('scheduled','in_progress') and not (s.state='no_show' and public.muc_is_trainer()) then
    raise exception 'This session is already finalized.';
  end if;
  if s.state='in_progress' and not public.muc_is_trainer() then raise exception 'Contact the coordinator to cancel an ongoing class.'; end if;
  if char_length(btrim(reason)) not between 1 and 1000 then raise exception 'Enter a cancellation reason.'; end if;
  update public.muc_sessions set state='cancelled',cancellation_reason=btrim(reason),cancelled_at=now(),
    revision=gen_random_uuid(),updated_at=now() where id=s.id;
  insert into public.muc_academic_audit(session_id,actor,action,before_data,after_data)
  values(s.id,auth.uid(),'cancelled',to_jsonb(s),jsonb_build_object('reason',reason));
end;
$$;

create function public.muc_set_compensation(session_id uuid, expected_revision uuid, decision text, amount integer)
returns void language plpgsql security definer set search_path = ''
as $$
declare s public.muc_sessions;
begin
  if not public.muc_is_trainer() then raise insufficient_privilege; end if;
  select * into s from public.muc_sessions where id=session_id for update;
  if not found or s.revision is distinct from expected_revision then raise exception 'This session changed. Reopen it first.'; end if;
  if s.state <> 'cancelled' or s.kind not in ('MU','CU','Trial') then raise exception 'Only cancelled MU, CU, and Trial sessions have compensation.'; end if;
  if decision not in ('approved','declined') or (decision='approved' and (amount is null or amount<0)) then raise exception 'Enter the approved compensation amount.'; end if;
  update public.muc_sessions set compensation_state=decision,compensation_rupiah=case when decision='approved' then amount else null end,
    revision=gen_random_uuid(),updated_at=now() where id=s.id;
  insert into public.muc_academic_audit(session_id,actor,action,before_data,after_data)
  values(s.id,auth.uid(),'compensation',to_jsonb(s),jsonb_build_object('decision',decision,'amount',amount));
end;
$$;

create function public.muc_save_availability(teacher uuid, first_date date, last_date date, weekdays integer[],
  starts integer, ends integer, confirmed boolean default true)
returns void language plpgsql security definer set search_path = ''
as $$
declare day date;
begin
  if not public.muc_is_trainer() and teacher is distinct from public.muc_teacher_id() then raise insufficient_privilege; end if;
  if teacher is null or first_date is null or last_date is null or last_date<first_date or last_date-first_date>92
    or weekdays is null or cardinality(weekdays) not between 1 and 7 or not weekdays <@ array[1,2,3,4,5,6,7]
    then raise exception 'Choose days within a period of up to 93 days.'; end if;
  if first_date < (now() at time zone 'Asia/Jakarta')::date then raise exception 'Availability can be confirmed from today onwards.'; end if;
  for day in select value::date from generate_series(first_date::timestamp,last_date::timestamp,'1 day') value
    where extract(isodow from value)::integer=any(weekdays) loop
    insert into public.muc_teacher_availability(teacher_id,available_date,start_minute,end_minute,confirmed)
    values(teacher,day,starts,ends,confirmed);
  end loop;
end;
$$;
create function public.muc_delete_availability(availability_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.muc_teacher_availability where id=availability_id and
    (public.muc_is_trainer() or teacher_id=public.muc_teacher_id());
  if not found then raise insufficient_privilege; end if;
end;
$$;

create view public.muc_teacher_activity with (security_invoker=true) as
select s.id as session_id,s.session_date,s.teacher_id,s.teacher_name,s.employment_type,s.module_name,s.term,s.kind,s.state,
  s.track,s.start_minute,s.end_minute,s.compensation_state,s.compensation_rupiah,
  case when s.kind='Regular' then 'Regular '||coalesce(s.track,'Unclassified')
    when s.kind in ('MU','CU') then 'CU/MU '||coalesce(s.track,'Unclassified')
    when s.kind in ('Training','MUC') then 'Training & MUC' else s.kind end as category,
  case when s.state='completed' and s.kind in ('Regular','MU','CU','Trial')
    and exists(select from public.muc_attendance a where a.session_id=s.id and a.presence='present') then 1 else 0 end as classes,
  case when s.state='completed' and s.kind in ('Training','MUC') and s.activity_attended then s.actual_minutes else 0 end as minutes,
  s.state='cancelled' and s.kind in ('MU','CU','Trial') as cancellation,
  (s.state='completed' and s.kind in ('CC','HC')) or
    (s.state='no_show' and s.kind in ('MU','CU','Trial')) as needs_review
from public.muc_sessions s;
revoke all on public.muc_teacher_activity from public, anon;
grant select on public.muc_teacher_activity to authenticated;

create view public.muc_attendance_detail with (security_invoker=true) as
select a.*, s.session_date, s.term, s.module_name, s.teacher_name, s.kind, s.state
from public.muc_attendance a join public.muc_sessions s on s.id=a.session_id;
revoke all on public.muc_attendance_detail from public, anon;
grant select on public.muc_attendance_detail to authenticated;

create function public.muc_broadcast_academic_change()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform realtime.send(jsonb_build_object('table',tg_table_name), 'changed', 'muc:academic', true);
  return null;
end;
$$;
create policy "Academic staff receive change notifications" on realtime.messages for select to authenticated
using (realtime.topic()='muc:academic' and extension='broadcast' and public.muc_academic_access());
create trigger muc_sessions_changed after insert or update or delete on public.muc_sessions
for each statement execute function public.muc_broadcast_academic_change();
create trigger muc_weekly_changed after insert or update or delete on public.muc_weekly_classes
for each statement execute function public.muc_broadcast_academic_change();
create trigger muc_attendance_changed after insert or update or delete on public.muc_attendance
for each statement execute function public.muc_broadcast_academic_change();
create trigger muc_availability_changed after insert or update or delete on public.muc_teacher_availability
for each statement execute function public.muc_broadcast_academic_change();
create trigger muc_teachers_changed after insert or update on public.muc_teachers
for each statement execute function public.muc_broadcast_academic_change();
create trigger muc_modules_changed after insert or update on public.muc_modules
for each statement execute function public.muc_broadcast_academic_change();
create trigger muc_students_changed after insert or update on public.muc_students
for each statement execute function public.muc_broadcast_academic_change();

revoke all on function public.muc_materialize_day(date),public.muc_save_session(jsonb,uuid,uuid),
  public.muc_record_attendance(uuid,uuid,jsonb,boolean,boolean,integer,text,text),
  public.muc_cancel_session(uuid,uuid,text),public.muc_set_compensation(uuid,uuid,text,integer),
  public.muc_save_availability(uuid,date,date,integer[],integer,integer,boolean),public.muc_delete_availability(uuid)
  from public, anon;
grant execute on function public.muc_materialize_day(date),public.muc_save_session(jsonb,uuid,uuid),
  public.muc_record_attendance(uuid,uuid,jsonb,boolean,boolean,integer,text,text),
  public.muc_cancel_session(uuid,uuid,text),public.muc_set_compensation(uuid,uuid,text,integer),
  public.muc_save_availability(uuid,date,date,integer[],integer,integer,boolean),public.muc_delete_availability(uuid)
  to authenticated;
revoke all on function public.muc_link_weekly_directory(),public.muc_broadcast_academic_change() from public,anon,authenticated;

create function public.muc_teacher_email_registered(email_address text)
returns boolean language sql stable security definer set search_path = ''
as $$ select exists(select from public.muc_teachers where active and email=lower(btrim(email_address))); $$;
revoke all on function public.muc_teacher_email_registered(text) from public;
grant execute on function public.muc_teacher_email_registered(text) to anon,authenticated;

create or replace function public.muc_reset_email_registered(email_address text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists(select from auth.users account where lower(account.email)=lower(btrim(email_address))
    and account.email_confirmed_at is not null and account.deleted_at is null and char_length(email_address)<=254
    and (exists(select from public.muc_trainers where email=lower(btrim(email_address)))
      or exists(select from public.muc_teachers where email=lower(btrim(email_address)) and active)));
$$;

create function public.muc_import_academic_directory(teachers jsonb, modules jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.muc_is_trainer() then raise insufficient_privilege; end if;
  if jsonb_array_length(teachers)>500 or jsonb_array_length(modules)>500 then raise exception 'Directory is too large.'; end if;
  insert into public.muc_teachers(name) select distinct btrim(value->>'name') from jsonb_array_elements(teachers)
  on conflict do nothing;
  insert into public.muc_modules(name) select distinct btrim(value->>'name') from jsonb_array_elements(modules)
  on conflict do nothing;
end;
$$;
revoke all on function public.muc_import_academic_directory(jsonb,jsonb) from public, anon;
grant execute on function public.muc_import_academic_directory(jsonb,jsonb) to authenticated;

create function public.muc_teacher_readiness(target_date date, starts integer, ends integer)
returns table(id uuid,name text,status text) language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.muc_is_trainer() then raise insufficient_privilege; end if;
  if starts is null or ends is null or starts<540 or ends>1140 or starts>=ends then raise exception 'Choose a valid time interval.'; end if;
  return query select t.id,t.name,case
    when exists(select from public.muc_session_assignments a where a.teacher_id=t.id and a.session_date=target_date
      and a.start_minute<ends and starts<a.end_minute)
      or exists(select from public.muc_weekly_classes w where w.teacher_id=t.id and w.weekday=extract(isodow from target_date)
        and w.start_minute<ends and starts<w.end_minute and not exists(
          select from public.muc_sessions s where s.schedule_id=w.id and s.session_date=target_date)) then 'Busy'
    when not exists(select from public.muc_teacher_availability a where a.teacher_id=t.id and a.available_date=target_date) then 'Not confirmed'
    when coalesce((select range_agg(int4range(a.start_minute,a.end_minute)) @> int4range(starts,ends)
      from public.muc_teacher_availability a where a.teacher_id=t.id and a.available_date=target_date and a.confirmed),false)
      then 'Ready'
    else 'Unavailable' end
  from public.muc_teachers t where t.active order by t.name;
end;
$$;
revoke all on function public.muc_teacher_readiness(date,integer,integer) from public,anon;
grant execute on function public.muc_teacher_readiness(date,integer,integer) to authenticated;
reset search_path;
