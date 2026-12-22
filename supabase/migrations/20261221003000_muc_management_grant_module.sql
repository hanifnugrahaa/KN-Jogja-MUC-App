begin;
create function public.muc_management_grant_module(target_teacher uuid,target_module uuid,lesson_group text,reason text,
 source text default 'Coordinator Grant',historical_report uuid default null,effective_date date default (now() at time zone 'Asia/Jakarta')::date)
returns integer language plpgsql security definer set search_path='' as $$
declare v uuid;
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 select id into v from muc_management.curriculum_versions where module_id=target_module;
 return public.muc_management_grant(target_teacher,v,lesson_group,reason,source,historical_report,effective_date);
end $$;
revoke all on function public.muc_management_grant_module(uuid,uuid,text,text,text,uuid,date) from public,anon;
grant execute on function public.muc_management_grant_module(uuid,uuid,text,text,text,uuid,date) to authenticated;
notify pgrst,'reload schema';
commit;
