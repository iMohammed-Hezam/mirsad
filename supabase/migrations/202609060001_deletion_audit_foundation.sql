-- Munjaz: append-only deletion audit and guarded pending-item soft deletion.
--
-- Rollout warning:
-- The current application still calls soft_delete_task/soft_delete_goal. This
-- migration intentionally retires those unaudited RPCs, so it must be applied
-- only as part of the coordinated staging rollout with the new application
-- clients.

begin;

create table public.deletion_audit_logs (
  id uuid primary key default gen_random_uuid(),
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
    check (delete_mode = 'soft'),
  constraint deletion_audit_logs_restore_pair_check
    check (
      (restored_at is null and restored_by is null)
      or (restored_at is not null and restored_by is not null)
    )
);

comment on table public.deletion_audit_logs is
  'Immutable administrative audit of guarded task and goal soft deletions.';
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

revoke all on table public.deletion_audit_logs from public, anon, authenticated;
grant select on table public.deletion_audit_logs to authenticated;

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

-- The unaudited legacy RPCs cannot remain callable during the coordinated
-- rollout. Their guarded bodies also fail closed if privileges are re-granted.
create or replace function public.soft_delete_task(p_task_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform p_task_id;
  raise exception using
    errcode = '42501',
    message = 'تم إيقاف مسار حذف المهمة القديم. استخدم مسار الحذف المدقق.';
end;
$$;

create or replace function public.soft_delete_goal(p_goal_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform p_goal_id;
  raise exception using
    errcode = '42501',
    message = 'تم إيقاف مسار حذف الهدف القديم. استخدم مسار الحذف المدقق.';
end;
$$;

revoke all on function public.soft_delete_task(uuid) from public, anon, authenticated;
revoke all on function public.soft_delete_goal(uuid) from public, anon, authenticated;

commit;

notify pgrst, 'reload schema';
