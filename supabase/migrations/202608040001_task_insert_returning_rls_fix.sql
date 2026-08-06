-- مِرصد: إصلاح إنشاء المهمة مع INSERT ... RETURNING.
--
-- دالة can_read_task(id) تعيد قراءة صف tasks من داخل سياسة SELECT. أثناء
-- إرجاع الصف الجديد مباشرة بعد INSERT لا تكون تلك القراءة الداخلية مرئية،
-- فترفض RLS العملية كلها. السياسة هنا تستخدم أعمدة الصف مباشرة،
-- مع الحفاظ على قراءة القسم الطالب ومنفذي المهمة المسندة.

begin;

drop policy if exists tasks_read on public.tasks;
create policy tasks_read
on public.tasks
for select
to authenticated
using (
  (
    public.can_read_department(department_id)
    or (
      public.current_profile_role() = 'department_supervisor'
      and requesting_department_id = public.current_profile_department_id()
    )
    or (
      public.current_profile_role() in ('employee', 'department_supervisor')
      and public.is_task_assignee(id, auth.uid())
    )
  )
  and (deleted_at is null or public.is_admin())
);

commit;
