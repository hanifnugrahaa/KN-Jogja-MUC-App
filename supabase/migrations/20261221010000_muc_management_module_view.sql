begin;
create function public.muc_management_module_view() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not muc_management.is_coordinator() then raise insufficient_privilege; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('module',m.name,'category',v.category,'teacher',t.name,'total',stats.total,'learned',stats.learned,'qualified',stats.qualified,'groups_total',stats.groups_total,'groups_passed',stats.groups_passed) order by m.name,t.name)
 from public.muc_modules m join muc_management.curriculum_versions v on v.module_id=m.id cross join public.muc_teachers t
 cross join lateral(select count(u.id) total,count(u.id) filter(where (a.id is not null and muc_management.learning_status(a.id) in ('Complete','Recognized')) or q.unit_id is not null) learned,
 count(q.unit_id) qualified,count(distinct u.group_code) groups_total,count(distinct u.group_code) filter(where q.unit_id is not null) groups_passed
 from muc_management.learning_units u left join muc_management.assignments a on a.unit_id=u.id and a.teacher_id=t.id and a.state<>'cancelled'
 left join muc_management.unit_qualifications q on q.unit_id=u.id and q.teacher_id=t.id where u.version_id=v.id) stats
 where m.active and t.active),'[]'::jsonb);
end $$;
revoke all on function public.muc_management_module_view() from public,anon;
grant execute on function public.muc_management_module_view() to authenticated;
notify pgrst,'reload schema';
commit;
