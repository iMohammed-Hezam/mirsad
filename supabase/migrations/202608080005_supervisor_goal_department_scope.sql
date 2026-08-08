-- مِرصد: تجعل قراءة/إنشاء/تعديل الأهداف للمشرف ضمن جميع أقسام عضويته.
-- هذا الترحيل مخصص للتطبيق لاحقًا على Staging بعد الاعتماد، ولم يُطبّق تلقائيًا.

begin;

create or replace function public.can_read_goal_department(p_department_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    public.is_active_user()
    and (
      public.current_profile_role() in ('admin', 'management')
      or (
        public.current_profile_role() = 'department_supervisor'
        and public.is_profile_department_member(auth.uid(), p_department_id)
      )
    ),
    false
  )
$$;

create or replace function public.can_write_goal_department(p_department_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    public.is_active_user()
    and (
      public.current_profile_role() = 'admin'
      or (
        public.current_profile_role() = 'department_supervisor'
        and public.is_profile_department_member(auth.uid(), p_department_id)
      )
    ),
    false
  )
$$;

create or replace function public.profiles_share_active_department(
  p_viewer_id uuid,
  p_candidate_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profile_departments as viewer_department
    join public.profile_departments as candidate_department
      on candidate_department.department_id = viewer_department.department_id
    join public.departments as department
      on department.id = viewer_department.department_id
     and department.is_active
    where viewer_department.profile_id = p_viewer_id
      and candidate_department.profile_id = p_candidate_id
  )
$$;

drop policy if exists goal_approval_events_read on public.goal_approval_events;
create policy goal_approval_events_read
on public.goal_approval_events for select to authenticated
using (
  public.is_active_user()
  and exists (
    select 1 from public.goals as goal
    where goal.id = goal_id
      and (
        public.can_read_goal_department(goal.department_id)
        or public.is_goal_approver(auth.uid())
      )
      and (goal.deleted_at is null or public.is_admin())
  )
);

drop policy if exists goals_read on public.goals;
create policy goals_read
on public.goals for select to authenticated
using (
  (
    public.can_read_goal_department(department_id)
    or public.is_goal_approver(auth.uid())
  )
  and (deleted_at is null or public.is_admin())
);

drop policy if exists goals_insert on public.goals;
create policy goals_insert
on public.goals for insert to authenticated
with check (
  public.can_write_goal_department(department_id)
  and (
    public.is_admin()
    or (status <> 'archived' and archived_at is null and deleted_at is null)
  )
  and (public.is_admin() or created_by = auth.uid())
);

drop policy if exists goals_update on public.goals;
create policy goals_update
on public.goals for update to authenticated
using (
  public.can_write_goal_department(department_id)
  and (
    public.is_admin()
    or (status <> 'archived' and archived_at is null and deleted_at is null)
  )
)
with check (public.can_write_goal_department(department_id));

drop policy if exists goals_delete on public.goals;
create policy goals_delete
on public.goals for delete to authenticated
using (public.is_admin());

-- يظل المشرف قادرًا على رؤية بقية المشرفين للإسناد البيني، ويرى موظفي
-- أي قسم من أقسام عضويته بدل قصرهم على القسم الأساسي فقط.
drop policy if exists profiles_read on public.profiles;
create policy profiles_read
on public.profiles for select to authenticated
using (
  public.is_active_user()
  and (
    public.current_profile_role() in ('admin', 'management')
    or id = auth.uid()
    or public.is_goal_approver(auth.uid())
    or public.can_executor_read_task_profile(id)
    or exists (
      select 1
      from public.goal_approval_events as approval_event
      join public.goals as approval_goal on approval_goal.id = approval_event.goal_id
      where approval_event.actor_id = profiles.id
        and public.can_read_goal_department(approval_goal.department_id)
        and approval_goal.deleted_at is null
    )
    or (
      public.current_profile_role() = 'department_supervisor'
      and is_active
      and (
        role = 'department_supervisor'
        or (
          role = 'employee'
          and (
            public.current_supervisor_assignee_visibility() = 'all_active_users'
            or public.profiles_share_active_department(auth.uid(), id)
          )
        )
      )
    )
  )
);

create or replace function public.submit_goal_for_approval(p_goal_id uuid)
returns setof public.goals
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_goal public.goals%rowtype;
  v_enabled boolean := true;
begin
  if not public.is_active_user() then
    raise exception using errcode = '42501', message = 'الحساب غير فعال.';
  end if;
  select * into v_goal from public.goals where id = p_goal_id and deleted_at is null for update;
  if not found or not public.can_write_goal_department(v_goal.department_id) then
    raise exception using errcode = '42501', message = 'ليس لديك صلاحية إرسال هذا الهدف.';
  end if;
  if v_goal.approval_status not in ('draft', 'changes_requested') then
    raise exception using errcode = '23514', message = 'لا يمكن إرسال الهدف من حالته الحالية.';
  end if;
  select goal_approval_enabled into v_enabled from public.system_settings where singleton limit 1;
  perform pg_catalog.set_config('mirsad.goal_approval_transition', 'allowed', true);
  update public.goals
  set
    approval_status = case when coalesce(v_enabled, true) then 'pending'::public.goal_approval_status else 'approved'::public.goal_approval_status end,
    submitted_at = now(),
    submitted_by = auth.uid(),
    approved_at = case when coalesce(v_enabled, true) then null else now() end,
    approved_by = case when coalesce(v_enabled, true) then null else auth.uid() end,
    approval_note = null
  where id = p_goal_id;
  return query select * from public.goals where id = p_goal_id;
end;
$$;

revoke all on function public.can_read_goal_department(uuid) from public;
revoke all on function public.can_write_goal_department(uuid) from public;
revoke all on function public.profiles_share_active_department(uuid, uuid) from public;
revoke all on function public.submit_goal_for_approval(uuid) from public;
grant execute on function public.can_read_goal_department(uuid) to authenticated;
grant execute on function public.can_write_goal_department(uuid) to authenticated;
grant execute on function public.profiles_share_active_department(uuid, uuid) to authenticated;
grant execute on function public.submit_goal_for_approval(uuid) to authenticated;

commit;
