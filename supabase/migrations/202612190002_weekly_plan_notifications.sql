begin;

alter type public.app_notification_type add value 'weekly_plan_submitted';
alter type public.app_notification_type add value 'weekly_plan_resubmitted';
alter type public.app_notification_type add value 'weekly_plan_returned';
alter type public.app_notification_type add value 'weekly_plan_approved';

alter table public.notifications
  add column weekly_revision_id uuid references public.weekly_plan_revisions(id) on delete cascade,
  drop constraint notifications_single_entity_check,
  add constraint notifications_single_entity_check check (
    num_nonnulls(goal_id, task_id, weekly_revision_id) = 1
    and (weekly_revision_id is not null) = (notification_type::text in
      ('weekly_plan_submitted','weekly_plan_resubmitted','weekly_plan_returned','weekly_plan_approved'))
    and (weekly_revision_id is null or task_message_id is null)
  );

create unique index notifications_weekly_event_recipient_idx
  on public.notifications(weekly_revision_id, notification_type, recipient_id)
  where weekly_revision_id is not null;

-- RLS on the destination also protects old inbox entries after membership changes.
create policy notifications_visible_destination on public.notifications as restrictive
  for select to authenticated using (
    (weekly_revision_id is null or exists
      (select 1 from public.weekly_plan_revisions r where r.id = weekly_revision_id))
    and (notification_type <> 'goal_approved' or (
      public.current_profile_role() not in ('hr','admin')
      and (public.current_profile_role() <> 'super_admin' or public.has_active_support_access())
      and exists (select 1 from public.goals g where g.id = goal_id and g.deleted_at is null)
    ))
  );

-- Existing goal event producers already select the creator and owner. Intersect
-- those recipients with the detail route and goals_read policy at delivery time.
create function private.guard_goal_approved_notification() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from public.profiles p join public.goals g on g.id = new.goal_id
    where p.id = new.recipient_id and p.is_active and g.deleted_at is null
      and p.role not in ('hr','admin')
      and (p.role <> 'super_admin' or public.has_active_support_access(p.id))
      and (p.role = 'management' or public.is_goal_approver(p.id)
        or (p.role = 'department_supervisor' and public.is_profile_department_member(p.id,g.department_id)))
  ) then return new; end if;
  return null;
end;
$$;
revoke all on function private.guard_goal_approved_notification() from public, anon, authenticated, service_role;
create trigger guard_goal_approved_notification before insert on public.notifications
  for each row when (new.notification_type = 'goal_approved')
  execute function private.guard_goal_approved_notification();

create function private.notify_weekly_plan_transition() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  plan public.weekly_plans;
  event public.app_notification_type;
  heading text;
  detail text;
begin
  select * into strict plan from public.weekly_plans where id = new.plan_id;
  detail := format('خطة قسم %s للأسبوع الذي يبدأ في %s.',
    (select name from public.departments where id = plan.department_id), plan.week_start);
  if old.submitted_at is null and new.submitted_at is not null then
    if new.revision_no = 1 then
      event := 'weekly_plan_submitted';
      heading := 'خطة أسبوعية بانتظار الاعتماد';
    else
      event := 'weekly_plan_resubmitted';
      heading := 'أُعيد رفع الخطة الأسبوعية للاعتماد';
    end if;
    insert into public.notifications(notification_type, recipient_id, actor_id, weekly_revision_id, title, message, created_at)
    select event, p.id, new.prepared_by, new.id, heading, detail, new.submitted_at
    from public.profiles p
    where p.role = 'management' and p.is_active
      and not exists (select 1 from public.weekly_plan_revisions r where r.plan_id = plan.id and r.prepared_by = p.id)
      and (not exists (select 1 from public.weekly_plan_objectives o where o.revision_id = new.id)
        or not (select goal_approval_enabled from public.system_settings where singleton)
        or public.is_goal_approver(p.id))
    on conflict (weekly_revision_id, notification_type, recipient_id) where weekly_revision_id is not null do nothing;
  elsif old.decision is null and new.decision is not null then
    if new.decision = 'returned' then
      event := 'weekly_plan_returned';
      heading := 'أُعيدت الخطة الأسبوعية للتعديل';
      detail := detail || ' سبب الإعادة: ' || new.review_note;
    else
      event := 'weekly_plan_approved';
      heading := 'اعتُمدت الخطة الأسبوعية';
    end if;
    insert into public.notifications(notification_type, recipient_id, actor_id, weekly_revision_id, title, message, created_at)
    select event, p.id, new.reviewed_by, new.id, heading, detail, new.reviewed_at
    from public.weekly_plan_supervisors s join public.profiles p on p.id = s.supervisor_id
    where s.department_id = plan.department_id and p.role = 'department_supervisor'
      and public.is_profile_department_member(p.id,plan.department_id) and p.id <> new.reviewed_by
    on conflict (weekly_revision_id, notification_type, recipient_id) where weekly_revision_id is not null do nothing;
  end if;
  return new;
end;
$$;
revoke all on function private.notify_weekly_plan_transition() from public, anon, authenticated, service_role;
create trigger notify_weekly_plan_transition after update of submitted_at, decision on public.weekly_plan_revisions
  for each row when (old.submitted_at is distinct from new.submitted_at or old.decision is distinct from new.decision)
  execute function private.notify_weekly_plan_transition();

commit;
