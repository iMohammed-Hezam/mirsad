-- دورة اعتماد المهام التي ينشئها الموظف.
-- لا يطبق هذا الملف تلقائيًا، ويجب تشغيله على mirsad-staging فقط بعد ملفات اعتماد الأهداف.

-- PostgreSQL يشترط تثبيت قيم enum الجديدة قبل استخدامها داخل المعاملة التالية.
do $$
declare v_value text;
begin
  foreach v_value in array array[
    'task_approval_submitted', 'task_approval_resubmitted', 'task_approved',
    'task_changes_requested', 'task_rejected'
  ] loop
    if not exists (
      select 1 from pg_enum as enum_value
      join pg_type as enum_type on enum_type.oid = enum_value.enumtypid
      where enum_type.typname = 'app_notification_type' and enum_value.enumlabel = v_value
    ) then
      execute format('alter type public.app_notification_type add value %L', v_value);
    end if;
  end loop;
end
$$;

begin;

do $$
begin
  if not exists (select 1 from pg_type where typname = 'task_approval_status') then
    create type public.task_approval_status as enum (
      'pending', 'approved', 'changes_requested', 'rejected'
    );
  end if;
  if not exists (select 1 from pg_type where typname = 'task_approval_event_type') then
    create type public.task_approval_event_type as enum (
      'submitted', 'approved', 'changes_requested', 'rejected'
    );
  end if;
end
$$;

alter table public.tasks
  add column if not exists approval_status public.task_approval_status not null default 'approved',
  add column if not exists submitted_at timestamptz,
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid references public.profiles(id) on delete set null,
  add column if not exists approval_note text;

update public.tasks
set
  approval_status = 'approved',
  submitted_at = coalesce(submitted_at, created_at),
  reviewed_at = coalesce(reviewed_at, created_at),
  reviewed_by = coalesce(reviewed_by, created_by)
where approval_status = 'approved';

create index if not exists tasks_approval_department_submitted_idx
  on public.tasks (approval_status, department_id, submitted_at desc)
  where deleted_at is null;

create table if not exists public.task_approval_events (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  event_type public.task_approval_event_type not null,
  actor_id uuid not null references public.profiles(id) on delete restrict,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists task_approval_events_task_created_idx
  on public.task_approval_events (task_id, created_at desc);

alter table public.task_approval_events enable row level security;

drop policy if exists task_approval_events_read on public.task_approval_events;
create policy task_approval_events_read
on public.task_approval_events for select to authenticated
using (
  public.is_active_user()
  and exists (
    select 1
    from public.tasks as task
    where task.id = task_id
      and (
        public.current_profile_role() in ('admin', 'management')
        or (
          public.current_profile_role() = 'department_supervisor'
          and public.is_profile_department_member(auth.uid(), task.department_id)
        )
        or (
          public.current_profile_role() = 'employee'
          and task.created_by = auth.uid()
        )
      )
  )
);

-- الموظف يرى الطلب الذي أنشأه حتى قبل تكوين الإسناد التنفيذي.
drop policy if exists tasks_read on public.tasks;
create policy tasks_read
on public.tasks for select to authenticated
using (
  (
    public.can_read_department(department_id)
    or (
      public.current_profile_role() = 'department_supervisor'
      and requesting_department_id = public.current_profile_department_id()
    )
    or (
      public.current_profile_role() in ('employee', 'department_supervisor')
      and public.is_task_assignee(id, auth.uid())
    )
    or (
      public.current_profile_role() = 'employee'
      and created_by = auth.uid()
    )
  )
  and (deleted_at is null or public.is_admin())
);

create or replace function public.protect_task_approval_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_transition_allowed boolean := coalesce(
    current_setting('mirsad.task_approval_transition', true) = 'allowed',
    false
  );
begin
  if tg_op = 'INSERT' then
    if not v_transition_allowed then
      new.approval_status := 'approved';
      new.submitted_at := coalesce(new.submitted_at, now());
      new.reviewed_at := coalesce(new.reviewed_at, now());
      new.reviewed_by := coalesce(new.reviewed_by, auth.uid());
      new.approval_note := null;
    end if;
    return new;
  end if;

  if not v_transition_allowed and row(
    new.approval_status,
    new.submitted_at,
    new.reviewed_at,
    new.reviewed_by,
    new.approval_note
  ) is distinct from row(
    old.approval_status,
    old.submitted_at,
    old.reviewed_at,
    old.reviewed_by,
    old.approval_note
  ) then
    raise exception using
      errcode = '42501',
      message = 'حالة اعتماد المهمة لا تتغير إلا عبر إجراء الاعتماد المخصص.';
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_protect_approval_state on public.tasks;
create trigger tasks_protect_approval_state
before insert or update on public.tasks
for each row execute function public.protect_task_approval_state();

create or replace function public.submit_employee_task(
  p_title text,
  p_notes text,
  p_department_id uuid,
  p_planned_date date,
  p_due_date date,
  p_priority public.task_priority
)
returns setof public.tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.tasks%rowtype;
begin
  if not public.is_active_user() or public.current_profile_role() <> 'employee' then
    raise exception using errcode = '42501', message = 'إضافة المهمة متاحة للموظف النشط فقط.';
  end if;
  if not public.is_profile_department_member(auth.uid(), p_department_id) then
    raise exception using errcode = '42501', message = 'القسم المحدد ليس ضمن أقسام حسابك.';
  end if;
  if char_length(btrim(coalesce(p_title, ''))) < 3 then
    raise exception using errcode = '22023', message = 'اسم المهمة يجب ألا يقل عن 3 أحرف.';
  end if;
  if p_due_date < p_planned_date then
    raise exception using errcode = '22023', message = 'تاريخ الاستحقاق يسبق تاريخ المهمة.';
  end if;
  if not exists (
    select 1 from public.profiles as supervisor
    where supervisor.is_active
      and supervisor.role = 'department_supervisor'
      and public.is_profile_department_member(supervisor.id, p_department_id)
  ) then
    raise exception using errcode = '22023', message = 'لا يوجد مشرف فعال لهذا القسم.';
  end if;

  perform set_config('mirsad.task_approval_transition', 'allowed', true);
  insert into public.tasks (
    title, notes, department_id, requesting_department_id, executing_department_id,
    execution_mode, planned_date, due_date, priority, status, approval_status,
    submitted_at, reviewed_at, reviewed_by, approval_note, created_by
  ) values (
    btrim(p_title), btrim(coalesce(p_notes, '')), p_department_id, p_department_id,
    p_department_id, 'employee', p_planned_date, p_due_date, p_priority,
    'not_started', 'pending', now(), null, null, null, auth.uid()
  ) returning * into v_task;

  insert into public.task_approval_events (task_id, event_type, actor_id)
  values (v_task.id, 'submitted', auth.uid());
  return next v_task;
end;
$$;

create or replace function public.resubmit_employee_task(
  p_task_id uuid,
  p_title text,
  p_notes text,
  p_planned_date date,
  p_due_date date,
  p_priority public.task_priority
)
returns setof public.tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.tasks%rowtype;
begin
  if not public.is_active_user() or public.current_profile_role() <> 'employee' then
    raise exception using errcode = '42501', message = 'هذا الإجراء متاح للموظف النشط فقط.';
  end if;
  if char_length(btrim(coalesce(p_title, ''))) < 3 or p_due_date < p_planned_date then
    raise exception using errcode = '22023', message = 'تحقق من اسم المهمة وتواريخها.';
  end if;

  select * into v_task from public.tasks
  where id = p_task_id
    and created_by = auth.uid()
    and approval_status = 'changes_requested'
    and deleted_at is null;
  if not found then
    raise exception using errcode = '42501', message = 'المهمة غير متاحة لإعادة الإرسال.';
  end if;

  perform set_config('mirsad.task_approval_transition', 'allowed', true);
  update public.tasks set
    title = btrim(p_title),
    notes = btrim(coalesce(p_notes, '')),
    planned_date = p_planned_date,
    due_date = p_due_date,
    priority = p_priority,
    approval_status = 'pending',
    submitted_at = now(),
    reviewed_at = null,
    reviewed_by = null,
    approval_note = null,
    updated_at = now()
  where id = p_task_id
  returning * into v_task;

  insert into public.task_approval_events (task_id, event_type, actor_id)
  values (v_task.id, 'submitted', auth.uid());
  return next v_task;
end;
$$;

create or replace function public.review_employee_task(
  p_task_id uuid,
  p_decision public.task_approval_status,
  p_note text default '',
  p_title text default null,
  p_notes text default null,
  p_planned_date date default null,
  p_due_date date default null,
  p_priority public.task_priority default null,
  p_goal_id uuid default null,
  p_assignee_ids uuid[] default null,
  p_timer_enabled boolean default null,
  p_estimated_minutes integer default null
)
returns setof public.tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.tasks%rowtype;
  v_assignee_id uuid;
  v_assignee_ids uuid[];
begin
  if not public.is_active_user() then
    raise exception using errcode = '42501', message = 'الحساب غير فعال.';
  end if;
  select * into v_task from public.tasks
  where id = p_task_id and approval_status = 'pending' and deleted_at is null;
  if not found then
    raise exception using errcode = '42501', message = 'طلب المهمة غير موجود أو تمت مراجعته.';
  end if;
  if not (
    public.is_admin()
    or (
      public.current_profile_role() = 'department_supervisor'
      and public.is_profile_department_member(auth.uid(), v_task.department_id)
    )
  ) then
    raise exception using errcode = '42501', message = 'اعتماد المهمة متاح لمشرف القسم فقط.';
  end if;
  if p_decision not in ('approved', 'changes_requested', 'rejected') then
    raise exception using errcode = '22023', message = 'قرار الاعتماد غير صالح.';
  end if;
  if p_decision <> 'approved' and char_length(btrim(coalesce(p_note, ''))) < 5 then
    raise exception using errcode = '22023', message = 'اكتب سببًا واضحًا لا يقل عن 5 أحرف.';
  end if;

  v_task.title := coalesce(nullif(btrim(p_title), ''), v_task.title);
  v_task.notes := coalesce(p_notes, v_task.notes);
  v_task.planned_date := coalesce(p_planned_date, v_task.planned_date);
  v_task.due_date := coalesce(p_due_date, v_task.due_date);
  v_task.priority := coalesce(p_priority, v_task.priority);
  if v_task.due_date < v_task.planned_date then
    raise exception using errcode = '22023', message = 'تاريخ الاستحقاق يسبق تاريخ المهمة.';
  end if;

  if p_decision = 'approved' then
    if p_goal_id is not null and not exists (
      select 1 from public.goals as goal
      where goal.id = p_goal_id
        and goal.department_id = v_task.department_id
        and goal.approval_status = 'approved'
        and goal.deleted_at is null
        and goal.archived_at is null
        and goal.status <> 'cancelled'
    ) then
      raise exception using errcode = '22023', message = 'الهدف المرتبط غير معتمد أو لا يتبع القسم.';
    end if;
    v_assignee_ids := coalesce(p_assignee_ids, array[v_task.created_by]);
    if coalesce(array_length(v_assignee_ids, 1), 0) = 0 then
      raise exception using errcode = '22023', message = 'اختر منفذًا واحدًا على الأقل.';
    end if;
    foreach v_assignee_id in array v_assignee_ids loop
      if not exists (
        select 1 from public.profiles as assignee
        where assignee.id = v_assignee_id
          and assignee.is_active
          and assignee.role in ('employee', 'department_supervisor')
          and public.is_profile_department_member(assignee.id, v_task.department_id)
      ) then
        raise exception using errcode = '22023', message = 'أحد المنفذين غير فعال أو لا يتبع القسم.';
      end if;
    end loop;
  end if;

  perform set_config('mirsad.task_approval_transition', 'allowed', true);
  update public.tasks set
    title = v_task.title,
    notes = v_task.notes,
    planned_date = v_task.planned_date,
    due_date = v_task.due_date,
    priority = v_task.priority,
    goal_id = case when p_decision = 'approved' then p_goal_id else null end,
    responsible_supervisor_id = case
      when public.current_profile_role() = 'department_supervisor' then auth.uid()
      else responsible_supervisor_id
    end,
    timer_enabled = case when p_decision = 'approved' then coalesce(p_timer_enabled, false) else false end,
    estimated_minutes = case when p_decision = 'approved' and coalesce(p_timer_enabled, false)
      then p_estimated_minutes else null end,
    status = 'not_started',
    completed_at = null,
    approval_status = p_decision,
    reviewed_at = now(),
    reviewed_by = auth.uid(),
    approval_note = nullif(btrim(coalesce(p_note, '')), ''),
    updated_at = now()
  where id = p_task_id
  returning * into v_task;

  if p_decision = 'approved' then
    delete from public.task_assignees where task_id = p_task_id;
    insert into public.task_assignees (task_id, profile_id)
    select p_task_id, assignee_id
    from unnest(v_assignee_ids) as assignee(assignee_id);
  end if;

  insert into public.task_approval_events (task_id, event_type, actor_id, note)
  values (p_task_id, p_decision::text::public.task_approval_event_type, auth.uid(), nullif(btrim(coalesce(p_note, '')), ''));
  return next v_task;
end;
$$;

-- توسيع جدول الإشعارات ليخدم الأهداف والمهام دون خلط المرجعين.
alter table public.notifications alter column goal_id drop not null;
alter table public.notifications
  add column if not exists task_id uuid references public.tasks(id) on delete cascade;
alter table public.notifications drop constraint if exists notifications_single_entity_check;
alter table public.notifications add constraint notifications_single_entity_check check (
  (goal_id is not null and task_id is null)
  or (goal_id is null and task_id is not null)
);
create index if not exists notifications_task_created_idx
  on public.notifications (task_id, created_at desc);

create or replace function public.notify_task_approval_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.tasks%rowtype;
  v_actor_name text := 'المشرف';
  v_type public.app_notification_type;
  v_title text;
  v_message text;
  v_resubmitted boolean := false;
begin
  select * into v_task from public.tasks where id = new.task_id;
  if not found then return new; end if;
  select coalesce(nullif(btrim(profile.full_name), ''), 'المشرف')
    into v_actor_name from public.profiles as profile where profile.id = new.actor_id;
  v_actor_name := coalesce(v_actor_name, 'المشرف');

  if new.event_type = 'submitted' then
    select exists (
      select 1 from public.task_approval_events as previous
      where previous.task_id = new.task_id
        and previous.id <> new.id
        and previous.event_type = 'changes_requested'
    ) into v_resubmitted;
    v_type := case when v_resubmitted then 'task_approval_resubmitted' else 'task_approval_submitted' end;
    v_title := case when v_resubmitted then 'أُعيد إرسال مهمة للاعتماد' else 'مهمة جديدة بانتظار اعتمادك' end;
    v_message := case when v_resubmitted
      then format('عدّل %s مهمة «%s» وأعادها للمراجعة.', v_actor_name, v_task.title)
      else format('أرسل %s مهمة «%s» للمراجعة.', v_actor_name, v_task.title)
    end;
    insert into public.notifications (
      notification_type, recipient_id, actor_id, goal_id, task_id, title, message, created_at
    )
    select v_type, supervisor.id, new.actor_id, null, new.task_id, v_title, v_message, new.created_at
    from public.profiles as supervisor
    where supervisor.is_active
      and supervisor.role = 'department_supervisor'
      and supervisor.id <> new.actor_id
      and public.is_profile_department_member(supervisor.id, v_task.department_id);
    return new;
  end if;

  v_type := case new.event_type
    when 'approved' then 'task_approved'
    when 'changes_requested' then 'task_changes_requested'
    when 'rejected' then 'task_rejected'
  end;
  v_title := case new.event_type
    when 'approved' then 'تم اعتماد المهمة'
    when 'changes_requested' then 'مهمة تحتاج إلى تعديل'
    when 'rejected' then 'تم رفض المهمة'
  end;
  v_message := case new.event_type
    when 'approved' then format('اعتمد %s مهمة «%s»، وأصبحت جاهزة للتنفيذ.', v_actor_name, v_task.title)
    when 'changes_requested' then format('أعاد %s مهمة «%s» للتعديل: %s', v_actor_name, v_task.title, new.note)
    when 'rejected' then format('رفض %s مهمة «%s»: %s', v_actor_name, v_task.title, new.note)
  end;
  insert into public.notifications (
    notification_type, recipient_id, actor_id, goal_id, task_id, title, message, created_at
  ) values (
    v_type, v_task.created_by, new.actor_id, null, new.task_id, v_title, v_message, new.created_at
  );
  return new;
end;
$$;

drop trigger if exists task_approval_events_notify on public.task_approval_events;
create trigger task_approval_events_notify
after insert on public.task_approval_events
for each row execute function public.notify_task_approval_event();

revoke all on table public.task_approval_events from anon, authenticated;
grant select on table public.task_approval_events to authenticated;
revoke all on function public.submit_employee_task(text, text, uuid, date, date, public.task_priority) from public;
revoke all on function public.resubmit_employee_task(uuid, text, text, date, date, public.task_priority) from public;
revoke all on function public.review_employee_task(uuid, public.task_approval_status, text, text, text, date, date, public.task_priority, uuid, uuid[], boolean, integer) from public;
grant execute on function public.submit_employee_task(text, text, uuid, date, date, public.task_priority) to authenticated;
grant execute on function public.resubmit_employee_task(uuid, text, text, date, date, public.task_priority) to authenticated;
grant execute on function public.review_employee_task(uuid, public.task_approval_status, text, text, text, date, date, public.task_priority, uuid, uuid[], boolean, integer) to authenticated;

commit;
