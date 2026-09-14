-- Munjaz deletion-audit Contract phase.
--
-- ROLLOUT PRECONDITION:
-- Apply this migration only after the integrated application is deployed and
-- runtime references to soft_delete_task, soft_delete_goal, and
-- admin_clear_staging_demo_activity have been verified to be zero.
--
-- CURRENT OLD APP + CONTRACT DB = INCOMPATIBLE BY DESIGN.
-- After this migration, rolling the application back to a pre-integration
-- release is unsafe. Roll back only to the last known integrated application
-- deployment, unless a separately reviewed Recovery migration re-enables the
-- legacy contracts.
--
-- This migration intentionally performs Contract actions only. It does not
-- recreate or alter the hardened contracts introduced by the Expand phase.

begin;

-- Keep the legacy signatures present for deterministic diagnostics, but make
-- the bodies fail closed so an accidental future regrant cannot restore the
-- unaudited task-deletion path.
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
    message = 'تم إيقاف مسار حذف المهمة القديم.';
end;
$$;

revoke all on function public.soft_delete_task(uuid)
  from public, anon, authenticated, service_role;

-- The goal contract cannot forward to delete_pending_goal because the new
-- audited API requires an explicit reason and enforces stricter eligibility.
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
    message = 'تم إيقاف مسار حذف الهدف القديم.';
end;
$$;

revoke all on function public.soft_delete_goal(uuid)
  from public, anon, authenticated, service_role;

-- Demo cleanup is now available only through the audited, service-role-only
-- service_clear_staging_demo_activity contract. Do not forward this legacy
-- signature because it lacks the authoritative actor and operation context.
create or replace function public.admin_clear_staging_demo_activity(
  p_confirmation text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform p_confirmation;
  raise exception using
    errcode = '42501',
    message = 'تم إيقاف مسار تنظيف بيانات Demo القديم.';
end;
$$;

revoke all on function public.admin_clear_staging_demo_activity(text)
  from public, anon, authenticated, service_role;

commit;

notify pgrst, 'reload schema';
