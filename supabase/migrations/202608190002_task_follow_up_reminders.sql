-- تذكير الموظفين بالمهام المتوقفة مع إشعار وسجل زمني.
-- ملف تجهيز فقط: لا يطبق تلقائيًا على أي بيئة.

do $$
begin
  if not exists (
    select 1
    from pg_enum as enum_value
    join pg_type as enum_type on enum_type.oid = enum_value.enumtypid
    join pg_namespace as namespace on namespace.oid = enum_type.typnamespace
    where namespace.nspname = 'public'
      and enum_type.typname = 'app_notification_type'
      and enum_value.enumlabel = 'task_reminder'
  ) then
    alter type public.app_notification_type add value 'task_reminder';
  end if;

  if not exists (
    select 1
    from pg_enum as enum_value
    join pg_type as enum_type on enum_type.oid = enum_value.enumtypid
    join pg_namespace as namespace on namespace.oid = enum_type.typnamespace
    where namespace.nspname = 'public'
      and enum_type.typname = 'task_activity_event_type'
      and enum_value.enumlabel = 'reminder_sent'
  ) then
    alter type public.task_activity_event_type add value 'reminder_sent';
  end if;
end
$$;

create or replace function public.send_task_reminder(
  p_task_id uuid,
  p_message text
)
returns setof public.task_activity_events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.tasks%rowtype;
  v_recipient record;
  v_event public.task_activity_events%rowtype;
  v_message text := btrim(coalesce(p_message, ''));
begin
  select * into v_task
  from public.tasks
  where id = p_task_id;

  if not public.is_active_user()
     or public.current_profile_role() <> 'department_supervisor'::public.app_role
     or v_task.id is null
     or v_task.deleted_at is not null
     or v_task.archived_at is not null
     or v_task.approval_status <> 'approved'
     or v_task.status in ('completed', 'not_completed', 'cancelled')
     or v_task.routing_status in ('pending_management', 'returned_internal')
     or not (
       v_task.responsible_supervisor_id = auth.uid()
       or public.is_profile_department_member(auth.uid(), v_task.department_id)
       or public.is_profile_department_member(auth.uid(), v_task.requesting_department_id)
       or public.is_profile_department_member(auth.uid(), v_task.executing_department_id)
     ) then
    raise exception using errcode = '42501', message = 'لا تملك صلاحية إرسال تنبيه لهذه المهمة.';
  end if;

  if char_length(v_message) not between 3 and 500 then
    raise exception using errcode = '22023', message = 'رسالة التنبيه يجب أن تكون بين 3 و500 حرف.';
  end if;

  if exists (
    select 1
    from public.task_activity_events as event
    where event.task_id = p_task_id
      and event.event_type = 'reminder_sent'::public.task_activity_event_type
      and event.occurred_at > now() - interval '2 hours'
  ) then
    raise exception using errcode = '22023', message = 'أُرسل تنبيه لهذه المهمة مؤخرًا. يمكنك الإرسال مجددًا بعد ساعتين.';
  end if;

  if not exists (
    select 1
    from public.task_assignees as assignee
    join public.profiles as profile on profile.id = assignee.profile_id
    where assignee.task_id = p_task_id
      and profile.is_active
      and profile.role = 'employee'::public.app_role
  ) then
    raise exception using errcode = '22023', message = 'لا يوجد موظف فعال مسند إليه هذه المهمة.';
  end if;

  for v_recipient in
    select distinct profile.id, profile.full_name
    from public.task_assignees as assignee
    join public.profiles as profile on profile.id = assignee.profile_id
    where assignee.task_id = p_task_id
      and profile.is_active
      and profile.role = 'employee'::public.app_role
  loop
    insert into public.task_activity_events (
      task_id, event_type, actor_id, subject_profile_id, occurred_at, metadata
    ) values (
      p_task_id,
      'reminder_sent'::public.task_activity_event_type,
      auth.uid(),
      v_recipient.id,
      now(),
      jsonb_build_object('message', v_message)
    )
    returning * into v_event;

    insert into public.notifications (
      notification_type, recipient_id, actor_id, task_id, title, message
    ) values (
      'task_reminder'::public.app_notification_type,
      v_recipient.id,
      auth.uid(),
      p_task_id,
      'تنبيه لمتابعة المهمة',
      v_message
    );

    return next v_event;
  end loop;
end;
$$;

revoke all on function public.send_task_reminder(uuid, text) from public;
grant execute on function public.send_task_reminder(uuid, text) to authenticated;
