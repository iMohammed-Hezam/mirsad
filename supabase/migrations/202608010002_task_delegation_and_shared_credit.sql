-- مِرصد: المهمة الرئيسية، توزيعها على قسم آخر، والمهام التفصيلية للفريق.
-- تبقى المهمة الرئيسية السجل الوحيد في مؤشرات الشركة والهدف، بينما تستخدم
-- التفاصيل للتنفيذ الشخصي واشتقاق تقدم المهمة الرئيسية.

begin;

do $$
begin
  if not exists (select 1 from pg_type where typname = 'task_execution_mode') then
    create type public.task_execution_mode as enum ('self', 'employee', 'supervisor');
  end if;
end
$$;

alter table public.tasks
  add column if not exists parent_task_id uuid references public.tasks(id) on delete restrict,
  add column if not exists requesting_department_id uuid references public.departments(id),
  add column if not exists executing_department_id uuid references public.departments(id),
  add column if not exists responsible_supervisor_id uuid references public.profiles(id),
  add column if not exists execution_mode public.task_execution_mode,
  add column if not exists progress integer not null default 0,
  add column if not exists detail_task_count integer not null default 0,
  add column if not exists completed_detail_task_count integer not null default 0;

update public.tasks
set
  requesting_department_id = coalesce(requesting_department_id, department_id),
  executing_department_id = coalesce(executing_department_id, department_id),
  execution_mode = coalesce(execution_mode, 'employee'::public.task_execution_mode),
  progress = case when status = 'completed' then 100 else coalesce(progress, 0) end
where requesting_department_id is null
   or executing_department_id is null
   or execution_mode is null;

alter table public.tasks
  alter column requesting_department_id set not null,
  alter column executing_department_id set not null,
  alter column execution_mode set not null,
  alter column requesting_department_id set default null,
  alter column executing_department_id set default null,
  alter column execution_mode set default 'employee';

alter table public.tasks drop constraint if exists tasks_not_own_parent_check;
alter table public.tasks
  add constraint tasks_not_own_parent_check check (parent_task_id is null or parent_task_id <> id);

alter table public.tasks drop constraint if exists tasks_progress_check;
alter table public.tasks
  add constraint tasks_progress_check check (progress between 0 and 100);

create index if not exists tasks_parent_task_idx on public.tasks(parent_task_id);
create index if not exists tasks_requesting_department_idx on public.tasks(requesting_department_id);
create index if not exists tasks_executing_department_idx on public.tasks(executing_department_id);
create index if not exists tasks_responsible_supervisor_idx on public.tasks(responsible_supervisor_id);

create or replace function public.prepare_task_delegation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  parent_task public.tasks%rowtype;
begin
  if new.parent_task_id is null then
    new.requesting_department_id := coalesce(new.requesting_department_id, new.department_id);
    new.executing_department_id := coalesce(new.executing_department_id, new.department_id);
    new.execution_mode := coalesce(new.execution_mode, 'employee'::public.task_execution_mode);

    if new.requesting_department_id <> new.department_id then
      raise exception using errcode = '23514', message = 'القسم الطالب يجب أن يطابق قسم المهمة الرئيسية.';
    end if;

    if new.execution_mode <> 'supervisor' and new.executing_department_id <> new.department_id then
      raise exception using errcode = '23514', message = 'الإسناد لقسم آخر يجب أن يكون إلى مشرف القسم.';
    end if;

    if new.execution_mode = 'supervisor' then
      if new.responsible_supervisor_id is null or not exists (
        select 1
        from public.profiles as profile
        where profile.id = new.responsible_supervisor_id
          and profile.is_active
          and profile.role = 'department_supervisor'
          and public.is_profile_department_member(profile.id, new.executing_department_id)
      ) then
        raise exception using errcode = '23514', message = 'المشرف المستلم لا ينتمي إلى القسم المنفذ.';
      end if;
    end if;
  else
    select * into parent_task
    from public.tasks
    where id = new.parent_task_id
      and parent_task_id is null
      and deleted_at is null;

    if not found then
      raise exception using errcode = '23503', message = 'المهمة الرئيسية غير موجودة.';
    end if;

    new.department_id := parent_task.executing_department_id;
    new.requesting_department_id := parent_task.requesting_department_id;
    new.executing_department_id := parent_task.executing_department_id;
    new.responsible_supervisor_id := parent_task.responsible_supervisor_id;
    new.goal_id := null;
    new.progress := case when new.status = 'completed' then 100 else 0 end;
    new.detail_task_count := 0;
    new.completed_detail_task_count := 0;
  end if;

  return new;
end
$$;

drop trigger if exists tasks_prepare_delegation on public.tasks;
create trigger tasks_prepare_delegation
before insert or update of parent_task_id, department_id, requesting_department_id,
  executing_department_id, responsible_supervisor_id, execution_mode, goal_id, status
on public.tasks
for each row execute function public.prepare_task_delegation();

create or replace function public.refresh_parent_task_progress(p_parent_task_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  active_count integer;
  completed_count integer;
  not_completed_count integer;
  overdue_count integer;
  started_count integer;
  on_hold_count integer;
  next_status public.task_status;
  latest_completed_at timestamptz;
begin
  if p_parent_task_id is null then return; end if;

  select
    count(*) filter (where status <> 'cancelled'),
    count(*) filter (where status = 'completed'),
    count(*) filter (where status = 'not_completed'),
    count(*) filter (where status = 'overdue'),
    count(*) filter (where status not in ('not_started', 'cancelled')),
    count(*) filter (where status = 'on_hold'),
    max(completed_at) filter (where status = 'completed')
  into active_count, completed_count, not_completed_count, overdue_count,
    started_count, on_hold_count, latest_completed_at
  from public.tasks
  where parent_task_id = p_parent_task_id
    and deleted_at is null
    and archived_at is null;

  if active_count = 0 then
    update public.tasks
    set progress = case when status = 'completed' then 100 else 0 end,
        detail_task_count = 0,
        completed_detail_task_count = 0,
        updated_at = now()
    where id = p_parent_task_id;
    return;
  end if;

  next_status := case
    when completed_count = active_count then 'completed'::public.task_status
    when completed_count + not_completed_count = active_count and not_completed_count > 0 then 'in_progress'::public.task_status
    when overdue_count > 0 then 'overdue'::public.task_status
    when completed_count + on_hold_count = active_count and on_hold_count > 0 then 'on_hold'::public.task_status
    when started_count > 0 then 'in_progress'::public.task_status
    else 'not_started'::public.task_status
  end;

  update public.tasks
  set status = next_status,
      progress = round((completed_count::numeric / active_count::numeric) * 100)::integer,
      detail_task_count = active_count,
      completed_detail_task_count = completed_count,
      completed_at = case when next_status = 'completed' then coalesce(latest_completed_at, now()) else null end,
      timer_enabled = false,
      updated_at = now()
  where id = p_parent_task_id;
end
$$;

create or replace function public.sync_parent_task_progress()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform public.refresh_parent_task_progress(old.parent_task_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform public.refresh_parent_task_progress(new.parent_task_id);
  end if;
  return coalesce(new, old);
end
$$;

drop trigger if exists tasks_sync_parent_progress on public.tasks;
create trigger tasks_sync_parent_progress
after insert or update of status, completed_at, deleted_at, archived_at, parent_task_id or delete
on public.tasks
for each row execute function public.sync_parent_task_progress();

-- يسمح للمشرف بالإسناد لمشرف قسم آخر دائمًا، ويقيد تفاصيل الفريق بالقسم المنفذ.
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
    from public.tasks as task
    join public.profiles as profile
      on profile.id = p_profile_id
     and profile.is_active
     and profile.role in ('department_supervisor', 'employee')
    where task.id = p_task_id
      and task.deleted_at is null
      and task.archived_at is null
      and (
        public.is_admin()
        or (
          public.current_profile_role() = 'department_supervisor'
          and (
            (
              task.parent_task_id is null
              and profile.role = 'department_supervisor'
              and profile.id = task.responsible_supervisor_id
              and public.is_profile_department_member(profile.id, task.executing_department_id)
            )
            or (
              public.is_profile_department_member(profile.id, task.department_id)
              and (
                task.parent_task_id is not null
                or public.current_supervisor_assignee_visibility() = 'department_only'
              )
            )
            or (
              task.parent_task_id is null
              and public.current_supervisor_assignee_visibility() = 'all_active_users'
            )
          )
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
  select coalesce(
    (
      public.can_read_department(task.department_id)
      or (
        public.current_profile_role() = 'department_supervisor'
        and task.requesting_department_id = public.current_profile_department_id()
      )
      or (
        public.current_profile_role() in ('employee', 'department_supervisor')
        and public.is_task_assignee(task.id, auth.uid())
      )
    )
    and (task.deleted_at is null or public.is_admin()),
    false
  )
  from public.tasks as task
  where task.id = p_task_id
$$;

drop policy if exists departments_read on public.departments;
create policy departments_read
on public.departments for select to authenticated
using (
  public.can_read_department(id)
  or (public.is_active_user() and is_active and public.current_profile_role() = 'department_supervisor')
  or public.can_read_assigned_task_department(id)
);

drop policy if exists profiles_read on public.profiles;
create policy profiles_read
on public.profiles for select to authenticated
using (
  public.is_active_user()
  and (
    public.current_profile_role() in ('admin', 'management')
    or id = auth.uid()
    or public.can_executor_read_task_profile(id)
    or (
      public.current_profile_role() = 'department_supervisor'
      and is_active
      and (
        role = 'department_supervisor'
        or (
          role = 'employee'
          and (
            public.current_supervisor_assignee_visibility() = 'all_active_users'
            or public.is_profile_department_member(id, public.current_profile_department_id())
          )
        )
      )
    )
  )
);

drop policy if exists tasks_read on public.tasks;
create policy tasks_read
on public.tasks for select to authenticated
using (public.can_read_task(id));

-- المصدر يرى سجل التنفيذ لمتابعة المهمة، من دون أي صلاحية تعديل على تفاصيل القسم المنفذ.
drop policy if exists task_time_entries_read on public.task_time_entries;
create policy task_time_entries_read
on public.task_time_entries for select to authenticated
using (
  public.is_active_user()
  and (
    public.current_profile_role() in ('admin', 'management')
    or (
      public.current_profile_role() = 'department_supervisor'
      and exists (
        select 1 from public.tasks as task
        where task.id = task_id
          and (
            task.department_id = public.current_profile_department_id()
            or task.requesting_department_id = public.current_profile_department_id()
            or (profile_id = auth.uid() and public.is_task_assignee(task_id, auth.uid()))
          )
      )
    )
    or (
      public.current_profile_role() = 'employee'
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
    public.current_profile_role() in ('admin', 'management')
    or (
      public.current_profile_role() = 'department_supervisor'
      and exists (
        select 1 from public.tasks as task
        where task.id = task_id
          and (
            task.department_id = public.current_profile_department_id()
            or task.requesting_department_id = public.current_profile_department_id()
            or (profile_id = auth.uid() and public.is_task_assignee(task_id, auth.uid()))
          )
      )
    )
    or (
      public.current_profile_role() = 'employee'
      and profile_id = auth.uid()
      and public.is_task_assignee(task_id, auth.uid())
    )
  )
);

revoke all on function public.prepare_task_delegation() from public;
revoke all on function public.refresh_parent_task_progress(uuid) from public;
revoke all on function public.sync_parent_task_progress() from public;

commit;
