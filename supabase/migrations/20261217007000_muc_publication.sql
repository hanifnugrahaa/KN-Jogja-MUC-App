begin;
create table muc_management.publications (
 id uuid primary key default gen_random_uuid(),
 booking_id uuid not null unique references muc_management.evaluations,
 published_at timestamptz not null default now(),
 published_by uuid not null,
 include_notes boolean not null
);
alter table muc_management.publications enable row level security;
revoke all on muc_management.publications from public,anon,authenticated;

create function public.muc_set_publication(target uuid, publish boolean, include_notes boolean default false, expected_id uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare current_id uuid;
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 perform from muc_management.evaluations e join muc_management.muc_bookings b on b.id=e.booking_id
 where e.booking_id=target and e.score is not null and b.evaluated_at is not null and b.cancelled_at is null for update of e;
 if not found or publish is null then raise exception 'Final evaluation required.'; end if;
 if publish and (select score from muc_management.evaluations where booking_id=target)<60 then raise exception 'Only a passing evaluation can be published.'; end if;
 select id into current_id from muc_management.publications where booking_id=target;
 if current_id is distinct from expected_id then raise exception 'Publication changed. Reopen the report.'; end if;
 if publish then
  if current_id is null then
   insert into muc_management.publications(booking_id,published_by,include_notes)
    values(target,auth.uid(),include_notes) returning id into current_id;
  end if;
  return current_id;
 end if;
 delete from muc_management.publications where booking_id=target;
 return null;
end $$;
revoke all on function public.muc_set_publication(uuid,boolean,boolean,uuid) from public,anon;
grant execute on function public.muc_set_publication(uuid,boolean,boolean,uuid) to authenticated;

-- Expose only report fields. Keep private booking IDs, email addresses and drafts out of public queries.
create view muc_management.public_reports as
 select id,evaluation,thresholds,shared_at,is_public from public.muc_shared_evaluations where is_public
 union all
 select p.id,jsonb_build_object('candidate',e.details->'candidate','topic',e.details->'topic',
 'lesson',e.details->'lesson','branch',e.details->'branch','evaluator',e.details->'evaluator',
 'date',e.details->'date','ratings',e.details->'ratings','override','automatic',
 'notes',case when p.include_notes then e.details->>'notes' else '' end),
 '{"high":85,"recommended":75,"conditional":60}'::jsonb,p.published_at,true
 from muc_management.publications p join muc_management.evaluations e using(booking_id)
 where e.score is not null;
revoke all on muc_management.public_reports from public,anon,authenticated;

create function public.muc_public_report(target uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('evaluation',evaluation,'thresholds',thresholds,'shared_at',shared_at,'id',id)
 from muc_management.public_reports where id=target
$$;
revoke all on function public.muc_public_report(uuid) from public;
grant execute on function public.muc_public_report(uuid) to anon,authenticated;


create or replace function public.muc_public_evaluations()
returns table (id uuid, evaluation jsonb, thresholds jsonb, shared_at timestamptz)
language sql stable security definer
set search_path = ''
as $$
  select entry.id, entry.evaluation, entry.thresholds, entry.shared_at
  from muc_management.public_reports entry
  where entry.is_public
  order by entry.shared_at desc;
$$;

create or replace function public.muc_public_evaluations_page(
  page_number integer default 1,
  search_text text default '',
  oldest_first boolean default false
)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  with filtered as not materialized (
    select entry.id, entry.evaluation, entry.thresholds, entry.shared_at
    from muc_management.public_reports entry
    where entry.is_public
      and strpos(
        lower(concat_ws(' ', entry.evaluation->>'candidate', entry.evaluation->>'topic',
          entry.evaluation->>'evaluator', entry.evaluation->>'branch')),
        lower(left(btrim(coalesce(search_text, '')), 120))
      ) > 0
  ), page as (
    select * from filtered
    order by
      case when oldest_first then evaluation->>'date' end asc nulls last,
      case when not coalesce(oldest_first, false) then evaluation->>'date' end desc nulls last,
      shared_at desc, id
    offset ((greatest(coalesce(page_number, 1), 1)::bigint - 1) * 5)
    limit 5
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(page) from page), '[]'::jsonb),
    'total', (select count(*) from filtered)
  );
$$;

create or replace function public.muc_public_evaluations_filtered(
  page_number integer default 1,
  search_text text default '',
  teacher_name text default '',
  from_date date default null,
  to_date date default null,
  recommendation_filter text default '',
  sort_column text default 'date',
  sort_descending boolean default true
)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  with candidates as not materialized (
    select entry.id, entry.evaluation, entry.thresholds, entry.shared_at,
      lower(coalesce(entry.evaluation->>'candidate', '')) as teacher,
      entry.evaluation->>'date' as evaluated_on,
      coalesce(rubric.score, 0) as score,
      case when rubric.rated = 8 then
        case
          when entry.evaluation->>'override' in ('Highly Recommended', 'Recommended', 'Recommended with Grooming', 'Not Recommended')
            then entry.evaluation->>'override'
          when rubric.score >= case when entry.thresholds->>'high' ~ '^[0-9]{1,3}$' then (entry.thresholds->>'high')::int else 85 end
            then 'Highly Recommended'
          when rubric.score >= case when entry.thresholds->>'recommended' ~ '^[0-9]{1,3}$' then (entry.thresholds->>'recommended')::int else 75 end
            then 'Recommended'
          when rubric.score >= case when entry.thresholds->>'conditional' ~ '^[0-9]{1,3}$' then (entry.thresholds->>'conditional')::int else 60 end
            then 'Recommended with Grooming'
          else 'Not Recommended'
        end
      end as recommendation
    from muc_management.public_reports entry
    cross join lateral (
      select sum((entry.evaluation->'ratings'->>criterion)::int * weight / 5) as score,
        count(*) as rated
      from (values ('preparation',10),('opening',10),('technical',20),('delivery',20),
        ('communication',10),('interaction',15),('management',10),('closing',5)) as weights(criterion, weight)
      where entry.evaluation->'ratings'->>criterion ~ '^[1-5]$'
    ) rubric
    where entry.is_public
      and strpos(lower(concat_ws(' ', entry.evaluation->>'candidate', entry.evaluation->>'topic',
        entry.evaluation->>'evaluator', entry.evaluation->>'branch')), lower(left(btrim(coalesce(search_text, '')), 120))) > 0
      and strpos(lower(coalesce(entry.evaluation->>'candidate', '')), lower(left(btrim(coalesce(teacher_name, '')), 120))) > 0
      and (from_date is null or entry.evaluation->>'date' >= to_char(from_date, 'YYYY-MM-DD'))
      and (to_date is null or entry.evaluation->>'date' <= to_char(to_date, 'YYYY-MM-DD'))
  ), filtered as not materialized (
    select * from candidates
    where coalesce(recommendation_filter, '') = '' or recommendation = recommendation_filter
  ), page as (
    select id, evaluation, thresholds, shared_at from filtered
    order by
      case when sort_column = 'teacher' and not sort_descending then teacher end asc,
      case when sort_column = 'teacher' and sort_descending then teacher end desc,
      case when sort_column = 'score' and not sort_descending then score end asc,
      case when sort_column = 'score' and sort_descending then score end desc,
      case when sort_column = 'date' and not sort_descending then evaluated_on end asc nulls last,
      case when sort_column = 'date' and sort_descending then evaluated_on end desc nulls last,
      shared_at desc, id
    offset ((greatest(coalesce(page_number, 1), 1)::bigint - 1) * 5)
    limit 5
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(page) from page), '[]'::jsonb),
    'total', (select count(*) from filtered)
  );
$$;

create or replace function public.muc_report_signature(evaluation_id uuid default null)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'dataUrl', 'data:image/png;base64,' || replace(encode(asset.png, 'base64'), chr(10), ''),
    'width', asset.width,
    'height', asset.height
  )
  from public.muc_report_signature_asset asset
  where (evaluation_id is null and (select public.muc_is_trainer()))
    or exists (
      select from muc_management.evaluations e join muc_management.muc_bookings b on b.id=e.booking_id
      where b.id=evaluation_id and e.score is not null and e.details->>'evaluator'='Mr Hanif'
      and (muc_management.is_coordinator() or b.teacher_id=muc_management.authorized_teacher('my-evaluations'))
    )
    or exists (
      select 1
      from muc_management.public_reports evaluation
      where evaluation.id = evaluation_id
        and evaluation.is_public
        and lower(btrim(evaluation.evaluation ->> 'evaluator'))
          ~ '^(mr[.]?[[:space:]]+)?hanif([[:space:]]+ardiyanta)?$'
    );
$$;

create or replace function public.muc_evaluation_history() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare t uuid:=muc_management.authorized_teacher('my-evaluations'); admin boolean:=muc_management.is_coordinator();
begin
 if not admin and t is null then raise insufficient_privilege; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'version',b.version_id,'details',e.details,'score',e.score,
 'publication_id',p.id,'published_at',p.published_at,'include_notes',coalesce(p.include_notes,false),
 'can_retake',g.status='Retake MUC' and not exists(select from muc_management.muc_bookings later
 where later.teacher_id=b.teacher_id and later.version_id=b.version_id and later.group_code=b.group_code
 and later.evaluated_at is not null and later.starts>b.starts)) order by b.starts desc)
 from muc_management.evaluations e join muc_management.muc_bookings b on b.id=e.booking_id
 left join muc_management.publications p on p.booking_id=b.id
 left join lateral muc_management.groups_for(b.teacher_id) g on g.version_id=b.version_id and g.group_code=b.group_code
 where e.score is not null and b.evaluated_at is not null and (admin or b.teacher_id=t)),'[]');
end $$;

notify pgrst,'reload schema';
commit;
