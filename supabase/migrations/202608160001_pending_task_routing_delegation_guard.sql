-- تسمح المهمة المشتركة المعلقة بالمرور إلى الإدارة قبل اختيار المشرف المستلم.
-- يبقى التحقق من عضوية المشرف إلزاميًا بعد قرار التوجيه، كما تفرضه
-- validate_task_department_supervision و review_cross_department_task.

begin;

create or replace function public.prepare_task_delegation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  parent_task public.tasks%rowtype;
begin
  if new.parent_task_id is null then
    new.requesting_department_id := coalesce(new.requesting_department_id, new.department_id);
    new.executing_department_id := coalesce(new.executing_department_id, new.department_id);
    new.execution_mode := coalesce(new.execution_mode, 'employee'::public.task_execution_mode);

    if new.requesting_department_id <> new.department_id then
      raise exception using errcode = '23514', message = 'القسم الطالب يجب أن يطابق قسم المهمة الرئيسية.';
    end if;

    if new.execution_mode <> 'supervisor' and new.executing_department_id <> new.department_id then
      raise exception using errcode = '23514', message = 'الإسناد لقسم آخر يجب أن يكون إلى مشرف القسم.';
    end if;

    if new.execution_mode = 'supervisor'
       and coalesce(new.routing_status, 'not_required'::public.task_routing_status)
         not in ('pending_management', 'returned_internal') then
      if new.responsible_supervisor_id is null or not exists (
        select 1
        from public.profiles as profile
        where profile.id = new.responsible_supervisor_id
          and profile.is_active
          and profile.role = 'department_supervisor'
          and public.is_profile_department_member(profile.id, new.executing_department_id)
      ) then
        raise exception using errcode = '23514', message = 'المشرف المستلم لا ينتمي إلى القسم المنفذ.';
      end if;
    end if;
  else
    select * into parent_task
    from public.tasks
    where id = new.parent_task_id
      and parent_task_id is null
      and deleted_at is null;

    if not found then
      raise exception using errcode = '23503', message = 'المهمة الرئيسية غير موجودة.';
    end if;

    new.department_id := parent_task.executing_department_id;
    new.requesting_department_id := parent_task.requesting_department_id;
    new.executing_department_id := parent_task.executing_department_id;
    new.responsible_supervisor_id := parent_task.responsible_supervisor_id;
    new.goal_id := null;
    new.progress := case when new.status = 'completed' then 100 else 0 end;
    new.detail_task_count := 0;
    new.completed_detail_task_count := 0;
  end if;

  return new;
end
$$;

revoke all on function public.prepare_task_delegation() from public;

commit;
