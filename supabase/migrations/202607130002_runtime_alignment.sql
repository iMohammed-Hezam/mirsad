-- مِرصد: مواءمة مخطط Supabase مع عقد الواجهة وتدفقات التشغيل الفعلية.
-- يُشغّل بعد 202607130001_init.sql، وهو آمن على المشروع الذي طُبّق عليه
-- الترحيل الأول بالفعل. لا يحتوي هذا الملف على بيانات دخول أو أسرار.

begin;

-- ---------------------------------------------------------------------------
-- Align enum/columns with src/types and preserve the prototype's soft-delete
-- semantics. The DO block keeps the enum rename safe if this migration is
-- accidentally evaluated after the value has already been renamed.
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (
    select 1
    from pg_catalog.pg_enum as e
    join pg_catalog.pg_type as t on t.oid = e.enumtypid
    join pg_catalog.pg_namespace as n on n.oid = t.typnamespace
    where n.nspname = 'public'
      and t.typname = 'task_status'
      and e.enumlabel = 'paused'
  ) and not exists (
    select 1
    from pg_catalog.pg_enum as e
    join pg_catalog.pg_type as t on t.oid = e.enumtypid
    join pg_catalog.pg_namespace as n on n.oid = t.typnamespace
    where n.nspname = 'public'
      and t.typname = 'task_status'
      and e.enumlabel = 'on_hold'
  ) then
    alter type public.task_status rename value 'paused' to 'on_hold';
  end if;
end;
$$;

alter table public.departments
  add column if not exists description text
    check (description is null or char_length(description) <= 1000),
  add column if not exists color text
    check (color is null or color ~ '^#[0-9A-Fa-f]{6}$');

alter table public.profiles
  add column if not exists job_title text
    check (job_title is null or char_length(btrim(job_title)) between 2 and 120),
  add column if not exists avatar_url text
    check (avatar_url is null or char_length(avatar_url) <= 2048);

alter table public.goals
  add column if not exists deleted_at timestamptz;

alter table public.tasks
  add column if not exists deleted_at timestamptz;

alter table public.system_settings
  add column if not exists version text not null default '1.0.0'
    check (char_length(btrim(version)) between 1 and 40);

create index if not exists goals_deleted_at_idx
  on public.goals (deleted_at);
create unique index if not exists departments_name_lower_uidx
  on public.departments (lower(name));
create index if not exists goals_visible_period_idx
  on public.goals (department_id, goal_type, year, quarter, month, week_number)
  where deleted_at is null;
create index if not exists tasks_deleted_at_idx
  on public.tasks (deleted_at);
create index if not exists tasks_visible_reporting_idx
  on public.tasks (department_id, status, priority, due_date)
  where deleted_at is null;

-- Enrich the seven records created by the first migration. These updates are
-- keyed by immutable slugs and remain harmless if the migration is re-run.
update public.departments
set description = values_to_apply.description,
    color = values_to_apply.color
from (
  values
    ('marketing', 'إدارة المحتوى والحملات ونمو القنوات التسويقية', '#2F80ED'),
    ('operations', 'ضبط جودة التشغيل ورفع كفاءة تنفيذ الطلبات', '#2E8B57'),
    ('warehouse', 'إدارة المخزون والجرد وتجهيز الشحنات', '#D99A1E'),
    ('technology', 'تطوير الأنظمة ودعم استمرارية الخدمات التقنية', '#6B5DD3'),
    ('customer-service', 'متابعة تجربة العملاء والاستجابة للطلبات والبلاغات', '#0D9488'),
    ('printing', 'إنتاج المطبوعات وملصقات الشحن ومراقبة الجودة', '#D64545'),
    ('caravan-operations', 'تشغيل وتجهيز وحدات الكراوان ومتابعة جاهزيتها', '#8B5E3C')
) as values_to_apply(slug, description, color)
where public.departments.slug = values_to_apply.slug;

-- ---------------------------------------------------------------------------
-- Profile/Auth invariants.
-- Public profile email is a mirror of auth.users.email. Authenticated clients
-- must not change it independently; a server-side Auth Admin flow changes the
-- Auth email, and the auth trigger below mirrors it into public.profiles.
-- ---------------------------------------------------------------------------

create or replace function public.preserve_profile_identity_fields()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.id is distinct from old.id then
    raise exception using
      errcode = '23514',
      message = 'لا يمكن تغيير معرف المستخدم.';
  end if;

  new.created_at := old.created_at;

  if new.email is distinct from old.email
     and coalesce(auth.role(), '') = 'authenticated'
     and pg_catalog.pg_trigger_depth() <= 1 then
    raise exception using
      errcode = '42501',
      message = 'يجب تغيير البريد من مسار إدارة الحساب الآمن.';
  end if;

  return new;
end;
$$;

drop trigger if exists profiles_preserve_identity_fields on public.profiles;
create trigger profiles_preserve_identity_fields
before update on public.profiles
for each row execute function public.preserve_profile_identity_fields();

create or replace function public.guard_admin_profile_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Serializes promotions/demotions so two concurrent requests cannot both
  -- remove the final active Admin after observing one another as active.
  perform pg_catalog.pg_advisory_xact_lock(742320260713::bigint);

  if old.id = auth.uid()
     and old.role = 'admin'
     and (new.role <> 'admin' or not new.is_active) then
    raise exception using
      errcode = '42501',
      message = 'لا يمكنك تعطيل حساب المدير الحالي أو تغيير دوره.';
  end if;

  if old.role = 'admin'
     and old.is_active
     and (new.role <> 'admin' or not new.is_active)
     and not exists (
       select 1
       from public.profiles as p
       where p.id <> old.id
         and p.role = 'admin'
         and p.is_active
     ) then
    raise exception using
      errcode = '23514',
      message = 'يجب الإبقاء على مدير نظام فعال واحد على الأقل.';
  end if;

  return new;
end;
$$;

drop trigger if exists profiles_guard_admin_update on public.profiles;
create trigger profiles_guard_admin_update
before update of role, is_active on public.profiles
for each row execute function public.guard_admin_profile_update();

create or replace function public.sync_profile_from_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles as p
  set email = case
        when new.email is not null then lower(new.email)
        else p.email
      end,
      last_login_at = coalesce(new.last_sign_in_at, p.last_login_at)
  where p.id = new.id;

  return new;
end;
$$;

drop trigger if exists on_auth_user_profile_sync on auth.users;
create trigger on_auth_user_profile_sync
after update of email, last_sign_in_at on auth.users
for each row execute function public.sync_profile_from_auth_user();

-- ---------------------------------------------------------------------------
-- Integrity functions updated to ignore soft-deleted rows.
-- ---------------------------------------------------------------------------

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
    where g.id = new.parent_goal_id
      and g.deleted_at is null;

    if not found or v_parent_department is distinct from new.department_id then
      raise exception using
        errcode = '23514',
        message = 'الهدف الأعلى يجب أن يكون هدفًا ظاهرًا من القسم نفسه.';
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
  if new.deleted_at is not null or new.status in ('archived', 'cancelled') then
    return new;
  end if;

  select s.goal_limit_per_period
    into v_limit
  from public.system_settings as s
  where s.singleton
  limit 1;

  v_limit := coalesce(v_limit, 15);

  -- Serialize limit checks for the same department/period within a transaction
  -- so two concurrent inserts cannot both pass the count check.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      concat_ws(
        ':',
        new.department_id::text,
        new.goal_type::text,
        new.year::text,
        coalesce(new.quarter::text, '-'),
        coalesce(new.month::text, '-'),
        coalesce(new.week_number::text, '-')
      ),
      0
    )
  );

  select count(*)::integer
    into v_count
  from public.goals as g
  where g.id <> new.id
    and g.deleted_at is null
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

drop trigger if exists goals_enforce_period_limit on public.goals;
create trigger goals_enforce_period_limit
before insert or update of department_id, goal_type, year, quarter, month, week_number, status, deleted_at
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
  where g.id = new.goal_id
    and g.deleted_at is null;

  if not found or v_goal_department is distinct from new.department_id then
    raise exception using
      errcode = '23514',
      message = 'المهمة والهدف الظاهر المرتبط بها يجب أن يكونا من القسم نفسه.';
  end if;

  return new;
end;
$$;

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
  v_deleted_at timestamptz;
  v_next_status public.goal_status;
begin
  if p_goal_id is null then
    return;
  end if;

  select g.end_date, g.status, g.deleted_at
    into v_end_date, v_current_status, v_deleted_at
  from public.goals as g
  where g.id = p_goal_id;

  if not found
     or v_deleted_at is not null
     or v_current_status in ('archived', 'cancelled') then
    return;
  end if;

  select
    count(*) filter (where t.status <> 'cancelled'),
    count(*) filter (where t.status = 'completed')
  into v_total, v_completed
  from public.tasks as t
  where t.goal_id = p_goal_id
    and t.deleted_at is null;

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

drop trigger if exists tasks_sync_goal_after_update on public.tasks;
create trigger tasks_sync_goal_after_update
after update of goal_id, status, completed_at, deleted_at on public.tasks
for each row execute function public.sync_goal_status_from_task();

-- ---------------------------------------------------------------------------
-- Security helpers and client-safe metrics updated for deleted rows.
-- ---------------------------------------------------------------------------

create or replace function public.can_read_task(p_task_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    public.can_read_department(t.department_id)
    and (t.deleted_at is null or public.is_admin()),
    false
  )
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
  select coalesce(
    public.can_write_department(t.department_id)
    and (
      public.is_admin()
      or (t.archived_at is null and t.deleted_at is null)
    ),
    false
  )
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
    and (
      public.is_admin()
      or (t.archived_at is null and t.deleted_at is null)
    ),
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
      and t.deleted_at is null
      and t.archived_at is null
  )
$$;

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
    and t.deleted_at is null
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
  where id = p_goal_id
    and deleted_at is null;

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
    and deleted_at is null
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
    left join public.tasks as t
      on t.goal_id = g.id
     and t.deleted_at is null
    where g.deleted_at is null
      and g.status not in ('archived', 'cancelled')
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
-- RLS: deleted rows are invisible to non-admins. Supervisors may transition
-- an active record into archived/deleted state, but only Admin can modify or
-- restore it afterward. Physical DELETE is reserved for Admin.
-- ---------------------------------------------------------------------------

drop policy if exists goals_read on public.goals;
create policy goals_read
on public.goals
for select
to authenticated
using (
  public.can_read_department(department_id)
  and (deleted_at is null or public.is_admin())
);

drop policy if exists goals_insert on public.goals;
create policy goals_insert
on public.goals
for insert
to authenticated
with check (
  public.can_write_department(department_id)
  and (
    public.is_admin()
    or (status <> 'archived' and archived_at is null and deleted_at is null)
  )
  and (public.is_admin() or created_by = auth.uid())
);

drop policy if exists goals_update on public.goals;
create policy goals_update
on public.goals
for update
to authenticated
using (
  public.can_write_department(department_id)
  and (
    public.is_admin()
    or (status <> 'archived' and archived_at is null and deleted_at is null)
  )
)
with check (public.can_write_department(department_id));

drop policy if exists goals_delete on public.goals;
create policy goals_delete
on public.goals
for delete
to authenticated
using (public.is_admin());

drop policy if exists tasks_read on public.tasks;
create policy tasks_read
on public.tasks
for select
to authenticated
using (
  public.can_read_department(department_id)
  and (deleted_at is null or public.is_admin())
);

drop policy if exists tasks_insert on public.tasks;
create policy tasks_insert
on public.tasks
for insert
to authenticated
with check (
  public.can_write_department(department_id)
  and (
    public.is_admin()
    or (archived_at is null and deleted_at is null)
  )
  and (public.is_admin() or created_by = auth.uid())
);

drop policy if exists tasks_update on public.tasks;
create policy tasks_update
on public.tasks
for update
to authenticated
using (
  public.can_write_department(department_id)
  and (
    public.is_admin()
    or (archived_at is null and deleted_at is null)
  )
)
with check (public.can_write_department(department_id));

drop policy if exists tasks_delete on public.tasks;
create policy tasks_delete
on public.tasks
for delete
to authenticated
using (public.is_admin());

-- New trigger functions are not client-callable RPCs.
revoke all on function public.preserve_profile_identity_fields() from public;
revoke all on function public.guard_admin_profile_update() from public;
revoke all on function public.sync_profile_from_auth_user() from public;

commit;
