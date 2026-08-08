-- دورة توجيه المهام المشتركة بين الأقسام عبر الإدارة.
-- هذا الملف تجهيز فقط، ولا يطبق تلقائيًا على أي قاعدة بيانات.

do $$
declare v_value text;
begin
  foreach v_value in array array[
    'task_routing_submitted', 'task_routed_external',
    'task_returned_internal', 'task_internal_activated'
  ] loop
    if not exists (
      select 1 from pg_enum as enum_value
      join pg_type as enum_type on enum_type.oid = enum_value.enumtypid
      where enum_type.typname = 'app_notification_type'
        and enum_value.enumlabel = v_value
    ) then
      execute format('alter type public.app_notification_type add value %L', v_value);
    end if;
  end loop;
end
$$;

begin;

do $$
begin
  if not exists (select 1 from pg_type where typname = 'task_routing_status') then
    create type public.task_routing_status as enum (
      'not_required', 'pending_management', 'routed_external', 'returned_internal'
    );
  end if;
  if not exists (select 1 from pg_type where typname = 'task_routing_event_type') then
    create type public.task_routing_event_type as enum (
      'submitted', 'routed_external', 'returned_internal', 'activated_internal'
    );
  end if;
end
$$;

alter table public.tasks
  add column if not exists requested_executing_department_id uuid
    references public.departments(id) on delete restrict,
  add column if not exists routing_status public.task_routing_status
    not null default 'not_required',
  add column if not exists routing_submitted_at timestamptz,
  add column if not exists routing_reviewed_at timestamptz,
  add column if not exists routing_reviewed_by uuid
    references public.profiles(id) on delete set null,
  add column if not exists routing_note text;

-- يحافظ على المهام المشتركة السابقة كمهام موجهة بالفعل.
update public.tasks
set
  requested_executing_department_id = executing_department_id,
  routing_status = 'routed_external',
  routing_submitted_at = coalesce(routing_submitted_at, created_at),
  routing_reviewed_at = coalesce(routing_reviewed_at, created_at),
  routing_reviewed_by = coalesce(routing_reviewed_by, created_by)
where parent_task_id is null
  and requesting_department_id <> executing_department_id
  and routing_status = 'not_required';

create index if not exists tasks_routing_status_submitted_idx
  on public.tasks (routing_status, routing_submitted_at desc)
  where deleted_at is null;
create index if not exists tasks_requested_executing_department_idx
  on public.tasks (requested_executing_department_id, routing_status)
  where deleted_at is null;

create table if not exists public.task_routing_events (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  event_type public.task_routing_event_type not null,
  actor_id uuid not null references public.profiles(id) on delete restrict,
  requested_department_id uuid not null references public.departments(id) on delete restrict,
  resolved_department_id uuid references public.departments(id) on delete restrict,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists task_routing_events_task_created_idx
  on public.task_routing_events (task_id, created_at desc);

alter table public.task_routing_events enable row level security;
drop policy if exists task_routing_events_read on public.task_routing_events;
create policy task_routing_events_read
on public.task_routing_events for select to authenticated
using (public.can_read_task(task_id));

-- لا يمكن تغيير حالة التوجيه عبر تحديث عادي من المتصفح.
create or replace function public.protect_task_routing_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_allowed boolean := coalesce(
    current_setting('mirsad.task_routing_transition', true) = 'allowed',
    false
  );
begin
  if tg_op = 'INSERT' then
    if not v_allowed then
      new.requested_executing_department_id := null;
      new.routing_status := 'not_required';
      new.routing_submitted_at := null;
      new.routing_reviewed_at := null;
      new.routing_reviewed_by := null;
      new.routing_note := null;
    end if;
    return new;
  end if;

  if not v_allowed and row(
    new.requested_executing_department_id,
    new.routing_status,
    new.routing_submitted_at,
    new.routing_reviewed_at,
    new.routing_reviewed_by,
    new.routing_note
  ) is distinct from row(
    old.requested_executing_department_id,
    old.routing_status,
    old.routing_submitted_at,
    old.routing_reviewed_at,
    old.routing_reviewed_by,
    old.routing_note
  ) then
    raise exception using
      errcode = '42501',
      message = 'حالة توجيه المهمة لا تتغير إلا عبر إجراء الإدارة المخصص.';
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_protect_routing_state on public.tasks;
create trigger tasks_protect_routing_state
before insert or update on public.tasks
for each row execute function public.protect_task_routing_state();

-- الطلب المعلق أو المعاد لا يحتاج مشرفًا منفذًا. أما الإسناد الخارجي
-- المباشر فلا يقبل إلا بعد تسجيل قرار الإدارة.
create or replace function public.validate_task_department_supervision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  department_mode public.department_supervision_mode;
  active_supervisors integer;
begin
  if new.parent_task_id is not null or new.execution_mode <> 'supervisor' then
    return new;
  end if;
  if new.routing_status in ('pending_management', 'returned_internal') then
    return new;
  end if;
  if new.requesting_department_id <> new.executing_department_id
     and new.routing_status <> 'routed_external' then
    raise exception using
      errcode = '42501',
      message = 'المهمة المشتركة يجب أن تمر عبر توجيه الإدارة.';
  end if;

  select department.supervision_mode into department_mode
  from public.departments as department
  where department.id = new.executing_department_id and department.is_active;
  if department_mode is null then
    raise exception using errcode = '23514', message = 'القسم المنفذ غير موجود أو معطل.';
  end if;

  select count(*) into active_supervisors
  from public.profiles as profile
  where profile.is_active
    and profile.role = 'department_supervisor'
    and public.is_profile_department_member(profile.id, new.executing_department_id);
  if active_supervisors = 0 then
    raise exception using errcode = '23514', message = 'لا يوجد مشرف فعال للقسم المنفذ.';
  end if;
  if department_mode = 'single' and active_supervisors <> 1 then
    raise exception using errcode = '23514', message = 'القسم مضبوط على مشرف واحد بينما يوجد أكثر من مشرف فعال.';
  end if;
  if not exists (
    select 1 from public.profiles as profile
    where profile.id = new.responsible_supervisor_id
      and profile.is_active
      and profile.role = 'department_supervisor'
      and public.is_profile_department_member(profile.id, new.executing_department_id)
  ) then
    raise exception using errcode = '23514', message = 'المشرف المستلم غير فعال أو لا ينتمي إلى القسم المنفذ.';
  end if;
  return new;
end;
$$;

-- يسمح لإجراء الإدارة الداخلي بإضافة المشرف المختار مع بقاء التحقق الصارم
-- لأي إدخال عادي من الواجهة.
create or replace function public.validate_task_assignee_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_routing_allowed boolean := coalesce(
    current_setting('mirsad.task_routing_transition', true) = 'allowed',
    false
  );
begin
  if v_routing_allowed and exists (
    select 1
    from public.tasks as task
    join public.profiles as profile on profile.id = new.profile_id
    where task.id = new.task_id
      and profile.is_active
      and profile.role in ('department_supervisor', 'employee')
      and public.is_profile_department_member(profile.id, task.executing_department_id)
  ) then
    return new;
  end if;
  if not coalesce(public.is_valid_task_assignee(new.task_id, new.profile_id), false) then
    raise exception using errcode = '23514', message = 'المستخدم غير فعال أو خارج نطاق إسناد المهام المسموح.';
  end if;
  return new;
end;
$$;

create or replace function public.submit_cross_department_task(
  p_title text,
  p_notes text,
  p_department_id uuid,
  p_requested_department_id uuid,
  p_goal_id uuid,
  p_planned_date date,
  p_due_date date,
  p_priority public.task_priority
)
returns setof public.tasks
language plpgsql
security definer
set search_path = ''
as $$
declare v_task public.tasks%rowtype;
begin
  if not public.is_active_user()
     or public.current_profile_role() <> 'department_supervisor'
     or public.current_profile_department_id() <> p_department_id then
    raise exception using errcode = '42501', message = 'إرسال المهمة المشتركة متاح لمشرف القسم المنشئ فقط.';
  end if;
  if p_requested_department_id = p_department_id or not exists (
    select 1 from public.departments where id = p_requested_department_id and is_active
  ) then
    raise exception using errcode = '22023', message = 'اختر قسمًا آخر فعالًا للتنفيذ.';
  end if;
  if char_length(btrim(coalesce(p_title, ''))) < 3 or p_due_date < p_planned_date then
    raise exception using errcode = '22023', message = 'تحقق من اسم المهمة وتواريخها.';
  end if;
  if p_goal_id is not null and not exists (
    select 1 from public.goals
    where id = p_goal_id and department_id = p_department_id
      and approval_status = 'approved' and deleted_at is null
      and archived_at is null and status <> 'cancelled'
  ) then
    raise exception using errcode = '22023', message = 'الهدف المرتبط غير متاح أو غير معتمد.';
  end if;
  if not exists (
    select 1 from public.profiles where is_active and role in ('admin', 'management')
  ) then
    raise exception using errcode = '22023', message = 'لا توجد جهة إدارة فعالة لتوجيه المهمة.';
  end if;

  perform set_config('mirsad.task_routing_transition', 'allowed', true);
  insert into public.tasks (
    title, notes, department_id, requesting_department_id, executing_department_id,
    requested_executing_department_id, responsible_supervisor_id, execution_mode,
    goal_id, planned_date, due_date, priority, status, approval_status,
    routing_status, routing_submitted_at, created_by
  ) values (
    btrim(p_title), btrim(coalesce(p_notes, '')), p_department_id, p_department_id,
    p_requested_department_id, p_requested_department_id, null, 'supervisor',
    p_goal_id, p_planned_date, p_due_date, p_priority, 'not_started', 'approved',
    'pending_management', now(), auth.uid()
  ) returning * into v_task;

  insert into public.task_routing_events (
    task_id, event_type, actor_id, requested_department_id
  ) values (v_task.id, 'submitted', auth.uid(), p_requested_department_id);
  return next v_task;
end;
$$;

create or replace function public.review_cross_department_task(
  p_task_id uuid,
  p_decision public.task_routing_status,
  p_responsible_supervisor_id uuid default null,
  p_note text default ''
)
returns setof public.tasks
language plpgsql
security definer
set search_path = ''
as $$
declare v_task public.tasks%rowtype;
begin
  if not public.is_active_user() or public.current_profile_role() not in ('admin', 'management') then
    raise exception using errcode = '42501', message = 'توجيه المهام المشتركة متاح للإدارة فقط.';
  end if;
  select * into v_task from public.tasks
  where id = p_task_id and routing_status = 'pending_management' and deleted_at is null;
  if not found then
    raise exception using errcode = '42501', message = 'طلب التوجيه غير موجود أو تمت مراجعته.';
  end if;
  if p_decision not in ('routed_external', 'returned_internal') then
    raise exception using errcode = '22023', message = 'قرار التوجيه غير صالح.';
  end if;
  if p_decision = 'returned_internal' and char_length(btrim(coalesce(p_note, ''))) < 5 then
    raise exception using errcode = '22023', message = 'سبب الإعادة إلزامي ولا يقل عن 5 أحرف.';
  end if;
  if p_decision = 'routed_external' and not exists (
    select 1 from public.profiles as supervisor
    where supervisor.id = p_responsible_supervisor_id
      and supervisor.is_active and supervisor.role = 'department_supervisor'
      and public.is_profile_department_member(
        supervisor.id, v_task.requested_executing_department_id
      )
  ) then
    raise exception using errcode = '22023', message = 'اختر مشرفًا فعالًا من القسم المطلوب.';
  end if;

  perform set_config('mirsad.task_routing_transition', 'allowed', true);
  delete from public.task_assignees where task_id = p_task_id;
  update public.tasks set
    executing_department_id = case when p_decision = 'routed_external'
      then requested_executing_department_id else requesting_department_id end,
    responsible_supervisor_id = case when p_decision = 'routed_external'
      then p_responsible_supervisor_id else null end,
    routing_status = p_decision,
    routing_reviewed_at = now(),
    routing_reviewed_by = auth.uid(),
    routing_note = nullif(btrim(coalesce(p_note, '')), ''),
    updated_at = now()
  where id = p_task_id
  returning * into v_task;

  if p_decision = 'routed_external' then
    insert into public.task_assignees (task_id, profile_id)
    values (p_task_id, p_responsible_supervisor_id);
  end if;
  insert into public.task_routing_events (
    task_id, event_type, actor_id, requested_department_id,
    resolved_department_id, note
  ) values (
    p_task_id, p_decision::text::public.task_routing_event_type, auth.uid(),
    v_task.requested_executing_department_id, v_task.executing_department_id,
    nullif(btrim(coalesce(p_note, '')), '')
  );
  return next v_task;
end;
$$;

create or replace function public.activate_returned_task(
  p_task_id uuid,
  p_title text,
  p_notes text,
  p_goal_id uuid,
  p_planned_date date,
  p_due_date date,
  p_priority public.task_priority,
  p_execution_mode public.task_execution_mode,
  p_assignee_ids uuid[],
  p_timer_enabled boolean default false,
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
begin
  select * into v_task from public.tasks
  where id = p_task_id and routing_status = 'returned_internal'
    and created_by = auth.uid() and deleted_at is null;
  if not found or not public.is_active_user()
     or public.current_profile_role() <> 'department_supervisor'
     or public.current_profile_department_id() <> v_task.requesting_department_id then
    raise exception using errcode = '42501', message = 'تجهيز المهمة متاح لمشرف القسم المنشئ فقط.';
  end if;
  if p_execution_mode not in ('self', 'employee')
     or coalesce(array_length(p_assignee_ids, 1), 0) = 0
     or char_length(btrim(coalesce(p_title, ''))) < 3
     or p_due_date < p_planned_date then
    raise exception using errcode = '22023', message = 'تحقق من طريقة التنفيذ وبيانات المهمة.';
  end if;
  foreach v_assignee_id in array p_assignee_ids loop
    if not exists (
      select 1 from public.profiles as assignee
      where assignee.id = v_assignee_id and assignee.is_active
        and assignee.role in ('employee', 'department_supervisor')
        and public.is_profile_department_member(assignee.id, v_task.requesting_department_id)
    ) then
      raise exception using errcode = '22023', message = 'أحد المنفذين لا يتبع القسم المنشئ.';
    end if;
  end loop;
  if p_goal_id is not null and not exists (
    select 1 from public.goals
    where id = p_goal_id and department_id = v_task.requesting_department_id
      and approval_status = 'approved' and deleted_at is null
      and archived_at is null and status <> 'cancelled'
  ) then
    raise exception using errcode = '22023', message = 'الهدف المرتبط غير متاح أو غير معتمد.';
  end if;

  perform set_config('mirsad.task_routing_transition', 'allowed', true);
  update public.tasks set
    title = btrim(p_title), notes = btrim(coalesce(p_notes, '')),
    planned_date = p_planned_date, due_date = p_due_date, priority = p_priority,
    goal_id = p_goal_id, executing_department_id = requesting_department_id,
    responsible_supervisor_id = auth.uid(), execution_mode = p_execution_mode,
    routing_status = 'not_required', status = 'not_started', completed_at = null,
    timer_enabled = coalesce(p_timer_enabled, false),
    estimated_minutes = case when coalesce(p_timer_enabled, false)
      then p_estimated_minutes else null end,
    updated_at = now()
  where id = p_task_id returning * into v_task;

  delete from public.task_assignees where task_id = p_task_id;
  insert into public.task_assignees (task_id, profile_id)
  select p_task_id, assignee_id from unnest(p_assignee_ids) as item(assignee_id);
  insert into public.task_routing_events (
    task_id, event_type, actor_id, requested_department_id,
    resolved_department_id, note
  ) values (
    p_task_id, 'activated_internal', auth.uid(),
    v_task.requested_executing_department_id, v_task.requesting_department_id,
    v_task.routing_note
  );
  return next v_task;
end;
$$;

create or replace function public.notify_task_routing_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.tasks%rowtype;
  v_recipient uuid;
  v_department_name text;
begin
  select * into v_task from public.tasks where id = new.task_id;
  select name into v_department_name from public.departments
  where id = new.requested_department_id;

  if new.event_type = 'submitted' then
    for v_recipient in
      select id from public.profiles
      where is_active and role in ('admin', 'management')
    loop
      insert into public.notifications (
        notification_type, recipient_id, actor_id, task_id, title, message
      ) values (
        'task_routing_submitted', v_recipient, new.actor_id, new.task_id,
        'مهمة مشتركة بانتظار التوجيه',
        'طُلب إشراك قسم ' || coalesce(v_department_name, 'آخر') || ' في مهمة «' || v_task.title || '».'
      );
    end loop;
  elsif new.event_type = 'routed_external' then
    insert into public.notifications (
      notification_type, recipient_id, actor_id, task_id, title, message
    ) values (
      'task_routed_external', v_task.created_by, new.actor_id, new.task_id,
      'اعتمد توجيه المهمة', 'وُجهت مهمة «' || v_task.title || '» إلى القسم المطلوب.'
    );
    if v_task.responsible_supervisor_id is distinct from v_task.created_by then
      insert into public.notifications (
        notification_type, recipient_id, actor_id, task_id, title, message
      ) values (
        'task_routed_external', v_task.responsible_supervisor_id, new.actor_id, new.task_id,
        'مهمة واردة من قسم آخر', 'أسندت الإدارة إليك مهمة «' || v_task.title || '».'
      );
    end if;
  elsif new.event_type = 'returned_internal' then
    insert into public.notifications (
      notification_type, recipient_id, actor_id, task_id, title, message
    ) values (
      'task_returned_internal', v_task.created_by, new.actor_id, new.task_id,
      'أعيدت المهمة إلى قسمك',
      'أعادت الإدارة مهمة «' || v_task.title || '» للتنفيذ داخل قسمك. السبب: ' || coalesce(new.note, 'راجع التفاصيل')
    );
  elsif new.event_type = 'activated_internal'
        and v_task.routing_reviewed_by is not null
        and v_task.routing_reviewed_by <> new.actor_id then
    insert into public.notifications (
      notification_type, recipient_id, actor_id, task_id, title, message
    ) values (
      'task_internal_activated', v_task.routing_reviewed_by, new.actor_id, new.task_id,
      'بدأ تجهيز المهمة داخل قسمها', 'جهّز المشرف مهمة «' || v_task.title || '» للتنفيذ الداخلي.'
    );
  end if;
  return new;
end;
$$;

drop trigger if exists task_routing_events_notify on public.task_routing_events;
create trigger task_routing_events_notify
after insert on public.task_routing_events
for each row execute function public.notify_task_routing_event();

revoke all on table public.task_routing_events from anon, authenticated;
grant select on table public.task_routing_events to authenticated;

revoke all on function public.submit_cross_department_task(text, text, uuid, uuid, uuid, date, date, public.task_priority) from public;
revoke all on function public.review_cross_department_task(uuid, public.task_routing_status, uuid, text) from public;
revoke all on function public.activate_returned_task(uuid, text, text, uuid, date, date, public.task_priority, public.task_execution_mode, uuid[], boolean, integer) from public;
grant execute on function public.submit_cross_department_task(text, text, uuid, uuid, uuid, date, date, public.task_priority) to authenticated;
grant execute on function public.review_cross_department_task(uuid, public.task_routing_status, uuid, text) to authenticated;
grant execute on function public.activate_returned_task(uuid, text, text, uuid, date, date, public.task_priority, public.task_execution_mode, uuid[], boolean, integer) to authenticated;

revoke all on function public.protect_task_routing_state() from public;
revoke all on function public.notify_task_routing_event() from public;

commit;
