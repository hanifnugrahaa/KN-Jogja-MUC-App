create extension if not exists btree_gist with schema extensions;
set local search_path = public, extensions;

create table public.muc_weekly_classes (
  id uuid primary key default gen_random_uuid(),
  revision uuid not null default gen_random_uuid(),
  weekday smallint not null check (weekday between 1 and 7),
  room text not null check (room in ('pink', 'purple', 'yellow', 'blue')),
  start_minute integer not null check (start_minute >= 540 and start_minute % 15 = 0),
  end_minute integer not null check (end_minute <= 1140 and end_minute % 15 = 0 and end_minute > start_minute),
  module text not null check (char_length(btrim(module)) between 1 and 120),
  teacher text not null check (char_length(btrim(teacher)) between 1 and 120),
  teacher_key text generated always as (lower(btrim(regexp_replace(teacher, '[[:space:]]+', ' ', 'g')))) stored,
  term text not null default '' check (char_length(term) <= 80),
  lesson text not null default '' check (char_length(lesson) <= 120),
  status text not null check (status in ('Reguler', 'MU', 'CU', 'CC', 'HC')),
  students text[] not null default '{}' check (cardinality(students) <= 100),
  constraint muc_schedule_room_overlap exclude using gist
    (weekday with =, room with =, int4range(start_minute, end_minute) with &&),
  constraint muc_schedule_teacher_overlap exclude using gist
    (weekday with =, teacher_key with =, int4range(start_minute, end_minute) with &&)
);

alter table public.muc_weekly_classes enable row level security;
revoke all on public.muc_weekly_classes from public, anon, authenticated;
grant select, insert, update, delete on public.muc_weekly_classes to authenticated;

create policy "Trainers manage the weekly schedule"
on public.muc_weekly_classes for all to authenticated
using ((select public.muc_is_trainer()))
with check ((select public.muc_is_trainer()));
