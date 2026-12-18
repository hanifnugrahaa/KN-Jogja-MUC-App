begin;
insert into storage.buckets(id,name,public,file_size_limit)
values ('lesson-evidence','lesson-evidence',false,5242880);

create table muc_management.submissions (
 assignment_id uuid primary key references muc_management.assignments,
 drive text not null default '' check(length(drive)<=2048),
 revision integer not null default 0,
 submitted_at timestamptz,
 submitted_by uuid,
 files jsonb
);
alter table muc_management.submissions enable row level security;
revoke all on muc_management.submissions from public, anon, authenticated;

create function muc_management.lesson_files(task uuid) returns jsonb
language sql set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('path',name,'size',(metadata->>'size')::bigint)
 order by created_at,name),'[]') from storage.objects
 where bucket_id='lesson-evidence' and name like task::text||'/%'
$$;

create function public.muc_evidence_access(path text, action text, bytes bigint default null)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare a muc_management.assignments; own_id uuid:=muc_management.authorized_teacher('monthly-task');
begin
 if path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[^/[:cntrl:]]{1,160}$' then return false; end if;
 select * into a from muc_management.assignments where id=split_part(path,'/',1)::uuid
 and (teacher_id=own_id or (action='read' and state='completed' and muc_management.is_coordinator())) for update;
 if not found or a.state='cancelled' then return false; end if;
 if a.state='completed' then
  return action='read' and exists(select from muc_management.submissions where assignment_id=a.id
   and files @> jsonb_build_array(jsonb_build_object('path',path)));
 end if;
 if exists(select from muc_management.unit_qualifications where teacher_id=a.teacher_id and unit_id=a.unit_id) then return false; end if;
 if action='insert' then
  if bytes is null then return true; end if; -- Storage preflight has no metadata yet.
  return bytes>0 and bytes+coalesce((select sum((f->>'size')::bigint) from jsonb_array_elements(muc_management.lesson_files(a.id)) f),0)<=5242880;
 end if;
 return action in ('read','delete');
end $$;
create policy lesson_read on storage.objects for select to authenticated
 using(bucket_id='lesson-evidence' and public.muc_evidence_access(name,'read'));
create policy lesson_insert on storage.objects for insert to authenticated
 with check(bucket_id='lesson-evidence' and public.muc_evidence_access(name,'insert',(metadata->>'size')::bigint));
create policy lesson_remove on storage.objects for delete to authenticated
 using(bucket_id='lesson-evidence' and public.muc_evidence_access(name,'delete'));

create function public.muc_management_submission(target_assignment uuid, operation text default 'load',
 expected_revision int default null, link text default '', expected_files jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a muc_management.assignments; s muc_management.submissions; evidence jsonb;
begin
 select * into a from muc_management.assignments where id=target_assignment and state<>'cancelled'
 and (teacher_id=muc_management.authorized_teacher('monthly-task') or
 (operation='load' and state='completed' and muc_management.is_coordinator())) for update;
 if not found then raise insufficient_privilege; end if;
 select * into s from muc_management.submissions where assignment_id=a.id;
 evidence:=coalesce(s.files,muc_management.lesson_files(a.id));
 if operation in ('save','submit') then
  if a.state<>'open' or s.submitted_at is not null or exists(select from muc_management.unit_qualifications
   where teacher_id=a.teacher_id and unit_id=a.unit_id) then raise insufficient_privilege; end if;
  if expected_revision is distinct from coalesce(s.revision,0) then raise exception 'Draft changed. Reopen this lesson.'; end if;
  link:=btrim(link);
  if operation='submit' then
   if expected_files is distinct from evidence then raise exception 'Attachments changed. Reopen this lesson.'; end if;
   if link='' and evidence='[]' then raise exception 'Add evidence first.'; end if;
   if link<>'' and link !~ '^https://(drive\.google\.com/(file/d/|drive/(u/[0-9]+/)?folders/|open\?id=)|docs\.google\.com/(document|spreadsheets|presentation|forms|drawings)/d/)[a-zA-Z0-9_-]+([/?#&][^[:space:]\\]*)?$' then
    raise exception 'Invalid Drive link.'; end if;
   if (select sum((f->>'size')::bigint) from jsonb_array_elements(evidence) f)>5242880 then raise exception 'Files exceed 5 MB.'; end if;
   update muc_management.assignments set state='completed',revision=revision+1 where id=a.id;
  end if;
  insert into muc_management.submissions(assignment_id,drive,revision,submitted_at,submitted_by,files)
  values(a.id,link,expected_revision+1,case when operation='submit' then now() end,
   case when operation='submit' then auth.uid() end,case when operation='submit' then evidence end)
  on conflict(assignment_id) do update set drive=excluded.drive,revision=excluded.revision,
   submitted_at=excluded.submitted_at,submitted_by=excluded.submitted_by,files=excluded.files returning * into s;
 end if;
 return jsonb_build_object('drive',coalesce(s.drive,''),'revision',coalesce(s.revision,0),'files',evidence,'submitted',s.submitted_at is not null);
end $$;

create function muc_management.discard_submission() returns trigger language plpgsql security definer set search_path='' as $$
begin
 delete from muc_management.submissions where assignment_id=new.id and submitted_at is null;
 return new;
end $$;
create trigger discard_submission after update of state on muc_management.assignments
 for each row when(new.state='cancelled') execute function muc_management.discard_submission();
revoke execute on function public.muc_management_submission(uuid,text,int,text,jsonb), public.muc_evidence_access(text,text,bigint) from public,anon;
grant execute on function public.muc_management_submission(uuid,text,int,text,jsonb), public.muc_evidence_access(text,text,bigint) to authenticated;
notify pgrst,'reload schema';
commit;

