-- محادثات المهام، إشعارات الإنجاز، وسياسة توجيه المهام بين الأقسام.
-- ملف تجهيز فقط: لا يطبق تلقائيًا على أي بيئة.

do $$
declare v_value text;
begin
  foreach v_value in array array[
    'task_routed_direct', 'task_completed', 'task_message_created', 'task_mentioned'
  ] loop
    if not exists (
      select 1
      from pg_enum as enum_value
      join pg_type as enum_type on enum_type.oid = enum_value.enumtypid
      join pg_namespace as namespace on namespace.oid = enum_type.typnamespace
      where namespace.nspname = 'public'
        and enum_type.typname = 'app_notification_type'
        and enum_value.enumlabel = v_value
    ) then
      execute format('alter type public.app_notification_type add value %L', v_value);
    end if;
  end loop;
end
$$;

begin;

alter table public.system_settings
  add column if not exists cross_department_routing_mode text
    not null default 'management_approval'
    check (cross_department_routing_mode in ('management_approval', 'direct'));

alter table public.profiles
  add column if not exists cross_department_routing_override text
    not null default 'inherit'
    check (
      cross_department_routing_override in (
        'inherit', 'management_approval', 'direct_all', 'direct_selected'
      )
    ),
  add column if not exists direct_routing_department_ids uuid[]
    not null default '{}'::uuid[];

create table if not exists public.task_messages (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete restrict,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);

create table if not exists public.task_message_mentions (
  message_id uuid not null references public.task_messages(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (message_id, profile_id)
);

create table if not exists public.task_thread_reads (
  task_id uuid not null references public.tasks(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (task_id, profile_id)
);

create index if not exists task_messages_task_created_idx
  on public.task_messages (task_id, created_at);
create index if not exists task_message_mentions_profile_idx
  on public.task_message_mentions (profile_id, created_at desc);
create index if not exists task_thread_reads_profile_idx
  on public.task_thread_reads (profile_id, last_read_at desc);

alter table public.notifications
  add column if not exists task_message_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'notifications_task_message_id_fkey'
      and conrelid = 'public.notifications'::regclass
  ) then
    alter table public.notifications
      add constraint notifications_task_message_id_fkey
      foreign key (task_message_id)
      references public.task_messages(id)
      on delete cascade;
  end if;
end
$$;

alter table public.task_messages enable row level security;
alter table public.task_message_mentions enable row level security;
alter table public.task_thread_reads enable row level security;

drop policy if exists task_messages_read on public.task_messages;
create policy task_messages_read
on public.task_messages for select to authenticated
using (public.can_read_task(task_id));

drop policy if exists task_message_mentions_read on public.task_message_mentions;
create policy task_message_mentions_read
on public.task_message_mentions for select to authenticated
using (
  exists (
    select 1 from public.task_messages as message
    where message.id = message_id
      and public.can_read_task(message.task_id)
  )
);

drop policy if exists task_thread_reads_read_own on public.task_thread_reads;
create policy task_thread_reads_read_own
on public.task_thread_reads for select to authenticated
using (profile_id = auth.uid() and public.can_read_task(task_id));

create or replace function public.is_task_conversation_participant(
  p_task_id uuid,
  p_profile_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    exists (
      select 1
      from public.tasks as task
      join public.profiles as profile on profile.id = p_profile_id
      where task.id = p_task_id
        and task.deleted_at is null
        and profile.is_active
        and (
          profile.id = task.created_by
          or profile.id = task.responsible_supervisor_id
          or exists (
            select 1 from public.task_assignees as assignee
            where assignee.task_id = task.id
              and assignee.profile_id = profile.id
          )
          or profile.role = 'management'::public.app_role
          or (
            profile.role = 'department_supervisor'::public.app_role
            and (
              public.is_profile_department_member(profile.id, task.requesting_department_id)
              or public.is_profile_department_member(profile.id, task.executing_department_id)
            )
          )
        )
    ),
    false
  )
$$;

create or replace function public.create_task_message(
  p_task_id uuid,
  p_body text,
  p_mentioned_profile_ids uuid[] default '{}'::uuid[]
)
returns setof public.task_messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message public.task_messages%rowtype;
  v_profile_id uuid;
begin
  if not public.is_active_user() or not public.can_read_task(p_task_id) then
    raise exception using errcode = '42501', message = 'لا تملك صلاحية المشاركة في محادثة هذه المهمة.';
  end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 2000 then
    raise exception using errcode = '22023', message = 'الملاحظة يجب أن تكون بين حرف و2000 حرف.';
  end if;

  for v_profile_id in
    select distinct item.profile_id
    from unnest(coalesce(p_mentioned_profile_ids, '{}'::uuid[])) as item(profile_id)
  loop
    if v_profile_id = auth.uid()
       or not public.is_task_conversation_participant(p_task_id, v_profile_id) then
      raise exception using errcode = '22023', message = 'أحد الأشخاص المشار إليهم ليس مشاركًا في المهمة.';
    end if;
  end loop;

  insert into public.task_messages (task_id, author_id, body)
  values (p_task_id, auth.uid(), btrim(p_body))
  returning * into v_message;

  insert into public.task_message_mentions (message_id, profile_id)
  select v_message.id, item.profile_id
  from (
    select distinct profile_id
    from unnest(coalesce(p_mentioned_profile_ids, '{}'::uuid[])) as mention(profile_id)
  ) as item;

  for v_profile_id in
    select profile.id
    from public.profiles as profile
    where profile.id <> auth.uid()
      and profile.is_active
      and public.is_task_conversation_participant(p_task_id, profile.id)
  loop
    insert into public.notifications (
      notification_type, recipient_id, actor_id, task_id, task_message_id,
      title, message
    ) values (
      case when v_profile_id = any(coalesce(p_mentioned_profile_ids, '{}'::uuid[]))
        then 'task_mentioned'::public.app_notification_type
        else 'task_message_created'::public.app_notification_type
      end,
      v_profile_id,
      auth.uid(),
      p_task_id,
      v_message.id,
      case when v_profile_id = any(coalesce(p_mentioned_profile_ids, '{}'::uuid[]))
        then 'ذُكرت في محادثة مهمة'
        else 'ملاحظة جديدة على مهمة'
      end,
      left(btrim(p_body), 180)
    );
  end loop;

  insert into public.task_thread_reads (task_id, profile_id, last_read_at)
  values (p_task_id, auth.uid(), v_message.created_at)
  on conflict (task_id, profile_id)
  do update set last_read_at = excluded.last_read_at;

  return next v_message;
end;
$$;

create or replace function public.mark_task_thread_read(p_task_id uuid)
returns setof public.task_thread_reads
language plpgsql
security definer
set search_path = ''
as $$
declare v_read public.task_thread_reads%rowtype;
begin
  if not public.is_active_user() or not public.can_read_task(p_task_id) then
    raise exception using errcode = '42501', message = 'لا تملك صلاحية قراءة محادثة هذه المهمة.';
  end if;
  insert into public.task_thread_reads (task_id, profile_id, last_read_at)
  values (p_task_id, auth.uid(), now())
  on conflict (task_id, profile_id)
  do update set last_read_at = excluded.last_read_at
  returning * into v_read;
  return next v_read;
end;
$$;

create or replace function public.notify_task_completion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_recipient uuid;
begin
  if new.status <> 'completed' or old.status = 'completed' then
    return new;
  end if;

  for v_recipient in
    select distinct recipient_id
    from (
      select new.created_by as recipient_id
      union all select new.responsible_supervisor_id
      union all
      select profile.id
      from public.profiles as profile
      where profile.is_active
        and profile.role = 'department_supervisor'::public.app_role
        and (
          public.is_profile_department_member(profile.id, new.requesting_department_id)
          or public.is_profile_department_member(profile.id, new.executing_department_id)
        )
    ) as recipients
    join public.profiles as profile on profile.id = recipients.recipient_id
    where recipients.recipient_id is not null
      and recipients.recipient_id <> auth.uid()
      and profile.is_active
  loop
    insert into public.notifications (
      notification_type, recipient_id, actor_id, task_id, title, message
    ) values (
      'task_completed', v_recipient, auth.uid(), new.id,
      case when new.requesting_department_id <> new.executing_department_id
        then 'اكتملت مهمة مشتركة'
        else 'تم إنجاز المهمة'
      end,
      'اكتملت مهمة «' || new.title || '».'
    );
  end loop;
  return new;
end;
$$;

drop trigger if exists tasks_notify_completion on public.tasks;
create trigger tasks_notify_completion
after update of status on public.tasks
for each row execute function public.notify_task_completion();

drop function if exists public.submit_cross_department_task(
  text, text, uuid, uuid, uuid, date, date, public.task_priority
);

create or replace function public.submit_cross_department_task(
  p_title text,
  p_notes text,
  p_department_id uuid,
  p_requested_department_id uuid,
  p_goal_id uuid,
  p_planned_date date,
  p_due_date date,
  p_priority public.task_priority,
  p_responsible_supervisor_id uuid default null
)
returns setof public.tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.tasks%rowtype;
  v_override text;
  v_global_mode text;
  v_direct_departments uuid[];
  v_use_direct boolean := false;
  v_supervisor_id uuid := p_responsible_supervisor_id;
  v_supervisor_count integer;
begin
  if not public.is_active_user()
     or public.current_profile_role() <> 'department_supervisor'::public.app_role
     or not public.is_profile_department_member(auth.uid(), p_department_id) then
    raise exception using errcode = '42501', message = 'إرسال المهمة المشتركة متاح لمشرف القسم المنشئ فقط.';
  end if;
  if p_requested_department_id = p_department_id or not exists (
    select 1 from public.departments
    where id = p_requested_department_id and is_active
  ) then
    raise exception using errcode = '22023', message = 'اختر قسمًا آخر فعالًا للتنفيذ.';
  end if;
  if char_length(btrim(coalesce(p_title, ''))) < 3 or p_due_date < p_planned_date then
    raise exception using errcode = '22023', message = 'تحقق من اسم المهمة وتواريخها.';
  end if;
  if p_goal_id is not null and not exists (
    select 1 from public.goals
    where id = p_goal_id
      and department_id = p_department_id
      and approval_status = 'approved'
      and deleted_at is null
      and archived_at is null
      and status <> 'cancelled'
  ) then
    raise exception using errcode = '22023', message = 'الهدف المرتبط غير متاح أو غير معتمد.';
  end if;

  select
    profile.cross_department_routing_override,
    profile.direct_routing_department_ids,
    settings.cross_department_routing_mode
  into v_override, v_direct_departments, v_global_mode
  from public.profiles as profile
  cross join public.system_settings as settings
  where profile.id = auth.uid() and settings.singleton;

  v_use_direct := case
    when v_override = 'management_approval' then false
    when v_override = 'direct_all' then true
    when v_override = 'direct_selected' then p_requested_department_id = any(v_direct_departments)
    else v_global_mode = 'direct'
  end;

  select count(*)
  into v_supervisor_count
  from public.profiles as profile
  where profile.is_active
    and profile.role = 'department_supervisor'::public.app_role
    and public.is_profile_department_member(profile.id, p_requested_department_id)
    and (p_responsible_supervisor_id is null or profile.id = p_responsible_supervisor_id);

  if p_responsible_supervisor_id is not null then
    v_supervisor_id := p_responsible_supervisor_id;
  elsif v_supervisor_count = 1 then
    select profile.id
    into v_supervisor_id
    from public.profiles as profile
    where profile.is_active
      and profile.role = 'department_supervisor'::public.app_role
      and public.is_profile_department_member(profile.id, p_requested_department_id)
    limit 1;
  end if;

  if v_use_direct then
    if v_supervisor_count = 0 then
      raise exception using errcode = '22023', message = 'لا يوجد مشرف فعال للقسم المنفذ.';
    end if;
    if p_responsible_supervisor_id is null and v_supervisor_count > 1 then
      raise exception using errcode = '22023', message = 'اختر المشرف المستلم لأن القسم لديه أكثر من مشرف.';
    end if;
  elsif not exists (
    select 1 from public.profiles
    where is_active and role = 'management'::public.app_role
  ) then
    raise exception using errcode = '22023', message = 'لا توجد جهة إدارة فعالة لتوجيه المهمة.';
  end if;

  perform set_config('mirsad.task_routing_transition', 'allowed', true);
  insert into public.tasks (
    title, notes, department_id, requesting_department_id, executing_department_id,
    requested_executing_department_id, responsible_supervisor_id, execution_mode,
    goal_id, planned_date, due_date, priority, status, approval_status,
    routing_status, routing_submitted_at, routing_reviewed_at,
    routing_reviewed_by, created_by
  ) values (
    btrim(p_title), btrim(coalesce(p_notes, '')), p_department_id, p_department_id,
    p_requested_department_id, p_requested_department_id,
    case when v_use_direct then v_supervisor_id else null end,
    'supervisor', p_goal_id, p_planned_date, p_due_date, p_priority,
    'not_started', 'approved',
    case when v_use_direct then 'routed_external' else 'pending_management' end,
    now(), case when v_use_direct then now() else null end,
    case when v_use_direct then auth.uid() else null end,
    auth.uid()
  ) returning * into v_task;

  insert into public.task_routing_events (
    task_id, event_type, actor_id, requested_department_id, resolved_department_id, note
  ) values (
    v_task.id,
    case when v_use_direct then 'routed_external' else 'submitted' end,
    auth.uid(), p_requested_department_id,
    case when v_use_direct then p_requested_department_id else null end,
    case when v_use_direct then 'direct_policy' else null end
  );

  if v_use_direct then
    insert into public.task_assignees (task_id, profile_id)
    values (v_task.id, v_supervisor_id);
  end if;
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
  v_is_direct boolean;
begin
  select * into v_task from public.tasks where id = new.task_id;
  select name into v_department_name from public.departments
  where id = new.requested_department_id;
  v_is_direct := new.event_type = 'routed_external' and new.note = 'direct_policy';

  if new.event_type = 'submitted' then
    for v_recipient in
      select id from public.profiles
      where is_active and role = 'management'::public.app_role
    loop
      insert into public.notifications (
        notification_type, recipient_id, actor_id, task_id, title, message
      ) values (
        'task_routing_submitted', v_recipient, new.actor_id, new.task_id,
        'مهمة مشتركة بانتظار التوجيه',
        'طُلب إشراك قسم ' || coalesce(v_department_name, 'آخر') ||
        ' في مهمة «' || v_task.title || '».'
      );
    end loop;
  elsif new.event_type = 'routed_external' then
    if v_is_direct then
      if v_task.responsible_supervisor_id is distinct from new.actor_id then
        insert into public.notifications (
          notification_type, recipient_id, actor_id, task_id, title, message
        ) values (
          'task_routed_direct', v_task.responsible_supervisor_id, new.actor_id,
          new.task_id, 'مهمة واردة مباشرة من قسم آخر',
          'أُسندت إليك مهمة «' || v_task.title || '» مباشرة.'
        );
      end if;
      insert into public.notifications (
        notification_type, recipient_id, actor_id, task_id, title, message
      )
      select
        'task_routed_direct', profile.id, new.actor_id, new.task_id,
        'توجيه مباشر بين قسمين',
        'وُجهت مهمة «' || v_task.title || '» مباشرة إلى ' ||
          coalesce(v_department_name, 'القسم المنفذ') || '.'
      from public.profiles as profile
      where profile.is_active
        and profile.role = 'management'::public.app_role
        and profile.id <> new.actor_id;
    else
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
          'task_routed_external', v_task.responsible_supervisor_id, new.actor_id,
          new.task_id, 'مهمة واردة من قسم آخر',
          'أسندت الإدارة إليك مهمة «' || v_task.title || '».'
        );
      end if;
    end if;
  elsif new.event_type = 'returned_internal' then
    insert into public.notifications (
      notification_type, recipient_id, actor_id, task_id, title, message
    ) values (
      'task_returned_internal', v_task.created_by, new.actor_id, new.task_id,
      'أعيدت المهمة إلى قسمك',
      'أعادت الإدارة مهمة «' || v_task.title || '» للتنفيذ داخل قسمك. السبب: ' ||
      coalesce(new.note, 'راجع التفاصيل')
    );
  elsif new.event_type = 'activated_internal'
        and v_task.routing_reviewed_by is not null
        and v_task.routing_reviewed_by <> new.actor_id then
    insert into public.notifications (
      notification_type, recipient_id, actor_id, task_id, title, message
    ) values (
      'task_internal_activated', v_task.routing_reviewed_by, new.actor_id,
      new.task_id, 'بدأ تجهيز المهمة داخل قسمها',
      'جهّز المشرف مهمة «' || v_task.title || '» للتنفيذ الداخلي.'
    );
  end if;
  return new;
end;
$$;

revoke all on table public.task_messages from anon, authenticated;
revoke all on table public.task_message_mentions from anon, authenticated;
revoke all on table public.task_thread_reads from anon, authenticated;
grant select on table public.task_messages to authenticated;
grant select on table public.task_message_mentions to authenticated;
grant select on table public.task_thread_reads to authenticated;

revoke all on function public.is_task_conversation_participant(uuid, uuid) from public;
revoke all on function public.create_task_message(uuid, text, uuid[]) from public;
revoke all on function public.mark_task_thread_read(uuid) from public;
revoke all on function public.notify_task_completion() from public;
revoke all on function public.submit_cross_department_task(
  text, text, uuid, uuid, uuid, date, date, public.task_priority, uuid
) from public;
revoke all on function public.notify_task_routing_event() from public;

grant execute on function public.create_task_message(uuid, text, uuid[]) to authenticated;
grant execute on function public.mark_task_thread_read(uuid) to authenticated;
grant execute on function public.submit_cross_department_task(
  text, text, uuid, uuid, uuid, date, date, public.task_priority, uuid
) to authenticated;

commit;
