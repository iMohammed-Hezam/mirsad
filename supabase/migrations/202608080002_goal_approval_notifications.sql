-- إشعارات اعتماد الأهداف داخل التطبيق.
-- لا يطبق هذا الملف تلقائيًا، ويجب تشغيله على mirsad-staging بعد ملف دورة الاعتماد فقط.

begin;

do $$
begin
  if not exists (select 1 from pg_type where typname = 'app_notification_type') then
    create type public.app_notification_type as enum (
      'goal_approval_submitted',
      'goal_approval_resubmitted',
      'goal_approved',
      'goal_changes_requested',
      'goal_rejected'
    );
  end if;
end
$$;

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  notification_type public.app_notification_type not null,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  goal_id uuid not null references public.goals(id) on delete cascade,
  title text not null check (char_length(btrim(title)) > 0),
  message text not null check (char_length(btrim(message)) > 0),
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists notifications_recipient_unread_created_idx
  on public.notifications (recipient_id, read_at, created_at desc);
create index if not exists notifications_goal_created_idx
  on public.notifications (goal_id, created_at desc);

alter table public.notifications enable row level security;

drop policy if exists notifications_read_own on public.notifications;
create policy notifications_read_own
on public.notifications for select to authenticated
using (public.is_active_user() and recipient_id = auth.uid());

drop policy if exists notifications_update_own on public.notifications;
create policy notifications_update_own
on public.notifications for update to authenticated
using (public.is_active_user() and recipient_id = auth.uid())
with check (public.is_active_user() and recipient_id = auth.uid());

create or replace function public.notify_goal_approval_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_goal public.goals%rowtype;
  v_actor_name text := 'جهة الاعتماد';
  v_type public.app_notification_type;
  v_title text;
  v_message text;
  v_resubmitted boolean := false;
begin
  if new.event_type = 'withdrawn' then return new; end if;

  select * into v_goal from public.goals where id = new.goal_id;
  if not found then return new; end if;

  select coalesce(nullif(btrim(profile.full_name), ''), 'جهة الاعتماد')
  into v_actor_name
  from public.profiles as profile
  where profile.id = new.actor_id;
  v_actor_name := coalesce(v_actor_name, 'جهة الاعتماد');

  if new.event_type = 'submitted' then
    select exists (
      select 1
      from public.goal_approval_events as previous
      where previous.goal_id = new.goal_id
        and previous.id <> new.id
        and previous.event_type = 'changes_requested'
        and previous.created_at <= new.created_at
    ) into v_resubmitted;

    v_type := case
      when v_resubmitted then 'goal_approval_resubmitted'::public.app_notification_type
      else 'goal_approval_submitted'::public.app_notification_type
    end;
    v_title := case when v_resubmitted
      then 'أُعيد إرسال هدف للاعتماد'
      else 'هدف جديد بانتظار اعتمادك'
    end;
    v_message := case when v_resubmitted
      then format('عدّل %s هدف «%s» وأعاده للمراجعة.', v_actor_name, v_goal.title)
      else format('أرسل %s هدف «%s» للمراجعة.', v_actor_name, v_goal.title)
    end;

    insert into public.notifications (
      notification_type, recipient_id, actor_id, goal_id, title, message, created_at
    )
    select
      v_type, profile.id, new.actor_id, new.goal_id, v_title, v_message, new.created_at
    from public.profiles as profile
    cross join public.system_settings as settings
    where settings.singleton
      and profile.is_active
      and profile.id <> new.actor_id
      and (
        profile.role = 'admin'
        or (
          settings.goal_approval_enabled
          and (
            (
              settings.goal_approver_mode in ('management', 'management_and_specific')
              and profile.role = 'management'
            )
            or (
              settings.goal_approver_mode in ('specific_users', 'management_and_specific')
              and exists (
                select 1 from public.goal_approvers as approver
                where approver.profile_id = profile.id
              )
            )
          )
        )
      );
    return new;
  end if;

  v_type := case new.event_type
    when 'approved' then 'goal_approved'::public.app_notification_type
    when 'changes_requested' then 'goal_changes_requested'::public.app_notification_type
    when 'rejected' then 'goal_rejected'::public.app_notification_type
    else null
  end;
  if v_type is null then return new; end if;

  v_title := case new.event_type
    when 'approved' then 'تم اعتماد الهدف'
    when 'changes_requested' then 'هدف يحتاج إلى تعديل'
    when 'rejected' then 'تم رفض الهدف'
  end;
  v_message := case new.event_type
    when 'approved' then
      format('اعتمد %s هدف «%s»، ويمكن الآن بدء العمل وربط المهام.', v_actor_name, v_goal.title)
    when 'changes_requested' then
      format(
        'أعاد %s هدف «%s» للتعديل%s',
        v_actor_name,
        v_goal.title,
        case when nullif(btrim(coalesce(new.note, '')), '') is null
          then '.' else format(': %s', btrim(new.note)) end
      )
    when 'rejected' then
      format(
        'رفض %s هدف «%s»%s',
        v_actor_name,
        v_goal.title,
        case when nullif(btrim(coalesce(new.note, '')), '') is null
          then '.' else format(': %s', btrim(new.note)) end
      )
  end;

  insert into public.notifications (
    notification_type, recipient_id, actor_id, goal_id, title, message, created_at
  )
  select
    v_type, recipient.id, new.actor_id, new.goal_id, v_title, v_message, new.created_at
  from (
    select distinct candidate.id
    from (
      values (v_goal.created_by), (v_goal.owner_id)
    ) as ids(profile_id)
    join public.profiles as candidate on candidate.id = ids.profile_id
    where candidate.is_active and candidate.id <> new.actor_id
  ) as recipient;

  return new;
end;
$$;

drop trigger if exists goal_approval_events_notify on public.goal_approval_events;
create trigger goal_approval_events_notify
after insert on public.goal_approval_events
for each row execute function public.notify_goal_approval_event();

revoke all on table public.notifications from anon, authenticated;
grant select on table public.notifications to authenticated;
grant update (read_at) on table public.notifications to authenticated;

commit;
