begin;

insert into public.muc_trainers(email) values ('weekly-schedule-trainer@example.test');
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"weekly-schedule-trainer@example.test"}', true);

insert into public.muc_weekly_classes(weekday, room, start_minute, end_minute, module, teacher, status, students)
values
  (1, 'pink', 600, 660, 'Scratch', 'Mr Ahsan', 'Reguler', array['Student fixture']),
  (1, 'pink', 660, 720, 'Scratch', 'Mr Ahsan', 'MU', '{}'),
  (2, 'pink', 600, 660, 'Scratch', 'Mr Ahsan', 'Reguler', '{}');

do $$
declare conflict text;
begin
  begin
    insert into public.muc_weekly_classes(weekday, room, start_minute, end_minute, module, teacher, status)
    values (1, 'pink', 645, 675, 'Scratch', 'Ms Karin', 'CC');
    raise exception 'Accepted overlapping classes in one room';
  exception when exclusion_violation then
    get stacked diagnostics conflict = constraint_name;
    if conflict <> 'muc_schedule_room_overlap' then raise; end if;
  end;
  begin
    update public.muc_weekly_classes set room = 'blue', start_minute = 645, teacher = ' mr   AHSAN '
    where weekday = 1 and start_minute = 660;
    raise exception 'Accepted overlapping classes for one teacher';
  exception when exclusion_violation then
    get stacked diagnostics conflict = constraint_name;
    if conflict <> 'muc_schedule_teacher_overlap' then raise; end if;
  end;
end;
$$;

select set_config('request.jwt.claims', '{"email":"weekly-schedule-nontrainer@example.test"}', true);
do $$
begin
  if exists (select from public.muc_weekly_classes) then
    raise exception 'Non-trainer can read weekly classes';
  end if;
end;
$$;

set local role anon;
do $$
begin
  begin
    perform students from public.muc_weekly_classes;
    raise exception 'Anonymous visitors can read student names';
  exception when insufficient_privilege then null;
  end;
end;
$$;

rollback;
