begin;
create table muc_management.submission_versions(
 assignment_id uuid not null references muc_management.assignments,
 revision int not null, drive text not null, files jsonb not null,
 submitted_at timestamptz not null, submitted_by uuid,
 primary key(assignment_id,revision)
);
create table muc_management.submission_edits(
 assignment_id uuid primary key references muc_management.assignments,
 revision int not null, drive text not null, keep_files boolean not null default true
);
alter table muc_management.submission_versions enable row level security;
alter table muc_management.submission_edits enable row level security;
revoke all on muc_management.submission_versions,muc_management.submission_edits from public,anon,authenticated;
create or replace function muc_management.lesson_files(task uuid) returns jsonb language sql set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('path',name,'size',(metadata->>'size')::bigint) order by created_at,name),'[]')
 from storage.objects where bucket_id='lesson-evidence' and name like task::text||'/%'
 and not exists(select from muc_management.refusals r where r.assignment_id=task and r.files @> jsonb_build_array(jsonb_build_object('path',name)))
 and not exists(select from muc_management.submission_versions v where v.assignment_id=task and v.files @> jsonb_build_array(jsonb_build_object('path',name)))
$$;

create function muc_management.edit_files(task uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce((select s.files from muc_management.submissions s join muc_management.submission_edits e on e.assignment_id=s.assignment_id where s.assignment_id=task and e.keep_files),'[]'::jsonb)
 || coalesce((select jsonb_agg(jsonb_build_object('path',o.name,'size',(o.metadata->>'size')::bigint) order by o.created_at,o.name)
 from storage.objects o where o.bucket_id='lesson-evidence' and o.name like task::text||'/%'
 and not exists(select from muc_management.submissions s where s.assignment_id=task and s.files @> jsonb_build_array(jsonb_build_object('path',o.name)))
 and not exists(select from muc_management.refusals r where r.assignment_id=task and r.files @> jsonb_build_array(jsonb_build_object('path',o.name)))
 and not exists(select from muc_management.submission_versions v where v.assignment_id=task and v.files @> jsonb_build_array(jsonb_build_object('path',o.name)))),'[]'::jsonb)
$$;

alter function public.muc_evidence_access(text,text,bigint) rename to muc_evidence_access_base;
revoke all on function public.muc_evidence_access_base(text,text,bigint) from public,anon,authenticated;
create function public.muc_evidence_access(path text,action text,bytes bigint default null) returns boolean language plpgsql security definer set search_path='' as $$
declare a muc_management.assignments; e muc_management.submission_edits; owner boolean; archived boolean;
begin
 if path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[^/[:cntrl:]]{1,160}$' then return false; end if;
 select * into a from muc_management.assignments where id=split_part(path,'/',1)::uuid for update;
 if not found or a.state='cancelled' then return false; end if;
 owner:=coalesce(a.teacher_id=muc_management.authorized_teacher('monthly-task'),false);
 if not owner and not muc_management.is_coordinator() then return false; end if;
 archived:=exists(select from muc_management.submission_versions v where v.assignment_id=a.id and v.files @> jsonb_build_array(jsonb_build_object('path',path)));
 if archived then return action='read' and muc_management.is_coordinator() or (action='read' and owner and exists(select from muc_management.submissions s where s.assignment_id=a.id and s.files @> jsonb_build_array(jsonb_build_object('path',path)))); end if;
 select * into e from muc_management.submission_edits where assignment_id=a.id;
 if e.assignment_id is not null and owner and not exists(select from muc_management.unit_qualifications where teacher_id=a.teacher_id and unit_id=a.unit_id) then
  if exists(select from muc_management.submissions s where s.assignment_id=a.id and s.files @> jsonb_build_array(jsonb_build_object('path',path))) then return action='read'; end if;
  if exists(select from muc_management.refusals r where r.assignment_id=a.id and r.files @> jsonb_build_array(jsonb_build_object('path',path))) then return action='read'; end if;
  if action='insert' then return bytes is null or (bytes>0 and bytes+coalesce((select sum((f->>'size')::bigint) from jsonb_array_elements(muc_management.edit_files(a.id)) f),0)<=5242880); end if;
  return action in ('read','delete');
 end if;
 return public.muc_evidence_access_base(path,action,bytes);
end $$;
revoke all on function public.muc_evidence_access(text,text,bigint) from public,anon;
grant execute on function public.muc_evidence_access(text,text,bigint) to authenticated;
drop policy lesson_read on storage.objects; drop policy lesson_insert on storage.objects; drop policy lesson_remove on storage.objects;
create policy lesson_read on storage.objects for select to authenticated using(bucket_id='lesson-evidence' and public.muc_evidence_access(name,'read'));
create policy lesson_insert on storage.objects for insert to authenticated with check(bucket_id='lesson-evidence' and public.muc_evidence_access(name,'insert',(metadata->>'size')::bigint));
create policy lesson_remove on storage.objects for delete to authenticated using(bucket_id='lesson-evidence' and public.muc_evidence_access(name,'delete'));

alter function public.muc_management_submission(uuid,text,int,text,jsonb) rename to muc_management_submission_base;
revoke all on function public.muc_management_submission_base(uuid,text,int,text,jsonb) from public,anon,authenticated;
create function public.muc_management_submission(target_assignment uuid,operation text default 'load',expected_revision int default null,
 link text default '',expected_files jsonb default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare a muc_management.assignments; s muc_management.submissions; e muc_management.submission_edits; evidence jsonb; result jsonb; owner boolean;
begin
 select * into a from muc_management.assignments where id=target_assignment and state<>'cancelled' for update;
 owner:=coalesce(a.teacher_id=muc_management.authorized_teacher('monthly-task'),false);
 if a.id is null or (not owner and not (operation='load' and muc_management.is_coordinator())) then raise insufficient_privilege; end if;
 select * into s from muc_management.submissions where assignment_id=a.id;
 select * into e from muc_management.submission_edits where assignment_id=a.id;
 if operation in ('edit','edit-save','edit-submit','replace-files','keep-files') then
  if not owner or s.submitted_at is null or exists(select from muc_management.unit_qualifications where teacher_id=a.teacher_id and unit_id=a.unit_id) then raise insufficient_privilege; end if;
  if operation='edit' then
   if expected_revision is distinct from s.revision then raise exception 'Submission changed.'; end if;
   insert into muc_management.submission_edits values(a.id,s.revision,s.drive,true) on conflict do nothing;
  else
   if e.assignment_id is null or expected_revision is distinct from e.revision then raise exception 'Draft changed.'; end if;
   if operation='edit-submit' then
    evidence:=muc_management.edit_files(a.id);
    link:=btrim(link);
    if expected_files is distinct from evidence or (link='' and evidence='[]') then raise exception 'Check evidence.'; end if;
    if link<>'' and link !~ '^https://(drive\.google\.com/(file/d/|drive/(u/[0-9]+/)?folders/|open\?id=)|docs\.google\.com/(document|spreadsheets|presentation|forms|drawings)/d/)[a-zA-Z0-9_-]+([/?#&][^[:space:]\\]*)?$' then raise exception 'Invalid Drive link.'; end if;
    if coalesce((select sum((f->>'size')::bigint) from jsonb_array_elements(evidence) f),0)>5242880 then raise exception 'Files exceed 5 MB.'; end if;
    insert into muc_management.submission_versions values(a.id,s.revision,s.drive,s.files,s.submitted_at,s.submitted_by);
    update muc_management.submissions set drive=link,files=evidence,revision=e.revision+1,submitted_at=now(),submitted_by=auth.uid() where assignment_id=a.id;
    delete from muc_management.submission_edits where assignment_id=a.id;
   else
    if operation='keep-files' and coalesce((select sum((f->>'size')::bigint) from jsonb_array_elements(s.files||muc_management.edit_files(a.id)) f),0)>5242880 then raise exception 'Files exceed 5 MB.'; end if;
    update muc_management.submission_edits set revision=revision+1,drive=link,keep_files=case when operation='replace-files' then false when operation='keep-files' then true else keep_files end where assignment_id=a.id;
   end if;
  end if;
 elsif operation<>'load' then
  return public.muc_management_submission_base(target_assignment,operation,expected_revision,link,expected_files);
 end if;
 result:=public.muc_management_submission_base(target_assignment,'load',null,'',null);
 select * into e from muc_management.submission_edits where assignment_id=a.id;
 if owner and e.assignment_id is not null then
  result:=result||jsonb_build_object('editing',true,'revision',e.revision,'drive',e.drive,'files',muc_management.edit_files(a.id),'keep_files',e.keep_files,
   'retained_files',coalesce(s.files,'[]'::jsonb));
 elsif muc_management.is_coordinator() then
  result:=result||jsonb_build_object('versions',coalesce((select jsonb_agg(to_jsonb(v) order by v.revision desc) from muc_management.submission_versions v where v.assignment_id=a.id),'[]'::jsonb));
 end if;
 return result;
end $$;
revoke all on function public.muc_management_submission(uuid,text,int,text,jsonb) from public,anon;
grant execute on function public.muc_management_submission(uuid,text,int,text,jsonb) to authenticated;

create function muc_management.clear_submission_edit() returns trigger language plpgsql set search_path='' as $$
begin
 if new.submitted_at is null then delete from muc_management.submission_edits where assignment_id=new.assignment_id; end if;
 return null;
end $$;
create trigger clear_refused_edit after update on muc_management.submissions for each row execute function muc_management.clear_submission_edit();
notify pgrst,'reload schema';
commit;
