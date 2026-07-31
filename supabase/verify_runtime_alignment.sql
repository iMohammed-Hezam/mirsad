-- فحص قراءة فقط بعد تطبيق جميع ترحيلات مِرصد.
-- يجب أن تكون قيمة passed = true لكل الصفوف.

with expected_columns(table_name, column_name) as (
  values
    ('departments', 'description'),
    ('departments', 'color'),
    ('profiles', 'job_title'),
    ('profiles', 'avatar_url'),
    ('goals', 'deleted_at'),
    ('tasks', 'deleted_at'),
    ('tasks', 'timer_enabled'),
    ('system_settings', 'version'),
    ('system_settings', 'supervisor_assignee_visibility')
), checks as (
  select
    'أعمدة مواءمة الواجهة'::text as check_name,
    count(*) = (select count(*) from expected_columns) as passed
  from information_schema.columns as c
  join expected_columns as e
    on e.table_name = c.table_name
   and e.column_name = c.column_name
  where c.table_schema = 'public'

  union all

  select
    'حالة وسجل عدم إنجاز المهمة',
    exists (
      select 1
      from pg_catalog.pg_enum as e
      join pg_catalog.pg_type as t on t.oid = e.enumtypid
      join pg_catalog.pg_namespace as n on n.oid = t.typnamespace
      where n.nspname = 'public'
        and t.typname = 'task_status'
        and e.enumlabel = 'not_completed'
    )
    and exists (
      select 1
      from pg_catalog.pg_class as c
      join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relname = 'task_non_completion_reports'
        and c.relrowsecurity
    )
    and exists (
      select 1
      from pg_catalog.pg_proc as p
      join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = 'employee_mark_task_not_completed'
    )

  union all

  select
    'سير عمل مؤقت المهمة والوقفات',
    exists (
      select 1
      from pg_catalog.pg_class as c
      join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relname = 'task_time_pauses'
        and c.relrowsecurity
    )
    and exists (
      select 1
      from pg_catalog.pg_proc as p
      join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = 'employee_start_task_timer'
    )
    and exists (
      select 1
      from pg_catalog.pg_proc as p
      join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = 'employee_pause_task_timer'
    )

  union all

  select
    'سجل أحداث المهمة والخط الزمني',
    exists (
      select 1
      from pg_catalog.pg_class as c
      join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relname = 'task_activity_events'
        and c.relrowsecurity
    )
    and exists (
      select 1
      from pg_catalog.pg_proc as p
      join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = 'record_task_first_view'
    )
    and exists (
      select 1
      from pg_catalog.pg_indexes as i
      where i.schemaname = 'public'
        and i.indexname = 'task_activity_events_first_view_once_idx'
    )
    and not has_table_privilege('authenticated', 'public.task_activity_events', 'INSERT')
    and not has_table_privilege('authenticated', 'public.task_activity_events', 'UPDATE')
    and not has_table_privilege('authenticated', 'public.task_activity_events', 'DELETE')

  union all

  select
    'حالة المهمة on_hold',
    exists (
      select 1
      from pg_catalog.pg_enum as e
      join pg_catalog.pg_type as t on t.oid = e.enumtypid
      join pg_catalog.pg_namespace as n on n.oid = t.typnamespace
      where n.nspname = 'public'
        and t.typname = 'task_status'
        and e.enumlabel = 'on_hold'
    ) and not exists (
      select 1
      from pg_catalog.pg_enum as e
      join pg_catalog.pg_type as t on t.oid = e.enumtypid
      join pg_catalog.pg_namespace as n on n.oid = t.typnamespace
      where n.nspname = 'public'
        and t.typname = 'task_status'
        and e.enumlabel = 'paused'
    )

  union all

  select
    'دور الموظف وإعداد نطاق الإسناد',
    exists (
      select 1
      from pg_catalog.pg_enum as e
      join pg_catalog.pg_type as t on t.oid = e.enumtypid
      join pg_catalog.pg_namespace as n on n.oid = t.typnamespace
      where n.nspname = 'public'
        and t.typname = 'app_role'
        and e.enumlabel = 'employee'
    )
    and exists (
      select 1
      from public.system_settings
      where singleton
        and supervisor_assignee_visibility in ('department_only', 'all_active_users')
    )

  union all

  select
    'نطاق إسناد المهام مطبق في قاعدة البيانات',
    exists (
      select 1
      from pg_catalog.pg_proc as p
      join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = 'current_supervisor_assignee_visibility'
    )
    and position(
      'is_profile_department_member' in pg_get_functiondef(
        'public.is_valid_task_assignee(uuid, uuid)'::regprocedure
      )
    ) > 0
    and position(
      'all_active_users' in pg_get_functiondef(
        'public.is_valid_task_assignee(uuid, uuid)'::regprocedure
      )
    ) > 0

  union all

  select
    'عضويات الأقسام تشمل الأقسام الأساسية',
    not exists (
      select 1
      from public.profiles as p
      where p.department_id is not null
        and not exists (
          select 1
          from public.profile_departments as pd
          where pd.profile_id = p.id
            and pd.department_id = p.department_id
        )
    )

  union all

  select
    'RLS مفعّل على جداول التشغيل الأساسية',
    count(*) = 11 and bool_and(c.relrowsecurity)
  from pg_catalog.pg_class as c
  join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname in (
      'departments',
      'profiles',
      'goals',
      'tasks',
      'task_assignees',
      'task_time_entries',
      'task_time_pauses',
      'task_non_completion_reports',
      'task_activity_events',
      'profile_departments',
      'system_settings'
    )

  union all

  select
    'سياسات الأهداف والمهام التشغيلية',
    count(*) = 8
  from pg_catalog.pg_policies
  where schemaname = 'public'
    and policyname in (
      'goals_read',
      'goals_insert',
      'goals_update',
      'goals_delete',
      'tasks_read',
      'tasks_insert',
      'tasks_update',
      'tasks_delete'
    )

  union all

  select
    'لا صلاحيات لجداول التطبيق لدور anon',
    not has_table_privilege('anon', 'public.departments', 'SELECT')
    and not has_table_privilege('anon', 'public.profiles', 'SELECT')
    and not has_table_privilege('anon', 'public.goals', 'SELECT')
    and not has_table_privilege('anon', 'public.tasks', 'SELECT')
    and not has_table_privilege('anon', 'public.task_assignees', 'SELECT')
    and not has_table_privilege('anon', 'public.profile_departments', 'SELECT')
    and not has_table_privilege('anon', 'public.system_settings', 'SELECT')
    and not has_table_privilege('anon', 'public.task_time_entries', 'SELECT')
    and not has_table_privilege('anon', 'public.task_time_pauses', 'SELECT')
    and not has_table_privilege('anon', 'public.task_non_completion_reports', 'SELECT')
    and not has_table_privilege('anon', 'public.task_activity_events', 'SELECT')

  union all

  select
    'أسابيع الشهر تبدأ من يوم 1',
    exists (
      select 1
      from pg_catalog.pg_constraint as c
      join pg_catalog.pg_class as t on t.oid = c.conrelid
      join pg_catalog.pg_namespace as n on n.oid = t.relnamespace
      where n.nspname = 'public'
        and t.relname = 'goals'
        and c.conname = 'goals_weekly_calendar_consistency'
        and c.convalidated
    )
    and not exists (
      select 1
      from public.goals as g
      where g.goal_type = 'weekly'
        and (
          g.month is null
          or g.week_number is null
          or g.start_date <> make_date(g.year, g.month, 1) + ((g.week_number - 1) * 7)
          or g.end_date <> least(
            g.start_date + 6,
            (make_date(g.year, g.month, 1) + interval '1 month - 1 day')::date
          )
        )
    )

  union all

  select
    'يوجد مدير نظام فعال',
    exists (
      select 1
      from public.profiles
      where role = 'admin'
        and is_active
    )
)
select check_name, passed
from checks
order by check_name;
