-- فصل أدوار إدارة المنصة عن مساحة العمل.
-- طُبق هذا الترحيل على Staging فقط؛ ولا يُطبق على Production دون اعتماد مستقل وصريح.
-- يضيف مدير المنصة، مسؤول المستخدمين، والموارد البشرية مع وصول دعم مؤقت ومدقق.

alter type public.app_role add value if not exists 'super_admin';
alter type public.app_role add value if not exists 'hr';

-- PostgreSQL يشترط تثبيت قيم enum الجديدة قبل استخدامها في سياسات أو بيانات.
-- هذا الفصل لا يغير أي بيانات تشغيلية؛ المعاملة التالية تحتوي بقية الترحيل.
commit;

begin;

-- الحسابات التي كانت تحمل دور admin هي مالك المنصة الحالي، ولذلك تنتقل إلى
-- super_admin. يمكن بعد ذلك إنشاء حساب admin مستقل لإدارة المستخدمين فقط.
-- يلزم تعطيل الحارس القديم أولًا لأنه كان يفترض أن admin هو أعلى دور.
drop trigger if exists profiles_guard_admin_update on public.profiles;
with first_platform_owner as (
  select id
  from public.profiles
  where role = 'admin'::public.app_role
  order by is_active desc, created_at, id
  limit 1
)
update public.profiles as profile
set role = 'super_admin'::public.app_role,
    updated_at = now()
from first_platform_owner
where profile.id = first_platform_owner.id;

create table if not exists public.support_access_sessions (
  id uuid primary key default gen_random_uuid(),
  super_admin_id uuid not null references public.profiles(id) on delete restrict,
  reason text not null check (char_length(btrim(reason)) between 10 and 500),
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ended_at timestamptz,
  ended_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint support_access_valid_period check (
    expires_at > started_at
    and expires_at <= started_at + interval '2 hours'
    and (ended_at is null or ended_at >= started_at)
  )
);

create index if not exists support_access_sessions_admin_started_idx
  on public.support_access_sessions (super_admin_id, started_at desc);
create index if not exists support_access_sessions_active_idx
  on public.support_access_sessions (super_admin_id, expires_at desc)
  where ended_at is null;

alter table public.support_access_sessions enable row level security;

create or replace function public.is_super_admin(p_profile_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles as profile
    where profile.id = p_profile_id
      and profile.is_active
      and profile.role = 'super_admin'::public.app_role
  )
$$;

create or replace function public.can_manage_users(p_profile_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles as profile
    where profile.id = p_profile_id
      and profile.is_active
      and profile.role in ('super_admin'::public.app_role, 'admin'::public.app_role)
  )
$$;

create or replace function public.has_active_support_access(p_profile_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_super_admin(p_profile_id)
    and exists (
      select 1
      from public.support_access_sessions as session
      where session.super_admin_id = p_profile_id
        and session.ended_at is null
        and session.started_at <= now()
        and session.expires_at > now()
    )
$$;

-- is_admin اسم قديم تستخدمه سياسات مساحة العمل. أصبح يعني الآن مدير منصة
-- داخل جلسة دعم نشطة فقط، ولا يمنح مسؤول المستخدمين وصولًا للأهداف والمهام.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_active_support_access(auth.uid())
$$;

create or replace function public.can_read_department(p_department_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    public.is_active_user()
    and (
      public.has_active_support_access(auth.uid())
      or public.current_profile_role() = 'management'::public.app_role
      or (
        public.current_profile_role() = 'department_supervisor'::public.app_role
        and public.is_profile_department_member(auth.uid(), p_department_id)
      )
    ),
    false
  )
$$;

create or replace function public.can_write_department(p_department_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    public.is_active_user()
    and (
      public.has_active_support_access(auth.uid())
      or (
        public.current_profile_role() = 'department_supervisor'::public.app_role
        and public.is_profile_department_member(auth.uid(), p_department_id)
      )
    ),
    false
  )
$$;

create or replace function public.can_read_goal_department(p_department_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select public.can_read_department(p_department_id) $$;

create or replace function public.can_write_goal_department(p_department_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select public.can_write_department(p_department_id) $$;

-- مدير المنصة لا يعتمد الأهداف افتراضيًا؛ يتدخل فقط داخل جلسة دعم.
create or replace function public.is_goal_approver(p_profile_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    public.has_active_support_access(p_profile_id)
    or exists (
      select 1
      from public.profiles as profile
      cross join public.system_settings as settings
      where profile.id = p_profile_id
        and profile.is_active
        and settings.singleton
        and settings.goal_approval_enabled
        and (
          (
            settings.goal_approver_mode in ('management', 'management_and_specific')
            and profile.role = 'management'::public.app_role
          )
          or (
            settings.goal_approver_mode in ('specific_users', 'management_and_specific')
            and exists (
              select 1 from public.goal_approvers as approver
              where approver.profile_id = profile.id
            )
          )
        )
    ),
    false
  )
$$;

drop policy if exists support_access_sessions_read_own on public.support_access_sessions;
create policy support_access_sessions_read_own
on public.support_access_sessions for select to authenticated
using (public.is_super_admin() and super_admin_id = auth.uid());

create or replace function public.start_support_access(
  p_reason text,
  p_duration_minutes integer default 60
)
returns setof public.support_access_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.support_access_sessions%rowtype;
begin
  if not public.is_super_admin() then
    raise exception using errcode = '42501', message = 'هذه العملية متاحة لمدير المنصة فقط.';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception using errcode = '22023', message = 'اكتب سببًا واضحًا لا يقل عن 10 أحرف.';
  end if;
  if p_duration_minutes not between 15 and 120 then
    raise exception using errcode = '22023', message = 'مدة الدعم يجب أن تكون بين 15 و120 دقيقة.';
  end if;

  update public.support_access_sessions
  set ended_at = now(), ended_by = auth.uid()
  where super_admin_id = auth.uid()
    and ended_at is null
    and expires_at > now();

  insert into public.support_access_sessions (
    super_admin_id, reason, expires_at
  ) values (
    auth.uid(), btrim(p_reason), now() + make_interval(mins => p_duration_minutes)
  ) returning * into v_session;
  return next v_session;
end;
$$;

create or replace function public.end_support_access()
returns setof public.support_access_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.support_access_sessions%rowtype;
begin
  if not public.is_super_admin() then
    raise exception using errcode = '42501', message = 'هذه العملية متاحة لمدير المنصة فقط.';
  end if;
  update public.support_access_sessions
  set ended_at = now(), ended_by = auth.uid()
  where id = (
    select id from public.support_access_sessions
    where super_admin_id = auth.uid()
      and ended_at is null
      and expires_at > now()
    order by started_at desc limit 1
  )
  returning * into v_session;
  if found then return next v_session; end if;
end;
$$;

-- أي دالة قديمة تحاول إشعار أدوار المنصة بمحتوى هدف أو مهمة يتم إيقافها
-- مركزيًا. هذه الأدوار لا تستقبل محتوى مساحة العمل في صندوق إشعاراتها.
create or replace function public.protect_platform_notification_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.profiles as recipient
    where recipient.id = new.recipient_id
      and recipient.role in ('super_admin'::public.app_role, 'admin'::public.app_role, 'hr'::public.app_role)
  ) then
    return null;
  end if;
  return new;
end;
$$;

drop trigger if exists notifications_protect_platform_scope on public.notifications;
create trigger notifications_protect_platform_scope
before insert on public.notifications
for each row execute function public.protect_platform_notification_scope();

-- حماية مستقلة لقرار توجيه المهام المشتركة. حتى لو استُدعيت RPC قديمة
-- مباشرة، لا يستطيع مسؤول المستخدمين اتخاذ قرار يخص مساحة العمل.
create or replace function public.protect_task_routing_reviewer_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.routing_status = 'pending_management'
     and new.routing_status in ('routed_external', 'returned_internal')
     and not (
       public.current_profile_role() = 'management'::public.app_role
       or public.has_active_support_access(auth.uid())
     ) then
    raise exception using errcode = '42501', message = 'توجيه المهام المشتركة متاح للإدارة فقط.';
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_protect_routing_reviewer_scope on public.tasks;
create trigger tasks_protect_routing_reviewer_scope
before update of routing_status on public.tasks
for each row execute function public.protect_task_routing_reviewer_scope();

-- حماية أعمدة الملفات الشخصية حسب الدور، حتى لو حاول عميل تجاوز الواجهة.
create or replace function public.protect_profile_role_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_role public.app_role;
begin
  if auth.role() = 'service_role' then return new; end if;
  v_actor_role := public.current_profile_role();

  if v_actor_role = 'super_admin'::public.app_role then
    if old.role = 'super_admin'::public.app_role
       and old.is_active
       and (new.role <> 'super_admin'::public.app_role or not new.is_active)
       and not exists (
         select 1 from public.profiles as other
         where other.id <> old.id
           and other.role = 'super_admin'::public.app_role
           and other.is_active
       ) then
      raise exception using errcode = '23514', message = 'يجب أن يبقى مدير منصة واحد نشط على الأقل.';
    end if;
    return new;
  end if;

  if v_actor_role = 'admin'::public.app_role then
    if old.role not in ('management'::public.app_role, 'department_supervisor'::public.app_role, 'employee'::public.app_role)
       or new.role not in ('management'::public.app_role, 'department_supervisor'::public.app_role, 'employee'::public.app_role) then
      raise exception using errcode = '42501', message = 'مسؤول المستخدمين لا يدير الحسابات الإدارية الحساسة.';
    end if;
    return new;
  end if;

  if v_actor_role = 'hr'::public.app_role then
    if old.role not in ('management'::public.app_role, 'department_supervisor'::public.app_role, 'employee'::public.app_role)
       or new.role is distinct from old.role
       or new.id is distinct from old.id
       or new.email is distinct from old.email
       or new.username is distinct from old.username
       or new.is_active is distinct from old.is_active
       or new.last_login_at is distinct from old.last_login_at
       or new.created_at is distinct from old.created_at
       or new.task_timer_enabled is distinct from old.task_timer_enabled
       or new.avatar_url is distinct from old.avatar_url then
      raise exception using errcode = '42501', message = 'الموارد البشرية تعدّل البيانات الوظيفية فقط.';
    end if;
    return new;
  end if;

  raise exception using errcode = '42501', message = 'ليس لديك صلاحية تعديل هذا الحساب.';
end;
$$;

drop trigger if exists profiles_protect_role_scope on public.profiles;
create trigger profiles_protect_role_scope
before update on public.profiles
for each row execute function public.protect_profile_role_scope();

-- سياسات الملفات: مسؤول المستخدمين وHR لا يريان محتوى مساحة العمل، لكنهما
-- يريان الحسابات التشغيلية اللازمة لوظيفتهما.
drop policy if exists profiles_read on public.profiles;
create policy profiles_read
on public.profiles for select to authenticated
using (
  public.is_active_user()
  and (
    public.is_super_admin()
    or id = auth.uid()
    or (
      public.current_profile_role() in ('admin'::public.app_role, 'hr'::public.app_role)
      and role in ('management'::public.app_role, 'department_supervisor'::public.app_role, 'employee'::public.app_role)
    )
    or public.current_profile_role() = 'management'::public.app_role
    or public.is_goal_approver(auth.uid())
    or public.can_executor_read_task_profile(id)
    or (
      public.current_profile_role() = 'department_supervisor'::public.app_role
      and is_active
      and (
        role = 'department_supervisor'::public.app_role
        or (
          role = 'employee'::public.app_role
          and (
            public.current_supervisor_assignee_visibility() = 'all_active_users'
            or public.profiles_share_active_department(auth.uid(), id)
          )
        )
      )
    )
  )
);

drop policy if exists profiles_admin_insert on public.profiles;
create policy profiles_admin_insert
on public.profiles for insert to authenticated
with check (
  public.is_super_admin()
  or (
    public.current_profile_role() = 'admin'::public.app_role
    and role in ('management'::public.app_role, 'department_supervisor'::public.app_role, 'employee'::public.app_role)
  )
);

drop policy if exists profiles_admin_update on public.profiles;
create policy profiles_admin_update
on public.profiles for update to authenticated
using (
  public.is_super_admin()
  or (
    public.current_profile_role() = 'admin'::public.app_role
    and role in ('management'::public.app_role, 'department_supervisor'::public.app_role, 'employee'::public.app_role)
  )
  or (
    public.current_profile_role() = 'hr'::public.app_role
    and role in ('management'::public.app_role, 'department_supervisor'::public.app_role, 'employee'::public.app_role)
  )
)
with check (
  public.is_super_admin()
  or (
    public.current_profile_role() in ('admin'::public.app_role, 'hr'::public.app_role)
    and role in ('management'::public.app_role, 'department_supervisor'::public.app_role, 'employee'::public.app_role)
  )
);

-- عضويات الأقسام متاحة لمدير المنصة، لمسؤول المستخدمين، ولـHR ضمن الحسابات التشغيلية.
drop policy if exists profile_departments_read on public.profile_departments;
create policy profile_departments_read
on public.profile_departments for select to authenticated
using (
  public.is_super_admin()
  or profile_id = auth.uid()
  or public.current_profile_role() in ('admin'::public.app_role, 'hr'::public.app_role, 'management'::public.app_role)
  or public.profiles_share_active_department(auth.uid(), profile_id)
);

drop policy if exists profile_departments_admin_insert on public.profile_departments;
create policy profile_departments_admin_insert
on public.profile_departments for insert to authenticated
with check (
  public.is_super_admin()
  or (
    public.current_profile_role() in ('admin'::public.app_role, 'hr'::public.app_role)
    and exists (
      select 1 from public.profiles as profile
      where profile.id = profile_id
        and profile.role in ('management'::public.app_role, 'department_supervisor'::public.app_role, 'employee'::public.app_role)
    )
  )
);

drop policy if exists profile_departments_admin_update on public.profile_departments;
create policy profile_departments_admin_update
on public.profile_departments for update to authenticated
using (
  public.is_super_admin()
  or (
    public.current_profile_role() in ('admin'::public.app_role, 'hr'::public.app_role)
    and exists (
      select 1 from public.profiles as profile
      where profile.id = profile_id
        and profile.role in ('management'::public.app_role, 'department_supervisor'::public.app_role, 'employee'::public.app_role)
    )
  )
)
with check (
  public.is_super_admin()
  or (
    public.current_profile_role() in ('admin'::public.app_role, 'hr'::public.app_role)
    and exists (
      select 1 from public.profiles as profile
      where profile.id = profile_id
        and profile.role in ('management'::public.app_role, 'department_supervisor'::public.app_role, 'employee'::public.app_role)
    )
  )
);

drop policy if exists profile_departments_admin_delete on public.profile_departments;
create policy profile_departments_admin_delete
on public.profile_departments for delete to authenticated
using (
  public.is_super_admin()
  or (
    public.current_profile_role() in ('admin'::public.app_role, 'hr'::public.app_role)
    and exists (
      select 1 from public.profiles as profile
      where profile.id = profile_id
        and profile.role in ('management'::public.app_role, 'department_supervisor'::public.app_role, 'employee'::public.app_role)
    )
  )
);

-- بيانات الأقسام والإعدادات ليست محتوى مهام، ويحتاجها مدير المنصة للإدارة
-- دون فتح جلسة دعم. مسؤول المستخدمين وHR يقرآن أسماء الأقسام فقط.
drop policy if exists departments_read on public.departments;
create policy departments_read
on public.departments for select to authenticated
using (
  public.is_active_user()
  and (
    public.current_profile_role() in ('super_admin'::public.app_role, 'admin'::public.app_role, 'hr'::public.app_role, 'management'::public.app_role)
    or (is_active and public.current_profile_role() = 'department_supervisor'::public.app_role)
    or (
      is_active
      and public.current_profile_role() = 'employee'::public.app_role
      and (
        public.is_profile_department_member(auth.uid(), id)
        or public.can_read_assigned_task_department(id)
      )
    )
  )
);

drop policy if exists departments_admin_insert on public.departments;
create policy departments_admin_insert
on public.departments for insert to authenticated
with check (public.can_manage_users());
drop policy if exists departments_admin_update on public.departments;
create policy departments_admin_update
on public.departments for update to authenticated
using (public.can_manage_users()) with check (public.can_manage_users());

drop policy if exists system_settings_admin_insert on public.system_settings;
create policy system_settings_admin_insert
on public.system_settings for insert to authenticated
with check (public.is_super_admin());
drop policy if exists system_settings_admin_update on public.system_settings;
create policy system_settings_admin_update
on public.system_settings for update to authenticated
using (public.is_super_admin()) with check (public.is_super_admin());

-- Admin يعدل حد الأهداف فقط عبر RPC ضيقة، دون امتلاك صلاحية UPDATE
-- المباشرة على بقية إعدادات النظام.
create or replace function public.update_goal_limit_per_period(p_goal_limit integer)
returns setof public.system_settings
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.can_manage_users() then
    raise exception using errcode = '42501', message = 'هذه العملية متاحة لمدير المنصة أو مسؤول النظام فقط.';
  end if;
  if p_goal_limit is null or p_goal_limit < 1 or p_goal_limit > 100 then
    raise exception using errcode = '22023', message = 'الحد الأعلى للأهداف يجب أن يكون بين 1 و100.';
  end if;

  return query
  update public.system_settings
  set goal_limit_per_period = p_goal_limit,
      updated_at = now()
  where singleton = true
  returning *;
end;
$$;

-- إزالة أي قراءة قديمة كانت تمنح role=admin محتوى التنفيذ.
drop policy if exists task_time_entries_read on public.task_time_entries;
create policy task_time_entries_read
on public.task_time_entries for select to authenticated
using (
  public.is_active_user()
  and (
    public.has_active_support_access(auth.uid())
    or public.current_profile_role() = 'management'::public.app_role
    or (
      public.current_profile_role() = 'department_supervisor'::public.app_role
      and public.can_read_task(task_id)
    )
    or (
      public.current_profile_role() = 'employee'::public.app_role
      and profile_id = auth.uid()
      and public.is_task_assignee(task_id, auth.uid())
    )
  )
);

drop policy if exists task_time_pauses_read on public.task_time_pauses;
create policy task_time_pauses_read
on public.task_time_pauses for select to authenticated
using (
  public.is_active_user()
  and (
    public.has_active_support_access(auth.uid())
    or public.current_profile_role() = 'management'::public.app_role
    or (
      public.current_profile_role() = 'department_supervisor'::public.app_role
      and public.can_read_task(task_id)
    )
    or (
      public.current_profile_role() = 'employee'::public.app_role
      and profile_id = auth.uid()
      and public.is_task_assignee(task_id, auth.uid())
    )
  )
);

drop policy if exists task_non_completion_reports_read on public.task_non_completion_reports;
create policy task_non_completion_reports_read
on public.task_non_completion_reports for select to authenticated
using (
  public.is_active_user()
  and (
    public.has_active_support_access(auth.uid())
    or public.current_profile_role() = 'management'::public.app_role
    or (
      public.current_profile_role() = 'department_supervisor'::public.app_role
      and public.can_read_task(task_id)
    )
    or (
      public.current_profile_role() = 'employee'::public.app_role
      and profile_id = auth.uid()
      and public.is_task_assignee(task_id, auth.uid())
    )
  )
);

drop policy if exists task_activity_events_read on public.task_activity_events;
create policy task_activity_events_read
on public.task_activity_events for select to authenticated
using (
  public.is_active_user()
  and (
    public.has_active_support_access(auth.uid())
    or public.current_profile_role() = 'management'::public.app_role
    or (
      public.current_profile_role() = 'department_supervisor'::public.app_role
      and public.can_read_task(task_id)
    )
    or (
      public.current_profile_role() = 'employee'::public.app_role
      and public.is_task_assignee(task_id, auth.uid())
      and (
        actor_id = auth.uid()
        or subject_profile_id = auth.uid()
        or event_type = 'reopened'
        or (actor_id is null and event_type in ('completed', 'not_completed'))
      )
    )
  )
);

drop policy if exists task_approval_events_read on public.task_approval_events;
create policy task_approval_events_read
on public.task_approval_events for select to authenticated
using (
  public.is_active_user()
  and exists (
    select 1 from public.tasks as task
    where task.id = task_id
      and (
        public.has_active_support_access(auth.uid())
        or public.current_profile_role() = 'management'::public.app_role
        or (
          public.current_profile_role() = 'department_supervisor'::public.app_role
          and public.is_profile_department_member(auth.uid(), task.department_id)
        )
        or (
          public.current_profile_role() = 'employee'::public.app_role
          and task.created_by = auth.uid()
        )
      )
  )
);

-- HR يحصل على مؤشرات مجمعة فقط؛ لا تُرجع الدالة عنوان المهمة أو ملاحظاتها.
create or replace function public.get_hr_performance_summary()
returns table (
  user_id uuid,
  user_name text,
  assigned_tasks bigint,
  completed_tasks bigint,
  overdue_tasks bigint,
  in_progress_tasks bigint,
  completion_rate numeric,
  on_time_rate numeric,
  average_completion_days numeric,
  score numeric,
  rating text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_active_user()
     or public.current_profile_role() not in ('hr'::public.app_role, 'super_admin'::public.app_role) then
    raise exception using errcode = '42501', message = 'ملخص الأداء متاح للموارد البشرية ومدير المنصة فقط.';
  end if;

  return query
  with staff as (
    select profile.id, profile.full_name
    from public.profiles as profile
    where profile.is_active
      and profile.role in ('management'::public.app_role, 'department_supervisor'::public.app_role, 'employee'::public.app_role)
  ), task_stats as (
    select
      staff.id,
      count(task.id) filter (where task.status <> 'cancelled') as assigned,
      count(task.id) filter (where task.status = 'completed') as completed,
      count(task.id) filter (where task.status = 'overdue') as overdue,
      count(task.id) filter (where task.status = 'in_progress') as in_progress,
      count(task.id) filter (
        where task.status = 'completed' and task.completed_at::date <= task.due_date
      ) as completed_on_time,
      avg(
        extract(epoch from (task.completed_at - task.created_at)) / 86400.0
      ) filter (where task.status = 'completed' and task.completed_at is not null) as average_days
    from staff
    left join public.task_assignees as assignee on assignee.profile_id = staff.id
    left join public.tasks as task
      on task.id = assignee.task_id
     and task.deleted_at is null
     and task.approval_status = 'approved'
    group by staff.id
  ), rates as (
    select
      staff.id,
      staff.full_name,
      stats.assigned,
      stats.completed,
      stats.overdue,
      stats.in_progress,
      case when stats.assigned = 0 then 0::numeric
        else round(100::numeric * stats.completed / stats.assigned, 2) end as completion,
      case when stats.completed = 0 then 0::numeric
        else round(100::numeric * stats.completed_on_time / stats.completed, 2) end as on_time,
      round(coalesce(stats.average_days, 0)::numeric, 2) as average_days
    from staff join task_stats as stats on stats.id = staff.id
  ), scored as (
    select rates.*, round((rates.completion * 0.7) + (rates.on_time * 0.3), 2) as final_score
    from rates
  )
  select
    scored.id,
    scored.full_name,
    scored.assigned,
    scored.completed,
    scored.overdue,
    scored.in_progress,
    scored.completion,
    scored.on_time,
    scored.average_days,
    scored.final_score,
    case
      when scored.final_score >= 90 then 'excellent'
      when scored.final_score >= 80 then 'very_good'
      when scored.final_score >= 65 then 'good'
      else 'needs_attention'
    end
  from scored
  order by scored.final_score desc, scored.full_name;
end;
$$;

-- أدوات بيانات Demo تبقى لمدير المنصة فقط، ولا تعمل إلا عند وجود وسم staging-demo.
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
  if not public.is_super_admin() then
    raise exception using errcode = '42501', message = 'هذه العملية متاحة لمدير المنصة فقط.';
  end if;
  if p_confirmation is distinct from 'CLEAR_STAGING_DEMO_ACTIVITY' then
    raise exception using errcode = '22023', message = 'عبارة تأكيد مسح Demo غير صحيحة.';
  end if;
  if not exists (
    select 1 from public.system_settings as settings
    where settings.singleton and settings.version = 'staging-demo'
  ) then
    raise exception using errcode = '42501', message = 'رفض التنفيذ: قاعدة البيانات ليست Staging Demo.';
  end if;

  select count(*) into task_count from public.tasks;
  select count(*) into goal_count from public.goals;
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
      select 1 from public.tasks as child where child.parent_task_id = task.id
    );
    get diagnostics deleted_in_pass = row_count;
    delete from public.task_activity_events where true;
    exit when deleted_in_pass = 0;
  end loop;

  delete from public.goal_approval_events where true;
  loop
    delete from public.goals as goal
    where not exists (
      select 1 from public.goals as child where child.parent_goal_id = goal.id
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

revoke all on table public.support_access_sessions from anon, authenticated;
grant select on table public.support_access_sessions to authenticated;
revoke all on function public.is_super_admin(uuid) from public;
revoke all on function public.can_manage_users(uuid) from public;
revoke all on function public.has_active_support_access(uuid) from public;
revoke all on function public.start_support_access(text, integer) from public;
revoke all on function public.end_support_access() from public;
revoke all on function public.get_hr_performance_summary() from public;
revoke all on function public.update_goal_limit_per_period(integer) from public;
revoke all on function public.admin_clear_staging_demo_activity(text) from public;
grant execute on function public.is_super_admin(uuid) to authenticated;
grant execute on function public.can_manage_users(uuid) to authenticated;
grant execute on function public.has_active_support_access(uuid) to authenticated;
grant execute on function public.start_support_access(text, integer) to authenticated;
grant execute on function public.end_support_access() to authenticated;
grant execute on function public.get_hr_performance_summary() to authenticated;
grant execute on function public.update_goal_limit_per_period(integer) to authenticated;
grant execute on function public.admin_clear_staging_demo_activity(text) to authenticated;

commit;
