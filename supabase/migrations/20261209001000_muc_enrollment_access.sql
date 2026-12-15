drop policy "Staff read assigned enrollments" on public.muc_enrollments;
create policy "Staff read assigned enrollments" on public.muc_enrollments for select to authenticated
using (public.muc_is_trainer() or exists(select from public.muc_attendance a
  where a.enrollment_id = muc_enrollments.id and public.muc_can_access_session(a.session_id)));
