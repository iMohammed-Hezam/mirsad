-- مِرصد: توافق مسح نشاط Demo مع حماية Supabase التي تشترط WHERE في DELETE.
-- نطاق الدالة لم يتغير: لا تحذف الحسابات أو الأقسام أو الإعدادات.

begin;

create or replace function public.admin_clear_staging_demo_activity(
  p_confirmation text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  task_count integer;
  goal_count integer;
  deleted_in_pass integer;
begin
  if not public.is_active_user() or public.current_profile_role() <> 'admin' then
    raise exception using
      errcode = '42501',
      message = 'هذه العملية متاحة لمدير النظام النشط فقط.';
  end if;

  if p_confirmation is distinct from 'CLEAR_STAGING_DEMO_ACTIVITY' then
    raise exception using
      errcode = '22023',
      message = 'عبارة تأكيد مسح Demo غير صحيحة.';
  end if;

  if not exists (
    select 1
    from public.system_settings as settings
    where settings.singleton
      and settings.version = 'staging-demo'
  ) then
    raise exception using
      errcode = '42501',
      message = 'رفض التنفيذ: قاعدة البيانات ليست Staging Demo.';
  end if;

  select count(*) into task_count from public.tasks;
  select count(*) into goal_count from public.goals;

  delete from public.task_non_completion_reports where true;
  delete from public.task_time_pauses where true;
  delete from public.task_time_entries where true;
  delete from public.task_assignees where true;
  delete from public.task_activity_events where true;

  -- احذف المهام من الأوراق إلى الجذور حتى تبقى علاقة parent_task_id سليمة.
  loop
    delete from public.tasks as task
    where not exists (
      select 1
      from public.tasks as child
      where child.parent_task_id = task.id
    );
    get diagnostics deleted_in_pass = row_count;
    delete from public.task_activity_events where true;
    exit when deleted_in_pass = 0;
  end loop;

  -- بعد حذف المهام، احذف تسلسل الأهداف من الأبناء إلى الآباء.
  loop
    delete from public.goals as goal
    where not exists (
      select 1
      from public.goals as child
      where child.parent_goal_id = goal.id
    );
    get diagnostics deleted_in_pass = row_count;
    exit when deleted_in_pass = 0;
  end loop;

  return jsonb_build_object(
    'tasks', task_count,
    'goals', goal_count,
    'users_deleted', 0,
    'departments_deleted', 0
  );
end;
$$;

revoke all on function public.admin_clear_staging_demo_activity(text) from public;
revoke all on function public.admin_clear_staging_demo_activity(text) from anon;
grant execute on function public.admin_clear_staging_demo_activity(text) to authenticated;

commit;
