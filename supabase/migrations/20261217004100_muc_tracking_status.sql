create or replace function public.muc_management_learning_catalog(target_teacher uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare own_teacher uuid:=muc_management.authorized_teacher('module-tracking');
begin
 if not muc_management.is_coordinator() and (own_teacher is null or own_teacher is distinct from target_teacher) then raise insufficient_privilege; end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
 'id',m.id,'name',m.name,'age',m.age_range,'category',v.category,
 'units',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'code',u.code,'group',u.group_code,
 'qualified',exists(select from muc_management.unit_qualifications q where q.teacher_id=target_teacher and q.unit_id=u.id),
 'group_status',g.status,'assignment_id',a.id,'assignment_month',a.current_month,'assignment_state',a.state) order by u.position)
 from muc_management.learning_units u left join muc_management.assignments a on a.unit_id=u.id and a.teacher_id=target_teacher and a.state in ('open','completed')
 left join muc_management.groups_for(target_teacher) g on g.version_id=u.version_id and g.group_code=u.group_code
 where u.version_id=v.id),'[]'::jsonb)) order by m.name)
 from public.muc_modules m left join muc_management.curriculum_versions v on v.module_id=m.id where m.active),'[]'::jsonb);
end $$;

notify pgrst,'reload schema';
