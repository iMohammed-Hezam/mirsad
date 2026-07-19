-- مِرصد: المخطط الأولي لقاعدة Supabase/PostgreSQL.
-- يفترض تشغيل الملف داخل مشروع Supabase لوجود auth.users و auth.uid().

begin;

create extension if not exists pgcrypto with schema extensions;

create type public.app_role as enum (
  'admin',
  'management',
  'department_supervisor'
);

create type public.goal_type as enum (
  'annual',
  'quarterly',
  'monthly',
  'weekly'
);

create type public.goal_status as enum (
  'in_progress',
  'achieved',
  'not_achieved',
  'archived',
  'cancelled'
);

create type public.task_priority as enum (
  'low',
  'medium',
  'high'
);

create type public.task_status as enum (
  'not_started',
  'in_progress',
  'completed',
  'overdue',
  'paused',
  'cancelled'
);

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  slug text not null check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  is_active boolean not null default true,
  display_order integer not null default 0 check (display_order >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index departments_slug_lower_uidx
  on public.departments (lower(slug));
create index departments_active_order_idx
  on public.departments (is_active, display_order);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete restrict,
  full_name text not null check (char_length(btrim(full_name)) between 2 and 120),
  email text not null check (position('@' in email) > 1),
  username text not null check (char_length(btrim(username)) between 3 and 60),
  role public.app_role not null,
  department_id uuid references public.departments(id) on delete restrict,
  is_active boolean not null default true,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint supervisor_requires_department check (
    role <> 'department_supervisor' or department_id is not null
  )
);

create unique index profiles_email_lower_uidx
  on public.profiles (lower(email));
create unique index profiles_username_lower_uidx
  on public.profiles (lower(username));
create index profiles_department_idx on public.profiles (department_id);
create index profiles_role_active_idx on public.profiles (role, is_active);

create table public.goals (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 3 and 240),
  description text not null default '' check (char_length(description) <= 2000),
  goal_type public.goal_type not null,
  year smallint not null check (year between 2000 and 2200),
  quarter smallint check (quarter between 1 and 4),
  month smallint check (month between 1 and 12),
  week_number smallint check (week_number between 1 and 53),
  department_id uuid not null references public.departments(id) on delete restrict,
  owner_id uuid not null references public.profiles(id) on delete restrict,
  parent_goal_id uuid references public.goals(id) on delete restrict,
  start_date date not null,
  end_date date not null,
  status public.goal_status not null default 'in_progress',
  archived_at timestamptz,
  created_by uuid not null default auth.uid() references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint goals_valid_dates check (end_date >= start_date),
  constraint goals_not_own_parent check (parent_goal_id is null or parent_goal_id <> id),
  constraint archived_goal_has_timestamp check (status <> 'archived' or archived_at is not null),
  constraint goals_valid_period_dimensions check (
    (
      goal_type = 'annual'
      and quarter is null
      and month is null
      and week_number is null
    )
    or (
      goal_type = 'quarterly'
      and quarter is not null
      and month is null
      and week_number is null
    )
    or (
      goal_type = 'monthly'
      and month is not null
      and week_number is null
    )
    or (
      goal_type = 'weekly'
      and week_number is not null
    )
  ),
  constraint goals_quarter_matches_month check (
    quarter is null
    or month is null
    or quarter = ceil(month::numeric / 3)::smallint
  )
);

create index goals_department_idx on public.goals (department_id);
create index goals_owner_idx on public.goals (owner_id);
create index goals_parent_idx on public.goals (parent_goal_id);
create index goals_type_idx on public.goals (goal_type);
create index goals_year_idx on public.goals (year);
create index goals_month_idx on public.goals (month);
create index goals_week_number_idx on public.goals (week_number);
create index goals_status_idx on public.goals (status);
create index goals_period_department_idx
  on public.goals (department_id, goal_type, year, quarter, month, week_number);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 3 and 240),
  notes text not null default '' check (char_length(notes) <= 3000),
  department_id uuid not null references public.departments(id) on delete restrict,
  goal_id uuid references public.goals(id) on delete set null,
  planned_date date not null,
  due_date date not null,
  priority public.task_priority not null default 'medium',
  status public.task_status not null default 'not_started',
  completed_at timestamptz,
  completion_delay_days integer not null default 0 check (completion_delay_days >= 0),
  archived_at timestamptz,
  created_by uuid not null default auth.uid() references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tasks_valid_dates check (due_date >= planned_date),
  constraint completed_task_has_timestamp check (
    status <> 'completed' or completed_at is not null
  )
);

create index tasks_department_idx on public.tasks (department_id);
create index tasks_goal_idx on public.tasks (goal_id);
create index tasks_due_date_idx on public.tasks (due_date);
create index tasks_status_idx on public.tasks (status);
create index tasks_priority_idx on public.tasks (priority);
create index tasks_planned_department_idx
  on public.tasks (planned_date, department_id);
create index tasks_reporting_idx
  on public.tasks (department_id, status, priority, due_date);

create table public.task_assignees (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (task_id, profile_id)
);

create index task_assignees_task_idx on public.task_assignees (task_id);
create index task_assignees_profile_idx on public.task_assignees (profile_id);

create table public.system_settings (
  id uuid primary key default gen_random_uuid(),
  singleton boolean not null default true unique check (singleton),
  system_name text not null default 'مِرصد'
    check (char_length(btrim(system_name)) between 2 and 100),
  company_name text not null default 'الشركة'
    check (char_length(btrim(company_name)) between 2 and 160),
  timezone text not null default 'Asia/Riyadh'
    check (char_length(btrim(timezone)) between 3 and 80),
  locale text not null default 'ar' check (locale ~ '^[a-z]{2}(?:-[A-Z]{2})?$'),
  week_starts_on smallint not null default 6 check (week_starts_on between 0 and 6),
  goal_limit_per_period smallint not null default 15
    check (goal_limit_per_period between 1 and 500),
  date_format text not null default 'dd/MM/yyyy'
    check (char_length(date_format) between 2 and 30),
  auto_archive_enabled boolean not null default false,
  archive_after_days integer not null default 90 check (archive_after_days >= 0),
  slack_enabled boolean not null default false,
  slack_notification_events jsonb not null default
    '{"task_assigned":true,"due_morning":true,"task_completed":true,"task_overdue":true}'::jsonb
    check (jsonb_typeof(slack_notification_events) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on column public.system_settings.slack_enabled is
  'Webhook secrets must be kept in a server-side secret store, never in this table or a NEXT_PUBLIC variable.';

-- ---------------------------------------------------------------------------
-- Integrity and derived-value functions
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger departments_set_updated_at
before update on public.departments
for each row execute function public.set_updated_at();

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

create trigger goals_set_updated_at
before update on public.goals
for each row execute function public.set_updated_at();

create trigger tasks_set_updated_at
before update on public.tasks
for each row execute function public.set_updated_at();

create trigger system_settings_set_updated_at
before update on public.system_settings
for each row execute function public.set_updated_at();

create or replace function public.preserve_goal_audit_fields()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.created_at := old.created_at;
  new.created_by := old.created_by;
  return new;
end;
$$;

create trigger goals_preserve_audit_fields
before update on public.goals
for each row execute function public.preserve_goal_audit_fields();

create or replace function public.apply_goal_archive_lifecycle()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.status = 'archived' then
    new.archived_at := coalesce(new.archived_at, now());
  elsif tg_op = 'UPDATE' and old.status = 'archived' then
    new.archived_at := null;
  end if;

  return new;
end;
$$;

create trigger goals_apply_archive_lifecycle
before insert or update of status on public.goals
for each row execute function public.apply_goal_archive_lifecycle();

create or replace function public.preserve_task_audit_fields()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.created_at := old.created_at;
  new.created_by := old.created_by;
  return new;
end;
$$;

create trigger tasks_preserve_audit_fields
before update on public.tasks
for each row execute function public.preserve_task_audit_fields();

create or replace function public.validate_system_timezone()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_timezone_names
    where name = new.timezone
  ) then
    raise exception using
      errcode = '23514',
      message = 'المنطقة الزمنية غير صحيحة.';
  end if;
  return new;
end;
$$;

create trigger system_settings_validate_timezone
before insert or update of timezone on public.system_settings
for each row execute function public.validate_system_timezone();

create or replace function public.app_current_date()
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_timezone text;
begin
  select s.timezone
    into v_timezone
  from public.system_settings as s
  where s.singleton
  limit 1;

  return pg_catalog.timezone(coalesce(v_timezone, 'Asia/Riyadh'), now())::date;
end;
$$;

create or replace function public.validate_goal_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_department uuid;
  v_owner_active boolean;
  v_parent_department uuid;
  v_parent_type public.goal_type;
  v_parent_year smallint;
  v_parent_rank smallint;
  v_child_rank smallint;
begin
  select p.department_id, p.is_active
    into v_owner_department, v_owner_active
  from public.profiles as p
  where p.id = new.owner_id;

  if not found or not v_owner_active or v_owner_department is distinct from new.department_id then
    raise exception using
      errcode = '23514',
      message = 'يجب أن يكون مسؤول الهدف مستخدمًا فعالًا من القسم نفسه.';
  end if;

  if new.parent_goal_id is not null then
    select g.department_id, g.goal_type, g.year
      into v_parent_department, v_parent_type, v_parent_year
    from public.goals as g
    where g.id = new.parent_goal_id;

    if not found or v_parent_department is distinct from new.department_id then
      raise exception using
        errcode = '23514',
        message = 'الهدف الأعلى يجب أن يكون من القسم نفسه.';
    end if;

    if v_parent_year <> new.year then
      raise exception using
        errcode = '23514',
        message = 'الهدف الأعلى والهدف الفرعي يجب أن يكونا في السنة نفسها.';
    end if;

    v_parent_rank := case v_parent_type
      when 'annual' then 4
      when 'quarterly' then 3
      when 'monthly' then 2
      when 'weekly' then 1
    end;
    v_child_rank := case new.goal_type
      when 'annual' then 4
      when 'quarterly' then 3
      when 'monthly' then 2
      when 'weekly' then 1
    end;

    if v_parent_rank <= v_child_rank then
      raise exception using
        errcode = '23514',
        message = 'يجب أن يكون مستوى الهدف الأعلى أعلى من مستوى الهدف الفرعي.';
    end if;
  end if;

  return new;
end;
$$;

create trigger goals_validate_scope
before insert or update of department_id, owner_id, parent_goal_id, goal_type, year
on public.goals
for each row execute function public.validate_goal_scope();

create or replace function public.enforce_goal_period_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := 15;
  v_count integer;
begin
  if new.status in ('archived', 'cancelled') then
    return new;
  end if;

  select s.goal_limit_per_period
    into v_limit
  from public.system_settings as s
  where s.singleton
  limit 1;

  v_limit := coalesce(v_limit, 15);

  select count(*)::integer
    into v_count
  from public.goals as g
  where g.id <> new.id
    and g.department_id = new.department_id
    and g.goal_type = new.goal_type
    and g.year = new.year
    and g.quarter is not distinct from new.quarter
    and g.month is not distinct from new.month
    and g.week_number is not distinct from new.week_number
    and g.status not in ('archived', 'cancelled');

  if v_count >= v_limit then
    raise exception using
      errcode = '23514',
      message = format(
        'تم بلوغ الحد الأعلى للأهداف في هذه الفترة (%s).',
        v_limit
      );
  end if;

  return new;
end;
$$;

create trigger goals_enforce_period_limit
before insert or update of department_id, goal_type, year, quarter, month, week_number, status
on public.goals
for each row execute function public.enforce_goal_period_limit();

create or replace function public.validate_task_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_goal_department uuid;
begin
  if new.goal_id is null then
    return new;
  end if;

  select g.department_id
    into v_goal_department
  from public.goals as g
  where g.id = new.goal_id;

  if not found or v_goal_department is distinct from new.department_id then
    raise exception using
      errcode = '23514',
      message = 'المهمة والهدف المرتبط بها يجب أن يكونا من القسم نفسه.';
  end if;

  return new;
end;
$$;

create trigger tasks_validate_scope
before insert or update of department_id, goal_id
on public.tasks
for each row execute function public.validate_task_scope();

create or replace function public.apply_task_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_timezone text;
  v_today date;
begin
  select s.timezone
    into v_timezone
  from public.system_settings as s
  where s.singleton
  limit 1;

  v_timezone := coalesce(v_timezone, 'Asia/Riyadh');
  v_today := pg_catalog.timezone(v_timezone, now())::date;

  if new.status = 'completed' then
    new.completed_at := coalesce(new.completed_at, now());
    new.completion_delay_days := greatest(
      0,
      pg_catalog.timezone(v_timezone, new.completed_at)::date - new.due_date
    );
  else
    new.completed_at := null;
    new.completion_delay_days := 0;

    if new.status <> 'cancelled' and new.due_date < v_today then
      new.status := 'overdue';
    end if;
  end if;

  return new;
end;
$$;

create trigger tasks_apply_lifecycle
before insert or update of status, completed_at, due_date
on public.tasks
for each row execute function public.apply_task_lifecycle();

create or replace function public.validate_task_assignee_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task_department uuid;
  v_profile_department uuid;
  v_profile_active boolean;
begin
  select t.department_id
    into v_task_department
  from public.tasks as t
  where t.id = new.task_id;

  select p.department_id, p.is_active
    into v_profile_department, v_profile_active
  from public.profiles as p
  where p.id = new.profile_id;

  if v_task_department is null
     or v_profile_department is distinct from v_task_department
     or not coalesce(v_profile_active, false) then
    raise exception using
      errcode = '23514',
      message = 'لا يمكن إسناد المهمة إلا إلى مستخدم فعال من القسم نفسه.';
  end if;

  return new;
end;
$$;

create trigger task_assignees_validate_scope
before insert or update of task_id, profile_id
on public.task_assignees
for each row execute function public.validate_task_assignee_scope();

create or replace function public.sync_one_goal_status(p_goal_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total bigint;
  v_completed bigint;
  v_end_date date;
  v_current_status public.goal_status;
  v_next_status public.goal_status;
begin
  if p_goal_id is null then
    return;
  end if;

  select g.end_date, g.status
    into v_end_date, v_current_status
  from public.goals as g
  where g.id = p_goal_id;

  if not found or v_current_status in ('archived', 'cancelled') then
    return;
  end if;

  select
    count(*) filter (where t.status <> 'cancelled'),
    count(*) filter (where t.status = 'completed')
  into v_total, v_completed
  from public.tasks as t
  where t.goal_id = p_goal_id;

  v_next_status := case
    when v_total > 0 and v_completed = v_total then 'achieved'::public.goal_status
    when v_end_date < public.app_current_date() then 'not_achieved'::public.goal_status
    else 'in_progress'::public.goal_status
  end;

  if v_next_status is distinct from v_current_status then
    update public.goals
      set status = v_next_status
    where id = p_goal_id;
  end if;
end;
$$;

create or replace function public.sync_goal_status_from_task()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform public.sync_one_goal_status(old.goal_id);
    return old;
  end if;

  if tg_op = 'UPDATE' and old.goal_id is distinct from new.goal_id then
    perform public.sync_one_goal_status(old.goal_id);
  end if;

  perform public.sync_one_goal_status(new.goal_id);
  return new;
end;
$$;

create trigger tasks_sync_goal_after_insert
after insert on public.tasks
for each row execute function public.sync_goal_status_from_task();

create trigger tasks_sync_goal_after_update
after update of goal_id, status, completed_at on public.tasks
for each row execute function public.sync_goal_status_from_task();

create trigger tasks_sync_goal_after_delete
after delete on public.tasks
for each row execute function public.sync_goal_status_from_task();

-- Creates a disabled placeholder only. The secure admin invitation route activates it.
-- User-supplied OAuth metadata is deliberately not trusted for role or department.
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_name text;
  v_username text;
begin
  v_email := lower(coalesce(new.email, new.id::text || '@invalid.local'));
  v_name := coalesce(
    nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
    split_part(v_email, '@', 1),
    'مستخدم جديد'
  );
  if char_length(v_name) < 2 then
    v_name := 'مستخدم جديد';
  end if;
  v_username := regexp_replace(split_part(v_email, '@', 1), '[^a-zA-Z0-9._-]', '', 'g');
  v_username := coalesce(nullif(v_username, ''), 'user') || '-' || left(new.id::text, 8);

  insert into public.profiles (
    id,
    full_name,
    email,
    username,
    role,
    department_id,
    is_active
  ) values (
    new.id,
    left(v_name, 120),
    v_email,
    left(v_username, 60),
    'management',
    null,
    false
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_auth_user();

-- ---------------------------------------------------------------------------
-- Security helper functions. SECURITY DEFINER avoids recursive profile RLS.
-- Every helper is locked to an empty search_path and fully-qualified objects.
-- ---------------------------------------------------------------------------

create or replace function public.current_profile_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select p.role
  from public.profiles as p
  where p.id = auth.uid()
    and p.is_active
  limit 1
$$;

create or replace function public.current_profile_department_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.department_id
  from public.profiles as p
  where p.id = auth.uid()
    and p.is_active
  limit 1
$$;

create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles as p
    where p.id = auth.uid()
      and p.is_active
  )
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.current_profile_role() = 'admin', false)
$$;

create or replace function public.can_read_department(p_department_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_active_user()
    and (
      public.current_profile_role() in ('admin', 'management')
      or (
        public.current_profile_role() = 'department_supervisor'
        and public.current_profile_department_id() = p_department_id
        and exists (
          select 1
          from public.departments as d
          where d.id = p_department_id
            and d.is_active
        )
      )
    )
$$;

create or replace function public.can_write_department(p_department_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_active_user()
    and (
      public.current_profile_role() = 'admin'
      or (
        public.current_profile_role() = 'department_supervisor'
        and public.current_profile_department_id() = p_department_id
        and exists (
          select 1
          from public.departments as d
          where d.id = p_department_id
            and d.is_active
        )
      )
    )
$$;

create or replace function public.can_read_task(p_task_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.can_read_department(t.department_id), false)
  from public.tasks as t
  where t.id = p_task_id
$$;

create or replace function public.can_write_task(p_task_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.can_write_department(t.department_id), false)
  from public.tasks as t
  where t.id = p_task_id
$$;

create or replace function public.can_modify_task(p_task_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    public.can_write_department(t.department_id)
    and (public.is_admin() or t.archived_at is null),
    false
  )
  from public.tasks as t
  where t.id = p_task_id
$$;

create or replace function public.is_valid_task_assignee(
  p_task_id uuid,
  p_profile_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tasks as t
    join public.profiles as p
      on p.id = p_profile_id
     and p.department_id = t.department_id
     and p.is_active
    where t.id = p_task_id
  )
$$;

-- Client-safe progress calculation. RLS remains active because this is invoker mode.
create or replace function public.get_goal_progress(p_goal_id uuid)
returns table (
  total_tasks bigint,
  completed_tasks bigint,
  progress_percentage numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    count(*) filter (where t.status <> 'cancelled') as total_tasks,
    count(*) filter (where t.status = 'completed') as completed_tasks,
    case
      when count(*) filter (where t.status <> 'cancelled') = 0 then 0::numeric
      else round(
        100::numeric
        * count(*) filter (where t.status = 'completed')
        / count(*) filter (where t.status <> 'cancelled'),
        2
      )
    end as progress_percentage
  from public.tasks as t
  where t.goal_id = p_goal_id
$$;

create or replace function public.get_goal_effective_status(p_goal_id uuid)
returns public.goal_status
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_goal public.goals%rowtype;
  v_total bigint;
  v_completed bigint;
begin
  select * into v_goal
  from public.goals
  where id = p_goal_id;

  if not found then
    return null;
  end if;

  if v_goal.status in ('archived', 'cancelled') then
    return v_goal.status;
  end if;

  select p.total_tasks, p.completed_tasks
    into v_total, v_completed
  from public.get_goal_progress(p_goal_id) as p;

  return case
    when v_total > 0 and v_completed = v_total then 'achieved'::public.goal_status
    when v_goal.end_date < public.app_current_date() then 'not_achieved'::public.goal_status
    else 'in_progress'::public.goal_status
  end;
end;
$$;

-- Intended for a daily Supabase Cron job or an explicit admin action.
create or replace function public.refresh_overdue_tasks()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_updated integer;
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and session_user not in ('postgres', 'supabase_admin')
     and not public.is_admin() then
    raise exception using
      errcode = '42501',
      message = 'غير مصرح بتحديث حالة المهام.';
  end if;

  update public.tasks
    set status = 'overdue'
  where due_date < public.app_current_date()
    and archived_at is null
    and status not in ('completed', 'cancelled', 'overdue');

  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

create or replace function public.refresh_goal_statuses()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_updated integer;
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and session_user not in ('postgres', 'supabase_admin')
     and not public.is_admin() then
    raise exception using
      errcode = '42501',
      message = 'غير مصرح بتحديث حالة الأهداف.';
  end if;

  with metrics as (
    select
      g.id,
      g.status as old_status,
      case
        when count(t.id) filter (where t.status <> 'cancelled') > 0
          and count(t.id) filter (where t.status = 'completed')
            = count(t.id) filter (where t.status <> 'cancelled')
          then 'achieved'::public.goal_status
        when g.end_date < public.app_current_date()
          then 'not_achieved'::public.goal_status
        else 'in_progress'::public.goal_status
      end as next_status
    from public.goals as g
    left join public.tasks as t on t.goal_id = g.id
    where g.status not in ('archived', 'cancelled')
    group by g.id, g.status, g.end_date
  )
  update public.goals as g
    set status = m.next_status
  from metrics as m
  where g.id = m.id
    and m.old_status is distinct from m.next_status;

  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.departments enable row level security;
alter table public.profiles enable row level security;
alter table public.goals enable row level security;
alter table public.tasks enable row level security;
alter table public.task_assignees enable row level security;
alter table public.system_settings enable row level security;

create policy departments_read
on public.departments
for select
to authenticated
using (public.can_read_department(id));

create policy departments_admin_insert
on public.departments
for insert
to authenticated
with check (public.is_admin());

create policy departments_admin_update
on public.departments
for update
to authenticated
using (public.is_admin())
with check (public.is_admin());

create policy profiles_read
on public.profiles
for select
to authenticated
using (
  public.is_active_user()
  and (
    public.current_profile_role() in ('admin', 'management')
    or id = auth.uid()
    or (
      public.current_profile_role() = 'department_supervisor'
      and department_id = public.current_profile_department_id()
    )
  )
);

create policy profiles_admin_insert
on public.profiles
for insert
to authenticated
with check (public.is_admin());

create policy profiles_admin_update
on public.profiles
for update
to authenticated
using (public.is_admin())
with check (public.is_admin());

create policy goals_read
on public.goals
for select
to authenticated
using (public.can_read_department(department_id));

create policy goals_insert
on public.goals
for insert
to authenticated
with check (
  public.can_write_department(department_id)
  and (public.is_admin() or status <> 'archived')
  and (
    public.is_admin()
    or created_by = auth.uid()
  )
);

create policy goals_update
on public.goals
for update
to authenticated
using (
  public.can_write_department(department_id)
  and (public.is_admin() or status <> 'archived')
)
with check (public.can_write_department(department_id));

create policy goals_delete
on public.goals
for delete
to authenticated
using (
  public.can_write_department(department_id)
  and (public.is_admin() or status <> 'archived')
);

create policy tasks_read
on public.tasks
for select
to authenticated
using (public.can_read_department(department_id));

create policy tasks_insert
on public.tasks
for insert
to authenticated
with check (
  public.can_write_department(department_id)
  and (public.is_admin() or archived_at is null)
  and (
    public.is_admin()
    or created_by = auth.uid()
  )
);

create policy tasks_update
on public.tasks
for update
to authenticated
using (
  public.can_write_department(department_id)
  and (public.is_admin() or archived_at is null)
)
with check (public.can_write_department(department_id));

create policy tasks_delete
on public.tasks
for delete
to authenticated
using (
  public.can_write_department(department_id)
  and (public.is_admin() or archived_at is null)
);

create policy task_assignees_read
on public.task_assignees
for select
to authenticated
using (public.can_read_task(task_id));

create policy task_assignees_insert
on public.task_assignees
for insert
to authenticated
with check (
  public.can_modify_task(task_id)
  and public.is_valid_task_assignee(task_id, profile_id)
);

create policy task_assignees_update
on public.task_assignees
for update
to authenticated
using (public.can_modify_task(task_id))
with check (
  public.can_modify_task(task_id)
  and public.is_valid_task_assignee(task_id, profile_id)
);

create policy task_assignees_delete
on public.task_assignees
for delete
to authenticated
using (public.can_modify_task(task_id));

create policy system_settings_read
on public.system_settings
for select
to authenticated
using (public.is_active_user());

create policy system_settings_admin_insert
on public.system_settings
for insert
to authenticated
with check (public.is_admin());

create policy system_settings_admin_update
on public.system_settings
for update
to authenticated
using (public.is_admin())
with check (public.is_admin());

-- Explicit grants: anon receives no application-table privileges.
revoke all on table public.departments from anon, authenticated;
revoke all on table public.profiles from anon, authenticated;
revoke all on table public.goals from anon, authenticated;
revoke all on table public.tasks from anon, authenticated;
revoke all on table public.task_assignees from anon, authenticated;
revoke all on table public.system_settings from anon, authenticated;

grant select, insert, update on table public.departments to authenticated;
grant select, insert, update on table public.profiles to authenticated;
grant select, insert, update, delete on table public.goals to authenticated;
grant select, insert, update, delete on table public.tasks to authenticated;
grant select, insert, update, delete on table public.task_assignees to authenticated;
grant select, insert, update on table public.system_settings to authenticated;

revoke all on function public.set_updated_at() from public;
revoke all on function public.preserve_goal_audit_fields() from public;
revoke all on function public.preserve_task_audit_fields() from public;
revoke all on function public.apply_goal_archive_lifecycle() from public;
revoke all on function public.validate_system_timezone() from public;
revoke all on function public.validate_goal_scope() from public;
revoke all on function public.enforce_goal_period_limit() from public;
revoke all on function public.validate_task_scope() from public;
revoke all on function public.apply_task_lifecycle() from public;
revoke all on function public.validate_task_assignee_scope() from public;
revoke all on function public.sync_one_goal_status(uuid) from public;
revoke all on function public.sync_goal_status_from_task() from public;
revoke all on function public.handle_new_auth_user() from public;

revoke all on function public.app_current_date() from public;
revoke all on function public.current_profile_role() from public;
revoke all on function public.current_profile_department_id() from public;
revoke all on function public.is_active_user() from public;
revoke all on function public.is_admin() from public;
revoke all on function public.can_read_department(uuid) from public;
revoke all on function public.can_write_department(uuid) from public;
revoke all on function public.can_read_task(uuid) from public;
revoke all on function public.can_write_task(uuid) from public;
revoke all on function public.can_modify_task(uuid) from public;
revoke all on function public.is_valid_task_assignee(uuid, uuid) from public;
revoke all on function public.get_goal_progress(uuid) from public;
revoke all on function public.get_goal_effective_status(uuid) from public;
revoke all on function public.refresh_overdue_tasks() from public;
revoke all on function public.refresh_goal_statuses() from public;

grant execute on function public.app_current_date() to authenticated;
grant execute on function public.current_profile_role() to authenticated;
grant execute on function public.current_profile_department_id() to authenticated;
grant execute on function public.is_active_user() to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.can_read_department(uuid) to authenticated;
grant execute on function public.can_write_department(uuid) to authenticated;
grant execute on function public.can_read_task(uuid) to authenticated;
grant execute on function public.can_write_task(uuid) to authenticated;
grant execute on function public.can_modify_task(uuid) to authenticated;
grant execute on function public.is_valid_task_assignee(uuid, uuid) to authenticated;
grant execute on function public.get_goal_progress(uuid) to authenticated;
grant execute on function public.get_goal_effective_status(uuid) to authenticated;
grant execute on function public.refresh_overdue_tasks() to authenticated, service_role;
grant execute on function public.refresh_goal_statuses() to authenticated, service_role;

-- One-company defaults. No users, passwords, tokens, or webhook secrets are seeded.
insert into public.system_settings (
  system_name,
  company_name,
  timezone,
  locale,
  week_starts_on,
  goal_limit_per_period
) values (
  'مِرصد',
  'الشركة التجريبية',
  'Asia/Riyadh',
  'ar',
  6,
  15
);

insert into public.departments (name, slug, display_order) values
  ('التسويق', 'marketing', 1),
  ('التشغيل', 'operations', 2),
  ('المستودع', 'warehouse', 3),
  ('التقني', 'technology', 4),
  ('خدمة العملاء', 'customer-service', 5),
  ('الطباعة', 'printing', 6),
  ('التشغيل الكراوان', 'caravan-operations', 7);

commit;
