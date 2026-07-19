-- Permission-checked soft delete for Admin and Department Supervisor.
-- A SECURITY DEFINER RPC is required because the SELECT policy intentionally
-- hides the row from supervisors immediately after deleted_at is populated.

begin;

create or replace function public.soft_delete_goal(p_goal_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.app_role;
  v_actor_department_id uuid;
  v_goal_department_id uuid;
  v_goal_status public.goal_status;
  v_goal_archived_at timestamptz;
begin
  select p.role, p.department_id
    into v_role, v_actor_department_id
  from public.profiles as p
  where p.id = auth.uid()
    and p.is_active;

  if not found then
    raise exception using errcode = '42501', message = 'يلزم تسجيل الدخول بحساب فعال.';
  end if;

  select g.department_id, g.status, g.archived_at
    into v_goal_department_id, v_goal_status, v_goal_archived_at
  from public.goals as g
  where g.id = p_goal_id
    and g.deleted_at is null
  for update;

  if not found then
    return false;
  end if;

  if v_role <> 'admin' and not (
    v_role = 'department_supervisor'
    and v_actor_department_id = v_goal_department_id
    and v_goal_status <> 'archived'
    and v_goal_archived_at is null
  ) then
    raise exception using errcode = '42501', message = 'ليس لديك صلاحية حذف هذا الهدف.';
  end if;

  update public.goals
  set deleted_at = now()
  where id = p_goal_id;

  return true;
end;
$$;

create or replace function public.soft_delete_task(p_task_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.app_role;
  v_actor_department_id uuid;
  v_task_department_id uuid;
  v_task_archived_at timestamptz;
begin
  select p.role, p.department_id
    into v_role, v_actor_department_id
  from public.profiles as p
  where p.id = auth.uid()
    and p.is_active;

  if not found then
    raise exception using errcode = '42501', message = 'يلزم تسجيل الدخول بحساب فعال.';
  end if;

  select t.department_id, t.archived_at
    into v_task_department_id, v_task_archived_at
  from public.tasks as t
  where t.id = p_task_id
    and t.deleted_at is null
  for update;

  if not found then
    return false;
  end if;

  if v_role <> 'admin' and not (
    v_role = 'department_supervisor'
    and v_actor_department_id = v_task_department_id
    and v_task_archived_at is null
  ) then
    raise exception using errcode = '42501', message = 'ليس لديك صلاحية حذف هذه المهمة.';
  end if;

  update public.tasks
  set deleted_at = now()
  where id = p_task_id;

  return true;
end;
$$;

revoke all on function public.soft_delete_goal(uuid) from public;
revoke all on function public.soft_delete_task(uuid) from public;
grant execute on function public.soft_delete_goal(uuid) to authenticated;
grant execute on function public.soft_delete_task(uuid) to authenticated;

commit;

notify pgrst, 'reload schema';
