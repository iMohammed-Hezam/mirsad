-- Munjaz: append-only deletion audit and guarded pending-item soft deletion.
--
-- EXPAND PHASE ROLLOUT WARNING:
-- This migration adds the new audited deletion, atomic task creation, and
-- service-only Demo cleanup contracts while the current application continues
-- to use soft_delete_task, soft_delete_goal, and
-- admin_clear_staging_demo_activity. Those baseline legacy functions and their
-- existing authenticated grants are intentionally left unchanged here.
--
-- During this compatibility window, new deletion paths are audited but legacy
-- deletions are not guaranteed to write deletion audit rows. This migration is
-- therefore not the final deletion-security state. A separate Contract
-- migration must replace the three legacy RPCs with fail-closed bodies and
-- revoke their obsolete EXECUTE privileges only after all runtime callers have
-- migrated and the integrated application has been validated on Staging.

begin;

-- Demo cleanup is denied unless a privileged DBA explicitly activates this
-- private marker after the application and database rollout are coordinated.
-- The migration itself is safe in every environment, including Production.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated, service_role;

create table private.runtime_environment (
  singleton boolean primary key default true check (singleton),
  environment_name text not null default 'disabled',
  demo_cleanup_enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint runtime_environment_name_check
    check (environment_name in ('disabled', 'staging', 'production')),
  constraint runtime_environment_cleanup_scope_check
    check (not demo_cleanup_enabled or environment_name = 'staging')
);

insert into private.runtime_environment (
  singleton,
  environment_name,
  demo_cleanup_enabled
) values (
  true,
  'disabled',
  false
)
on conflict (singleton) do nothing;

revoke all on table private.runtime_environment
  from public, anon, authenticated, service_role;

create table public.deletion_audit_operations (
  id uuid primary key default gen_random_uuid(),
  requested_cleanup_mode text not null,
  requested_by uuid references public.profiles(id) on delete set null,
  requested_by_name_snapshot text not null,
  requested_by_role_snapshot text not null,
  support_session_id uuid not null
    references public.support_access_sessions(id) on delete restrict,
  environment_name_snapshot text not null,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  task_count integer not null default 0 check (task_count >= 0),
  goal_count integer not null default 0 check (goal_count >= 0),
  cleanup_status text not null default 'running',
  reason text,
  constraint deletion_audit_operations_mode_check
    check (requested_cleanup_mode in ('clear', 'reset')),
  constraint deletion_audit_operations_actor_name_check
    check (char_length(btrim(requested_by_name_snapshot)) between 2 and 120),
  constraint deletion_audit_operations_actor_role_check
    check (char_length(btrim(requested_by_role_snapshot)) between 2 and 80),
  constraint deletion_audit_operations_environment_check
    check (environment_name_snapshot = 'staging'),
  constraint deletion_audit_operations_status_check
    check (cleanup_status in ('running', 'completed')),
  constraint deletion_audit_operations_reason_check
    check (reason is null or char_length(btrim(reason)) between 5 and 500),
  constraint deletion_audit_operations_completion_check
    check (
      (cleanup_status = 'running' and completed_at is null)
      or (
        cleanup_status = 'completed'
        and completed_at is not null
        and completed_at >= started_at
      )
    )
);

comment on table public.deletion_audit_operations is
  'Append-only batch audit for privileged staging cleanup requests.';
comment on column public.deletion_audit_operations.requested_cleanup_mode is
  'Requested cleanup behavior only; reset seeding occurs outside this database transaction.';

create index deletion_audit_operations_started_at_idx
  on public.deletion_audit_operations (started_at desc);
create index deletion_audit_operations_actor_started_idx
  on public.deletion_audit_operations (requested_by, started_at desc);

alter table public.deletion_audit_operations enable row level security;

create policy deletion_audit_operations_read_platform
on public.deletion_audit_operations
for select
to authenticated
using (
  public.is_super_admin(auth.uid())
  or (
    public.is_active_user()
    and public.current_profile_role() = 'management'::public.app_role
  )
);

revoke all on table public.deletion_audit_operations
  from public, anon, authenticated, service_role;
grant select on table public.deletion_audit_operations to authenticated, service_role;

create table public.deletion_audit_logs (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid
    references public.deletion_audit_operations(id) on delete restrict,
  entity_type text not null,
  entity_id uuid not null,
  entity_title_snapshot text not null,
  department_id uuid references public.departments(id) on delete set null,
  department_name_snapshot text not null,
  state_at_deletion text not null,
  approval_state_at_deletion text not null,
  deleted_by uuid references public.profiles(id) on delete set null,
  deleted_by_name_snapshot text not null,
  deleted_by_role text not null,
  deleted_at timestamptz not null default now(),
  delete_reason_code text not null,
  delete_reason text,
  delete_mode text not null default 'soft',
  restored_at timestamptz,
  restored_by uuid references public.profiles(id) on delete set null,
  constraint deletion_audit_logs_entity_type_check
    check (entity_type in ('task', 'goal')),
  constraint deletion_audit_logs_entity_title_check
    check (char_length(btrim(entity_title_snapshot)) between 3 and 240),
  constraint deletion_audit_logs_department_name_check
    check (char_length(btrim(department_name_snapshot)) between 2 and 120),
  constraint deletion_audit_logs_state_check
    check (char_length(btrim(state_at_deletion)) between 1 and 80),
  constraint deletion_audit_logs_approval_state_check
    check (char_length(btrim(approval_state_at_deletion)) between 1 and 80),
  constraint deletion_audit_logs_actor_name_check
    check (char_length(btrim(deleted_by_name_snapshot)) between 2 and 120),
  constraint deletion_audit_logs_actor_role_check
    check (char_length(btrim(deleted_by_role)) between 2 and 80),
  constraint deletion_audit_logs_reason_code_check
    check (
      delete_reason_code in (
        'created_by_mistake',
        'duplicate',
        'invalid_data',
        'no_longer_needed',
        'staging_demo_cleanup',
        'other'
      )
    ),
  constraint deletion_audit_logs_reason_length_check
    check (
      delete_reason is null
      or char_length(btrim(delete_reason)) between 5 and 500
    ),
  constraint deletion_audit_logs_other_reason_check
    check (delete_reason_code <> 'other' or delete_reason is not null),
  constraint deletion_audit_logs_delete_mode_check
    check (delete_mode in ('soft', 'hard')),
  constraint deletion_audit_logs_mode_consistency_check
    check (
      (
        delete_mode = 'soft'
        and operation_id is null
        and delete_reason_code <> 'staging_demo_cleanup'
      )
      or (
        delete_mode = 'hard'
        and operation_id is not null
        and delete_reason_code = 'staging_demo_cleanup'
        and restored_at is null
        and restored_by is null
      )
    ),
  constraint deletion_audit_logs_restore_pair_check
    check (
      (restored_at is null and restored_by is null)
      or (restored_at is not null and restored_by is not null)
    )
);

comment on table public.deletion_audit_logs is
  'Immutable item audit of guarded soft deletions and service-only staging hard cleanup.';
comment on column public.deletion_audit_logs.entity_title_snapshot is
  'Historical title captured at deletion time; it does not depend on the live entity.';
comment on column public.deletion_audit_logs.department_name_snapshot is
  'Historical department name captured at deletion time.';
comment on column public.deletion_audit_logs.deleted_by_name_snapshot is
  'Historical actor display name captured at deletion time.';

create index deletion_audit_logs_deleted_at_idx
  on public.deletion_audit_logs (deleted_at desc);
create index deletion_audit_logs_entity_time_idx
  on public.deletion_audit_logs (entity_type, deleted_at desc);
create index deletion_audit_logs_department_time_idx
  on public.deletion_audit_logs (department_id, deleted_at desc);
create index deletion_audit_logs_actor_time_idx
  on public.deletion_audit_logs (deleted_by, deleted_at desc);
create index deletion_audit_logs_operation_idx
  on public.deletion_audit_logs (operation_id)
  where operation_id is not null;

alter table public.deletion_audit_logs enable row level security;

create policy deletion_audit_logs_read_platform
on public.deletion_audit_logs
for select
to authenticated
using (
  public.is_super_admin(auth.uid())
  or (
    public.is_active_user()
    and public.current_profile_role() = 'management'::public.app_role
  )
);

revoke all on table public.deletion_audit_logs from public, anon, authenticated, service_role;
grant select on table public.deletion_audit_logs to authenticated;
grant select on table public.deletion_audit_logs to service_role;

-- A normal PostgREST UPDATE must never be able to set or clear deleted_at.
-- SECURITY DEFINER deletion/restore functions run as the table owner and pass
-- this guard; authenticated, anon, and service clients do not become the owner.
create or replace function public.guard_audited_deleted_at_transition()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_table_owner name;
begin
  if new.deleted_at is not distinct from old.deleted_at then
    return new;
  end if;

  select pg_catalog.pg_get_userbyid(table_info.relowner)
    into v_table_owner
  from pg_catalog.pg_class as table_info
  where table_info.oid = tg_relid;

  if current_user::text is distinct from v_table_owner::text then
    raise exception using
      errcode = '42501',
      message = 'يجب تنفيذ حذف أو استرجاع العنصر من المسار الآمن والمدقق.';
  end if;

  return new;
end;
$$;

drop trigger if exists goals_guard_audited_deleted_at on public.goals;
create trigger goals_guard_audited_deleted_at
before update of deleted_at on public.goals
for each row execute function public.guard_audited_deleted_at_transition();

drop trigger if exists tasks_guard_audited_deleted_at on public.tasks;
create trigger tasks_guard_audited_deleted_at
before update of deleted_at on public.tasks
for each row execute function public.guard_audited_deleted_at_transition();

revoke all on function public.guard_audited_deleted_at_transition() from public, anon, authenticated;

-- Physical DELETE is a maintenance-only operation after this migration. The
-- table owner and explicitly privileged maintenance roles remain unaffected.
drop policy if exists goals_delete on public.goals;
drop policy if exists tasks_delete on public.tasks;
revoke delete on table public.goals from public, anon, authenticated;
revoke delete on table public.tasks from public, anon, authenticated;

create or replace function public.delete_pending_task(
  p_task_id uuid,
  p_delete_reason_code text,
  p_delete_reason text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_actor_role public.app_role;
  v_actor_name text;
  v_task public.tasks%rowtype;
  v_department_name text;
  v_reason_code text := lower(btrim(coalesce(p_delete_reason_code, '')));
  v_reason text := nullif(btrim(coalesce(p_delete_reason, '')), '');
  v_deleted_at timestamptz := now();
begin
  if v_reason_code not in (
    'created_by_mistake',
    'duplicate',
    'invalid_data',
    'no_longer_needed',
    'other'
  ) then
    raise exception using errcode = '22023', message = 'سبب الحذف المحدد غير صالح.';
  end if;

  if v_reason is not null and char_length(v_reason) not between 5 and 500 then
    raise exception using errcode = '22023', message = 'تفاصيل سبب الحذف يجب أن تكون بين 5 و500 حرف.';
  end if;
  if v_reason_code = 'other' and v_reason is null then
    raise exception using errcode = '22023', message = 'تفاصيل سبب الحذف مطلوبة عند اختيار سبب آخر.';
  end if;

  select profile.role, profile.full_name
    into v_actor_role, v_actor_name
  from public.profiles as profile
  where profile.id = v_actor_id
    and profile.is_active;

  if not found then
    raise exception using errcode = '42501', message = 'يلزم تسجيل الدخول بحساب فعال.';
  end if;

  select task.*
    into v_task
  from public.tasks as task
  where task.id = p_task_id
  for update of task;

  if not found then
    raise exception using errcode = 'P0002', message = 'المهمة غير موجودة.';
  end if;

  select department.name
    into strict v_department_name
  from public.departments as department
  where department.id = v_task.department_id;

  if v_task.deleted_at is not null then
    raise exception using errcode = '23514', message = 'المهمة محذوفة مسبقًا.';
  end if;
  if v_task.archived_at is not null then
    raise exception using errcode = '23514', message = 'لا يمكن حذف مهمة مؤرشفة من هذا المسار.';
  end if;

  if v_actor_role = 'super_admin'::public.app_role then
    if not public.has_active_support_access(v_actor_id) then
      raise exception using errcode = '42501', message = 'يتطلب حذف المهمة جلسة دعم فعالة.';
    end if;
  elsif v_actor_role = 'department_supervisor'::public.app_role then
    if not public.is_profile_department_member(v_actor_id, v_task.department_id) then
      raise exception using errcode = '42501', message = 'المهمة لا تتبع أحد الأقسام التي تشرف عليها.';
    end if;
  else
    raise exception using errcode = '42501', message = 'ليست لديك صلاحية حذف المهام غير المعتمدة.';
  end if;

  if v_task.approval_status not in (
    'pending'::public.task_approval_status,
    'changes_requested'::public.task_approval_status,
    'rejected'::public.task_approval_status
  ) then
    raise exception using errcode = '23514', message = 'يمكن حذف المهام غير المعتمدة فقط.';
  end if;
  if v_task.status <> 'not_started'::public.task_status or v_task.completed_at is not null then
    raise exception using errcode = '23514', message = 'لا يمكن حذف مهمة بدأ تنفيذها أو أُغلقت.';
  end if;
  if v_task.routing_status <> 'not_required'::public.task_routing_status
     or v_task.requesting_department_id is distinct from v_task.department_id
     or v_task.executing_department_id is distinct from v_task.department_id
     or v_task.requested_executing_department_id is not null then
    raise exception using errcode = '23514', message = 'لا يمكن حذف مهمة دخلت مسار التوجيه أو التنفيذ المشترك.';
  end if;

  if exists (
    select 1 from public.tasks as child
    where child.parent_task_id = v_task.id
      and child.deleted_at is null
  ) then
    raise exception using errcode = '23514', message = 'لا يمكن حذف مهمة لها مهام تفصيلية محفوظة.';
  end if;
  if exists (select 1 from public.task_time_entries as entry where entry.task_id = v_task.id)
     or exists (select 1 from public.task_time_pauses as pause where pause.task_id = v_task.id)
     or exists (
       select 1 from public.task_non_completion_reports as report
       where report.task_id = v_task.id
     )
     or exists (
       select 1
       from public.task_activity_events as activity
       where activity.task_id = v_task.id
         and activity.event_type::text in (
           'started', 'paused', 'resumed', 'completed', 'not_completed', 'reopened'
         )
     ) then
    raise exception using errcode = '23514', message = 'لا يمكن حذف مهمة لها سجل تنفيذ.';
  end if;

  update public.tasks
  set deleted_at = v_deleted_at,
      updated_at = v_deleted_at
  where id = v_task.id;

  insert into public.deletion_audit_logs (
    entity_type,
    entity_id,
    entity_title_snapshot,
    department_id,
    department_name_snapshot,
    state_at_deletion,
    approval_state_at_deletion,
    deleted_by,
    deleted_by_name_snapshot,
    deleted_by_role,
    deleted_at,
    delete_reason_code,
    delete_reason,
    delete_mode
  ) values (
    'task',
    v_task.id,
    v_task.title,
    v_task.department_id,
    v_department_name,
    v_task.status::text,
    v_task.approval_status::text,
    v_actor_id,
    v_actor_name,
    v_actor_role::text,
    v_deleted_at,
    v_reason_code,
    v_reason,
    'soft'
  );

  update public.notifications
  set read_at = coalesce(read_at, v_deleted_at)
  where task_id = v_task.id
    and read_at is null
    and notification_type in (
      'task_approval_submitted'::public.app_notification_type,
      'task_approval_resubmitted'::public.app_notification_type
    );

  return true;
end;
$$;

create or replace function public.delete_pending_goal(
  p_goal_id uuid,
  p_delete_reason_code text,
  p_delete_reason text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_actor_role public.app_role;
  v_actor_name text;
  v_goal public.goals%rowtype;
  v_department_name text;
  v_reason_code text := lower(btrim(coalesce(p_delete_reason_code, '')));
  v_reason text := nullif(btrim(coalesce(p_delete_reason, '')), '');
  v_deleted_at timestamptz := now();
begin
  if v_reason_code not in (
    'created_by_mistake',
    'duplicate',
    'invalid_data',
    'no_longer_needed',
    'other'
  ) then
    raise exception using errcode = '22023', message = 'سبب الحذف المحدد غير صالح.';
  end if;

  if v_reason is not null and char_length(v_reason) not between 5 and 500 then
    raise exception using errcode = '22023', message = 'تفاصيل سبب الحذف يجب أن تكون بين 5 و500 حرف.';
  end if;
  if v_reason_code = 'other' and v_reason is null then
    raise exception using errcode = '22023', message = 'تفاصيل سبب الحذف مطلوبة عند اختيار سبب آخر.';
  end if;

  select profile.role, profile.full_name
    into v_actor_role, v_actor_name
  from public.profiles as profile
  where profile.id = v_actor_id
    and profile.is_active;

  if not found then
    raise exception using errcode = '42501', message = 'يلزم تسجيل الدخول بحساب فعال.';
  end if;

  select goal.*
    into v_goal
  from public.goals as goal
  where goal.id = p_goal_id
  for update of goal;

  if not found then
    raise exception using errcode = 'P0002', message = 'الهدف غير موجود.';
  end if;

  select department.name
    into strict v_department_name
  from public.departments as department
  where department.id = v_goal.department_id;

  if v_goal.deleted_at is not null then
    raise exception using errcode = '23514', message = 'الهدف محذوف مسبقًا.';
  end if;
  if v_goal.archived_at is not null then
    raise exception using errcode = '23514', message = 'لا يمكن حذف هدف مؤرشف من هذا المسار.';
  end if;

  if v_actor_role = 'super_admin'::public.app_role then
    if not public.has_active_support_access(v_actor_id) then
      raise exception using errcode = '42501', message = 'يتطلب حذف الهدف جلسة دعم فعالة.';
    end if;
  elsif v_actor_role = 'department_supervisor'::public.app_role then
    if not public.is_profile_department_member(v_actor_id, v_goal.department_id) then
      raise exception using errcode = '42501', message = 'الهدف لا يتبع أحد الأقسام التي تشرف عليها.';
    end if;
  else
    raise exception using errcode = '42501', message = 'ليست لديك صلاحية حذف الأهداف غير المعتمدة.';
  end if;

  if v_goal.approval_status not in (
    'draft'::public.goal_approval_status,
    'pending'::public.goal_approval_status,
    'changes_requested'::public.goal_approval_status,
    'rejected'::public.goal_approval_status
  ) then
    raise exception using errcode = '23514', message = 'يمكن حذف الأهداف غير المعتمدة فقط.';
  end if;
  if v_goal.status <> 'in_progress'::public.goal_status then
    raise exception using errcode = '23514', message = 'لا يمكن حذف هدف دخل حالة تنفيذ أو إغلاق تاريخية.';
  end if;

  if exists (
    select 1 from public.tasks as task
    where task.goal_id = v_goal.id
      and task.deleted_at is null
  ) then
    raise exception using errcode = '23514', message = 'لا يمكن حذف هدف له مهام مرتبطة محفوظة.';
  end if;
  if exists (
    select 1 from public.goals as child
    where child.parent_goal_id = v_goal.id
      and child.deleted_at is null
  ) then
    raise exception using errcode = '23514', message = 'لا يمكن حذف هدف له أهداف فرعية محفوظة.';
  end if;

  update public.goals
  set deleted_at = v_deleted_at,
      updated_at = v_deleted_at
  where id = v_goal.id;

  insert into public.deletion_audit_logs (
    entity_type,
    entity_id,
    entity_title_snapshot,
    department_id,
    department_name_snapshot,
    state_at_deletion,
    approval_state_at_deletion,
    deleted_by,
    deleted_by_name_snapshot,
    deleted_by_role,
    deleted_at,
    delete_reason_code,
    delete_reason,
    delete_mode
  ) values (
    'goal',
    v_goal.id,
    v_goal.title,
    v_goal.department_id,
    v_department_name,
    v_goal.status::text,
    v_goal.approval_status::text,
    v_actor_id,
    v_actor_name,
    v_actor_role::text,
    v_deleted_at,
    v_reason_code,
    v_reason,
    'soft'
  );

  update public.notifications
  set read_at = coalesce(read_at, v_deleted_at)
  where goal_id = v_goal.id
    and read_at is null
    and notification_type in (
      'goal_approval_submitted'::public.app_notification_type,
      'goal_approval_resubmitted'::public.app_notification_type
    );

  return true;
end;
$$;

revoke all on function public.delete_pending_task(uuid, text, text) from public, anon;
revoke all on function public.delete_pending_goal(uuid, text, text) from public, anon;
grant execute on function public.delete_pending_task(uuid, text, text) to authenticated;
grant execute on function public.delete_pending_goal(uuid, text, text) to authenticated;

-- Normal local and detail task creation must commit the task, assignments, and
-- assignment activity as one unit. This invoker RPC intentionally relies on
-- the existing tasks/task_assignees RLS policies after applying explicit
-- application-role, department, support-session, and reference validation.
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
  v_parent public.tasks%rowtype;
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
    select parent.*
      into v_parent
    from public.tasks as parent
    where parent.id = p_parent_task_id
      and parent.parent_task_id is null
      and parent.deleted_at is null
    for share of parent;

    if not found then
      raise exception using
        errcode = '23503',
        message = 'المهمة الرئيسية غير موجودة أو غير متاحة.';
    end if;

    if p_department_id is distinct from v_parent.executing_department_id then
      raise exception using
        errcode = '23514',
        message = 'نطاق المهمة التفصيلية لا يطابق القسم المنفذ.';
    end if;

    if p_goal_id is not null then
      raise exception using
        errcode = '23514',
        message = 'المهمة التفصيلية لا ترتبط بهدف مباشرة.';
    end if;

    if v_actor_role = 'department_supervisor'::public.app_role
       and (
         v_parent.responsible_supervisor_id is distinct from v_actor_id
         or not public.is_profile_department_member(
           v_actor_id,
           v_parent.executing_department_id
         )
       ) then
      raise exception using
        errcode = '42501',
        message = 'توزيع المهمة متاح لمشرف التنفيذ المسؤول فقط.';
    end if;

    v_task_department_id := v_parent.executing_department_id;
    v_requesting_department_id := v_parent.requesting_department_id;
    v_executing_department_id := v_parent.executing_department_id;
    v_responsible_supervisor_id := v_parent.responsible_supervisor_id;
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
  'Atomically creates one authorized local/detail task and its normalized assignments.';

revoke all on function public.create_task_with_assignees(
  text, text, uuid, uuid, uuid, date, date, public.task_priority,
  public.task_status, public.task_execution_mode, uuid[], boolean, integer
) from public, anon, service_role;
grant execute on function public.create_task_with_assignees(
  text, text, uuid, uuid, uuid, date, date, public.task_priority,
  public.task_status, public.task_execution_mode, uuid[], boolean, integer
) to authenticated;

-- Service-only maintenance path for clearing staging demo activity. The caller
-- supplies only the real application actor ID and requested cleanup mode; role,
-- support access, and environment authorization are revalidated in the DB.
create or replace function public.service_clear_staging_demo_activity(
  p_actor_id uuid,
  p_requested_cleanup_mode text,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_role public.app_role;
  v_actor_name text;
  v_support_session_id uuid;
  v_environment_name text;
  v_cleanup_enabled boolean;
  v_cleanup_mode text := lower(btrim(coalesce(p_requested_cleanup_mode, '')));
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_operation_id uuid := gen_random_uuid();
  v_operation_at timestamptz;
  v_task_count integer;
  v_goal_count integer;
  v_task_audit_count integer;
  v_goal_audit_count integer;
  v_task_deleted_count integer := 0;
  v_goal_deleted_count integer := 0;
  v_deleted_in_pass integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using
      errcode = '42501',
      message = 'هذه العملية متاحة لمسار صيانة الخادم فقط.';
  end if;

  if v_cleanup_mode not in ('clear', 'reset') then
    raise exception using
      errcode = '22023',
      message = 'وضع تنظيف Demo غير صالح.';
  end if;

  if v_reason is not null and char_length(v_reason) not between 5 and 500 then
    raise exception using
      errcode = '22023',
      message = 'تفاصيل عملية التنظيف يجب أن تكون بين 5 و500 حرف.';
  end if;

  select profile.role, profile.full_name
    into v_actor_role, v_actor_name
  from public.profiles as profile
  where profile.id = p_actor_id
    and profile.is_active;

  if not found or v_actor_role <> 'super_admin'::public.app_role then
    raise exception using
      errcode = '42501',
      message = 'يتطلب تنظيف Demo مدير منصة فعالًا.';
  end if;

  select session.id
    into v_support_session_id
  from public.support_access_sessions as session
  where session.super_admin_id = p_actor_id
    and session.ended_at is null
    and session.started_at <= now()
    and session.expires_at > now()
  order by session.started_at desc, session.id
  limit 1;

  if not found then
    raise exception using
      errcode = '42501',
      message = 'يتطلب تنظيف Demo جلسة دعم فعالة.';
  end if;

  select environment.environment_name, environment.demo_cleanup_enabled
    into v_environment_name, v_cleanup_enabled
  from private.runtime_environment as environment
  where environment.singleton;

  if not found
     or v_environment_name is distinct from 'staging'
     or v_cleanup_enabled is distinct from true then
    raise exception using
      errcode = '42501',
      message = 'رفض التنفيذ: تنظيف Demo غير مفعل في بيئة Staging الخاصة.';
  end if;

  -- A concurrent cleanup fails before any audit or operational write occurs.
  if not pg_catalog.pg_try_advisory_xact_lock(72419970130601::bigint) then
    raise exception using
      errcode = '55P03',
      message = 'توجد عملية تنظيف Demo أخرى قيد التنفيذ.';
  end if;

  -- Block concurrent operational writes while counts, snapshots, and physical
  -- deletes are reconciled. Readers remain available during the transaction.
  lock table
    public.notifications,
    public.task_message_mentions,
    public.task_thread_reads,
    public.task_messages,
    public.task_routing_events,
    public.task_approval_events,
    public.task_non_completion_reports,
    public.task_time_pauses,
    public.task_time_entries,
    public.task_assignees,
    public.task_activity_events,
    public.tasks,
    public.goal_approval_events,
    public.goals
  in share row exclusive mode;

  v_operation_at := clock_timestamp();

  select count(*) into v_task_count from public.tasks;
  select count(*) into v_goal_count from public.goals;

  insert into public.deletion_audit_operations (
    id,
    requested_cleanup_mode,
    requested_by,
    requested_by_name_snapshot,
    requested_by_role_snapshot,
    support_session_id,
    environment_name_snapshot,
    started_at,
    cleanup_status,
    reason
  ) values (
    v_operation_id,
    v_cleanup_mode,
    p_actor_id,
    v_actor_name,
    v_actor_role::text,
    v_support_session_id,
    v_environment_name,
    v_operation_at,
    'running',
    v_reason
  );

  with inserted_task_audits as (
    insert into public.deletion_audit_logs (
      operation_id,
      entity_type,
      entity_id,
      entity_title_snapshot,
      department_id,
      department_name_snapshot,
      state_at_deletion,
      approval_state_at_deletion,
      deleted_by,
      deleted_by_name_snapshot,
      deleted_by_role,
      deleted_at,
      delete_reason_code,
      delete_reason,
      delete_mode
    )
    select
      v_operation_id,
      'task',
      task.id,
      task.title,
      task.department_id,
      department.name,
      task.status::text,
      task.approval_status::text,
      p_actor_id,
      v_actor_name,
      v_actor_role::text,
      v_operation_at,
      'staging_demo_cleanup',
      v_reason,
      'hard'
    from public.tasks as task
    join public.departments as department on department.id = task.department_id
    returning 1
  )
  select count(*) into v_task_audit_count from inserted_task_audits;

  with inserted_goal_audits as (
    insert into public.deletion_audit_logs (
      operation_id,
      entity_type,
      entity_id,
      entity_title_snapshot,
      department_id,
      department_name_snapshot,
      state_at_deletion,
      approval_state_at_deletion,
      deleted_by,
      deleted_by_name_snapshot,
      deleted_by_role,
      deleted_at,
      delete_reason_code,
      delete_reason,
      delete_mode
    )
    select
      v_operation_id,
      'goal',
      goal.id,
      goal.title,
      goal.department_id,
      department.name,
      goal.status::text,
      goal.approval_status::text,
      p_actor_id,
      v_actor_name,
      v_actor_role::text,
      v_operation_at,
      'staging_demo_cleanup',
      v_reason,
      'hard'
    from public.goals as goal
    join public.departments as department on department.id = goal.department_id
    returning 1
  )
  select count(*) into v_goal_audit_count from inserted_goal_audits;

  if v_task_audit_count <> v_task_count or v_goal_audit_count <> v_goal_count then
    raise exception using
      errcode = 'P0001',
      message = 'فشل توثيق جميع عناصر Demo قبل التنظيف.';
  end if;

  -- Remove dependent operational history before deleting hierarchical items.
  delete from public.notifications
  where task_id is not null or goal_id is not null;
  delete from public.task_message_mentions where true;
  delete from public.task_thread_reads where true;
  delete from public.task_messages where true;
  delete from public.task_routing_events where true;
  delete from public.task_approval_events where true;
  delete from public.task_non_completion_reports where true;
  delete from public.task_time_pauses where true;
  delete from public.task_time_entries where true;
  delete from public.task_assignees where true;
  delete from public.task_activity_events where true;

  loop
    delete from public.tasks as task
    where not exists (
      select 1
      from public.tasks as child
      where child.parent_task_id = task.id
    );
    get diagnostics v_deleted_in_pass = row_count;
    v_task_deleted_count := v_task_deleted_count + v_deleted_in_pass;
    exit when v_deleted_in_pass = 0;
  end loop;

  delete from public.goal_approval_events where true;

  loop
    delete from public.goals as goal
    where not exists (
      select 1
      from public.goals as child
      where child.parent_goal_id = goal.id
    );
    get diagnostics v_deleted_in_pass = row_count;
    v_goal_deleted_count := v_goal_deleted_count + v_deleted_in_pass;
    exit when v_deleted_in_pass = 0;
  end loop;

  if v_task_deleted_count <> v_task_count or v_goal_deleted_count <> v_goal_count then
    raise exception using
      errcode = 'P0001',
      message = 'فشل التحقق من أعداد عناصر Demo المحذوفة.';
  end if;

  update public.deletion_audit_operations
  set completed_at = clock_timestamp(),
      task_count = v_task_deleted_count,
      goal_count = v_goal_deleted_count,
      cleanup_status = 'completed'
  where id = v_operation_id;

  if not found then
    raise exception using
      errcode = 'P0001',
      message = 'تعذر إكمال سجل عملية تنظيف Demo.';
  end if;

  return jsonb_build_object(
    'operation_id', v_operation_id,
    'requested_cleanup_mode', v_cleanup_mode,
    'cleanup_completed', true,
    'tasks', v_task_deleted_count,
    'goals', v_goal_deleted_count,
    'users_deleted', 0,
    'departments_deleted', 0,
    'seed_required', v_cleanup_mode = 'reset'
  );
end;
$$;

revoke all on function public.service_clear_staging_demo_activity(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.service_clear_staging_demo_activity(uuid, text, text)
  to service_role;

-- EXPAND compatibility boundary:
-- The existing definitions and grants for soft_delete_task, soft_delete_goal,
-- and admin_clear_staging_demo_activity are inherited unchanged from the
-- historical migration chain. They remain callable only for current-application
-- compatibility and must not be used by new code.
--
-- CONTRACT PHASE (separate future migration, not implemented here):
-- 1. Replace soft_delete_task with a fail-closed body and revoke obsolete
--    authenticated EXECUTE.
-- 2. Replace soft_delete_goal with a fail-closed body and revoke obsolete
--    authenticated EXECUTE.
-- 3. Replace admin_clear_staging_demo_activity with a fail-closed body and
--    revoke legacy EXECUTE from every obsolete caller role.
-- 4. Assert that runtime legacy callers are zero before applying those changes.

commit;

notify pgrst, 'reload schema';
