-- Atomic in-app assignment notifications for newly created tasks.
-- This migration keeps the public create-task RPC invoker-based and delegates
-- only the notification insert to a narrow, server-derived definer helper.

-- PostgreSQL requires a newly added enum value to be committed before it is
-- referenced by functions or indexes in the following transaction.
do $$
begin
  if not exists (
    select 1
    from pg_enum as enum_value
    join pg_type as enum_type on enum_type.oid = enum_value.enumtypid
    join pg_namespace as namespace on namespace.oid = enum_type.typnamespace
    where namespace.nspname = 'public'
      and enum_type.typname = 'app_notification_type'
      and enum_value.enumlabel = 'task_assigned'
  ) then
    alter type public.app_notification_type add value 'task_assigned';
  end if;
end
$$;

-- Commit the enum expansion before the partial index and helper reference the
-- new value. Supabase migrations use the same explicit boundary for role enum
-- expansions that are consumed later in one migration file.
commit;

begin;

create unique index if not exists notifications_task_assignment_unique_idx
  on public.notifications (notification_type, task_id, recipient_id)
  where notification_type = 'task_assigned'::public.app_notification_type;

create or replace function public.create_task_assignment_notifications(
  p_task_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_actor_role public.app_role;
  v_task public.tasks%rowtype;
begin
  if v_actor_id is null then
    raise exception using
      errcode = '42501',
      message = 'يلزم تسجيل الدخول بحساب فعال.';
  end if;

  select profile.role
    into v_actor_role
  from public.profiles as profile
  where profile.id = v_actor_id
    and profile.is_active;

  if not found
     or v_actor_role not in (
       'department_supervisor'::public.app_role,
       'super_admin'::public.app_role
     )
     or (
       v_actor_role = 'super_admin'::public.app_role
       and not public.has_active_support_access(v_actor_id)
     ) then
    raise exception using
      errcode = '42501',
      message = 'ليس لديك صلاحية إنشاء إشعارات إسناد لهذه المهمة.';
  end if;

  select task.*
    into v_task
  from public.tasks as task
  where task.id = p_task_id
    and task.created_by = v_actor_id
    and task.deleted_at is null;

  if not found then
    raise exception using
      errcode = '42501',
      message = 'المهمة غير متاحة لإنشاء إشعارات الإسناد.';
  end if;

  insert into public.notifications (
    notification_type,
    recipient_id,
    actor_id,
    goal_id,
    task_id,
    title,
    message,
    created_at
  )
  select
    'task_assigned'::public.app_notification_type,
    recipient.id,
    v_actor_id,
    null,
    v_task.id,
    'تم إسناد مهمة جديدة إليك',
    format('أُسندت إليك مهمة «%s».', v_task.title),
    assignment.created_at
  from public.task_assignees as assignment
  join public.profiles as recipient
    on recipient.id = assignment.profile_id
   and recipient.is_active
  where assignment.task_id = v_task.id
    and recipient.id <> v_actor_id
  on conflict do nothing;
end;
$$;

comment on function public.create_task_assignment_notifications(uuid) is
  'Creates idempotent in-app assignment notifications from one caller-owned task and its authoritative assignees.';

revoke all on function public.create_task_assignment_notifications(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.create_task_assignment_notifications(uuid)
  to authenticated;

create or replace function public.create_task_with_assignees(
  p_title text,
  p_notes text,
  p_department_id uuid,
  p_parent_task_id uuid,
  p_goal_id uuid,
  p_planned_date date,
  p_due_date date,
  p_priority public.task_priority,
  p_status public.task_status,
  p_execution_mode public.task_execution_mode,
  p_assignee_ids uuid[],
  p_timer_enabled boolean,
  p_estimated_minutes integer
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_actor_role public.app_role;
  v_task public.tasks%rowtype;
  v_assignee_ids uuid[];
  v_assignee_id uuid;
  v_task_department_id uuid;
  v_requesting_department_id uuid;
  v_executing_department_id uuid;
  v_responsible_supervisor_id uuid;
  v_goal_id uuid;
begin
  if v_actor_id is null then
    raise exception using
      errcode = '42501',
      message = 'يلزم تسجيل الدخول بحساب فعال.';
  end if;

  select profile.role
    into v_actor_role
  from public.profiles as profile
  where profile.id = v_actor_id
    and profile.is_active;

  if not found then
    raise exception using
      errcode = '42501',
      message = 'يلزم تسجيل الدخول بحساب فعال.';
  end if;

  if v_actor_role = 'department_supervisor'::public.app_role then
    if not public.is_profile_department_member(v_actor_id, p_department_id) then
      raise exception using
        errcode = '42501',
        message = 'القسم المحدد ليس ضمن الأقسام التي تشرف عليها.';
    end if;
  elsif v_actor_role = 'super_admin'::public.app_role then
    if not public.has_active_support_access(v_actor_id) then
      raise exception using
        errcode = '42501',
        message = 'يتطلب إنشاء المهمة جلسة دعم فعالة.';
    end if;
  else
    raise exception using
      errcode = '42501',
      message = 'إنشاء المهام المعتمدة متاح لمشرف القسم فقط.';
  end if;

  if not exists (
    select 1
    from public.departments as department
    where department.id = p_department_id
      and department.is_active
  ) then
    raise exception using
      errcode = '22023',
      message = 'القسم المحدد غير موجود أو معطل.';
  end if;

  if char_length(btrim(coalesce(p_title, ''))) not between 3 and 240 then
    raise exception using
      errcode = '22023',
      message = 'اسم المهمة يجب أن يكون بين 3 و240 حرفًا.';
  end if;

  if char_length(coalesce(p_notes, '')) > 3000 then
    raise exception using
      errcode = '22023',
      message = 'ملاحظات المهمة يجب ألا تتجاوز 3000 حرف.';
  end if;

  if p_planned_date is null or p_due_date is null or p_due_date < p_planned_date then
    raise exception using
      errcode = '22023',
      message = 'تحقق من تاريخ المهمة وتاريخ الاستحقاق.';
  end if;

  if p_priority is null or p_status is null then
    raise exception using
      errcode = '22023',
      message = 'أولوية المهمة وحالتها مطلوبتان.';
  end if;

  if p_status not in (
    'not_started'::public.task_status,
    'in_progress'::public.task_status,
    'completed'::public.task_status,
    'on_hold'::public.task_status,
    'cancelled'::public.task_status
  ) then
    raise exception using
      errcode = '22023',
      message = 'حالة المهمة غير متاحة عند الإنشاء.';
  end if;

  if p_execution_mode is null
     or p_execution_mode not in (
       'self'::public.task_execution_mode,
       'employee'::public.task_execution_mode
     ) then
    raise exception using
      errcode = '22023',
      message = 'هذا المسار مخصص للتنفيذ المحلي أو المهام التفصيلية.';
  end if;

  if p_estimated_minutes is not null
     and p_estimated_minutes not between 1 and 10080 then
    raise exception using
      errcode = '22023',
      message = 'المدة المقدرة يجب أن تكون بين دقيقة و7 أيام.';
  end if;

  if array_position(p_assignee_ids, null::uuid) is not null then
    raise exception using
      errcode = '22023',
      message = 'قائمة المنفذين تحتوي قيمة غير صالحة.';
  end if;

  select coalesce(
    array_agg(candidate.profile_id order by candidate.first_ordinal),
    '{}'::uuid[]
  )
    into v_assignee_ids
  from (
    select item.profile_id, min(item.ordinality) as first_ordinal
    from unnest(coalesce(p_assignee_ids, '{}'::uuid[]))
      with ordinality as item(profile_id, ordinality)
    group by item.profile_id
  ) as candidate;

  if cardinality(v_assignee_ids) = 0 then
    raise exception using
      errcode = '22023',
      message = 'اختر منفذًا واحدًا على الأقل.';
  end if;

  if p_parent_task_id is null then
    v_task_department_id := p_department_id;
    v_requesting_department_id := p_department_id;
    v_executing_department_id := p_department_id;
    v_responsible_supervisor_id := case
      when v_actor_role = 'department_supervisor'::public.app_role then v_actor_id
      else null
    end;
    v_goal_id := p_goal_id;

    if p_goal_id is not null and not exists (
      select 1
      from public.goals as goal
      where goal.id = p_goal_id
        and goal.department_id = p_department_id
        and goal.approval_status = 'approved'::public.goal_approval_status
        and goal.deleted_at is null
        and goal.archived_at is null
        and goal.status <> 'cancelled'::public.goal_status
    ) then
      raise exception using
        errcode = '22023',
        message = 'الهدف المرتبط غير متاح أو غير معتمد لهذا القسم.';
    end if;
  else
    select
      locked_parent.requesting_department_id,
      locked_parent.executing_department_id,
      locked_parent.responsible_supervisor_id
      into
        v_requesting_department_id,
        v_executing_department_id,
        v_responsible_supervisor_id
    from public.lock_detail_task_parent(
      p_parent_task_id,
      p_department_id
    ) as locked_parent;

    if p_goal_id is not null then
      raise exception using
        errcode = '23514',
        message = 'المهمة التفصيلية لا ترتبط بهدف مباشرة.';
    end if;

    if v_actor_role = 'department_supervisor'::public.app_role
       and (
         v_responsible_supervisor_id is distinct from v_actor_id
         or not public.is_profile_department_member(
           v_actor_id,
           v_executing_department_id
         )
       ) then
      raise exception using
        errcode = '42501',
        message = 'توزيع المهمة متاح لمشرف التنفيذ المسؤول فقط.';
    end if;

    v_task_department_id := v_executing_department_id;
    v_goal_id := null;
  end if;

  if p_execution_mode = 'self'::public.task_execution_mode
     and (
       v_actor_role <> 'department_supervisor'::public.app_role
       or cardinality(v_assignee_ids) <> 1
       or v_assignee_ids[1] is distinct from v_actor_id
     ) then
    raise exception using
      errcode = '22023',
      message = 'التنفيذ الذاتي يجب أن يكون مسندًا لمشرف القسم نفسه فقط.';
  end if;

  insert into public.tasks (
    title,
    notes,
    department_id,
    parent_task_id,
    requesting_department_id,
    executing_department_id,
    responsible_supervisor_id,
    execution_mode,
    goal_id,
    planned_date,
    due_date,
    priority,
    status,
    completed_at,
    timer_enabled,
    estimated_minutes,
    created_by
  ) values (
    btrim(p_title),
    btrim(coalesce(p_notes, '')),
    v_task_department_id,
    p_parent_task_id,
    v_requesting_department_id,
    v_executing_department_id,
    v_responsible_supervisor_id,
    p_execution_mode,
    v_goal_id,
    p_planned_date,
    p_due_date,
    p_priority,
    p_status,
    case
      when p_status = 'completed'::public.task_status
        then now()
      else null
    end,
    coalesce(p_timer_enabled, false),
    p_estimated_minutes,
    v_actor_id
  )
  returning * into v_task;

  foreach v_assignee_id in array v_assignee_ids loop
    if not coalesce(
      public.is_valid_task_assignee(v_task.id, v_assignee_id),
      false
    ) then
      raise exception using
        errcode = '23514',
        message = 'أحد المنفذين غير فعال أو خارج نطاق الإسناد المسموح.';
    end if;
  end loop;

  insert into public.task_assignees (task_id, profile_id)
  select v_task.id, assignee.profile_id
  from unnest(v_assignee_ids) with ordinality
    as assignee(profile_id, ordinality)
  order by assignee.ordinality;

  perform public.create_task_assignment_notifications(v_task.id);

  return jsonb_build_object(
    'task', to_jsonb(v_task),
    'assignee_ids', to_jsonb(v_assignee_ids)
  );
end;
$$;

comment on function public.create_task_with_assignees(
  text,
  text,
  uuid,
  uuid,
  uuid,
  date,
  date,
  public.task_priority,
  public.task_status,
  public.task_execution_mode,
  uuid[],
  boolean,
  integer
) is
  'Atomically creates one authorized local/detail task, normalized assignments, activity, and idempotent assignment notifications.';

revoke all on function public.create_task_with_assignees(
  text, text, uuid, uuid, uuid, date, date, public.task_priority,
  public.task_status, public.task_execution_mode, uuid[], boolean, integer
) from public, anon, service_role;
grant execute on function public.create_task_with_assignees(
  text, text, uuid, uuid, uuid, date, date, public.task_priority,
  public.task_status, public.task_execution_mode, uuid[], boolean, integer
) to authenticated;

commit;

notify pgrst, 'reload schema';
