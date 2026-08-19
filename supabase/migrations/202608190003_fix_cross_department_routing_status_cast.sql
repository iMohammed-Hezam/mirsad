-- يصلح إنشاء المهام المشتركة عندما تكون حالة التوجيه ناتجة من CASE.
-- PostgreSQL يستنتج فرعي CASE كنص ما لم نثبت نوع enum صراحة.

begin;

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
    case
      when v_use_direct then 'routed_external'::public.task_routing_status
      else 'pending_management'::public.task_routing_status
    end,
    now(), case when v_use_direct then now() else null end,
    case when v_use_direct then auth.uid() else null end,
    auth.uid()
  ) returning * into v_task;

  insert into public.task_routing_events (
    task_id, event_type, actor_id, requested_department_id, resolved_department_id, note
  ) values (
    v_task.id,
    case
      when v_use_direct then 'routed_external'::public.task_routing_event_type
      else 'submitted'::public.task_routing_event_type
    end,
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

revoke all on function public.submit_cross_department_task(
  text, text, uuid, uuid, uuid, date, date, public.task_priority, uuid
) from public;
grant execute on function public.submit_cross_department_task(
  text, text, uuid, uuid, uuid, date, date, public.task_priority, uuid
) to authenticated;

commit;
