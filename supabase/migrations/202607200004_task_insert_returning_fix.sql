-- إصلاح إنشاء المهمة للمشرف: لا تعِد قراءة جدول tasks من داخل سياسة SELECT
-- أثناء INSERT ... RETURNING، لأن السجل الجديد لا يكون مرئيًا للدالة المستقرة
-- في اللحظة نفسها. يبقى الموظف محصورًا في المهام المسندة إليه.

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
      public.current_profile_role() = 'employee'
      and public.is_task_assignee(id, auth.uid())
    )
  )
  and (deleted_at is null or public.is_admin())
);

commit;
