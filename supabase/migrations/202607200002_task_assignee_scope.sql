-- مِرصد: نطاق إسناد المهام للموظفين والمشرفين مع فرضه داخل قاعدة البيانات.
-- القيمة الافتراضية الآمنة هي department_only، ويمكن للمدير تغييرها من الإعدادات.

begin;

create or replace function public.current_supervisor_assignee_visibility()
returns public.assignee_visibility
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select s.supervisor_assignee_visibility
      from public.system_settings as s
      where s.singleton
      limit 1
    ),
    'department_only'::public.assignee_visibility
  )
$$;

-- مدير النظام يستطيع الإسناد إلى أي موظف أو مشرف نشط. مشرف القسم يتبع
-- الإعداد العام: عضوية قسم المهمة فقط أو جميع المستخدمين التشغيليين النشطين.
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
    from public.tasks as t
    join public.profiles as p
      on p.id = p_profile_id
     and p.is_active
     and p.role in ('department_supervisor', 'employee')
    where t.id = p_task_id
      and t.deleted_at is null
      and t.archived_at is null
      and (
        public.is_admin()
        or (
          public.current_profile_role() = 'department_supervisor'
          and (
            public.current_supervisor_assignee_visibility() = 'all_active_users'
            or public.is_profile_department_member(p_profile_id, t.department_id)
          )
        )
      )
  )
$$;

create or replace function public.validate_task_assignee_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce(
    public.is_valid_task_assignee(new.task_id, new.profile_id),
    false
  ) then
    raise exception using
      errcode = '23514',
      message = 'المستخدم غير فعال أو خارج نطاق إسناد المهام المسموح.';
  end if;

  return new;
end;
$$;

-- يقرأ المشرف ملفات المستخدمين اللازمة لقائمة الإسناد فقط وفق الإعداد.
drop policy if exists profiles_read on public.profiles;
create policy profiles_read
on public.profiles
for select
to authenticated
using (
  public.is_active_user()
  and (
    public.current_profile_role() in ('admin', 'management')
    or id = auth.uid()
    or (
      public.current_profile_role() = 'department_supervisor'
      and is_active
      and role in ('department_supervisor', 'employee')
      and (
        public.current_supervisor_assignee_visibility() = 'all_active_users'
        or public.is_profile_department_member(
          id,
          public.current_profile_department_id()
        )
      )
    )
  )
);

-- عند تفعيل جميع المستخدمين، يحتاج المشرف عضوياتهم لعرض النطاق بصورة صحيحة.
drop policy if exists profile_departments_read on public.profile_departments;
create policy profile_departments_read
on public.profile_departments
for select
to authenticated
using (
  public.is_active_user()
  and (
    public.current_profile_role() in ('admin', 'management')
    or profile_id = auth.uid()
    or (
      public.current_profile_role() = 'department_supervisor'
      and (
        department_id = public.current_profile_department_id()
        or (
          public.current_supervisor_assignee_visibility() = 'all_active_users'
          and exists (
            select 1
            from public.profiles as p
            where p.id = profile_departments.profile_id
              and p.is_active
              and p.role in ('department_supervisor', 'employee')
          )
        )
      )
    )
  )
);

revoke all on function public.current_supervisor_assignee_visibility() from public;
grant execute on function public.current_supervisor_assignee_visibility() to authenticated;

commit;
