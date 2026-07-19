-- مِرصد: أساس دور الموظف، وعضويات الأقسام المتعددة، ونطاق الإسناد.
-- هذا الترحيل لا ينشئ حسابات موظفين، ولا يغيّر واجهات الإسناد.

begin;

-- إضافة الدور بشكل آمن لو أُعيد فحص الترحيل.
do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_enum as e
    join pg_catalog.pg_type as t on t.oid = e.enumtypid
    join pg_catalog.pg_namespace as n on n.oid = t.typnamespace
    where n.nspname = 'public'
      and t.typname = 'app_role'
      and e.enumlabel = 'employee'
  ) then
    alter type public.app_role add value 'employee';
  end if;
end;
$$;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_type as t
    join pg_catalog.pg_namespace as n on n.oid = t.typnamespace
    where n.nspname = 'public'
      and t.typname = 'assignee_visibility'
  ) then
    create type public.assignee_visibility as enum (
      'department_only',
      'all_active_users'
    );
  end if;
end;
$$;

alter table public.system_settings
  add column if not exists supervisor_assignee_visibility public.assignee_visibility
    not null default 'department_only';

comment on column public.system_settings.supervisor_assignee_visibility is
  'يحدد هل يرى مشرف القسم مسؤولي أقسامه فقط أو جميع المستخدمين النشطين عند الإسناد.';

-- profiles.department_id يبقى القسم الأساسي للتوافق مع النظام الحالي.
-- هذا الجدول يضيف العضويات الإضافية دون كسر البيانات السابقة.
create table if not exists public.profile_departments (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  department_id uuid not null references public.departments(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (profile_id, department_id)
);

create index if not exists profile_departments_profile_idx
  on public.profile_departments (profile_id);
create index if not exists profile_departments_department_idx
  on public.profile_departments (department_id);

-- تسجيل القسم الأساسي لجميع المستخدمين الحاليين.
insert into public.profile_departments (profile_id, department_id)
select p.id, p.department_id
from public.profiles as p
where p.department_id is not null
on conflict (profile_id, department_id) do nothing;

-- أي قسم أساسي جديد يصبح عضوية تلقائيًا. تغيير القسم الأساسي
-- لا يحذف القسم السابق، بل يبقى عضوية إضافية حتى يزيلها مدير النظام صراحةً.
create or replace function public.ensure_primary_department_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.department_id is not null then
    insert into public.profile_departments (profile_id, department_id)
    values (new.id, new.department_id)
    on conflict (profile_id, department_id) do nothing;
  end if;

  return new;
end;
$$;

drop trigger if exists profiles_ensure_primary_department_membership on public.profiles;
create trigger profiles_ensure_primary_department_membership
after insert or update of department_id on public.profiles
for each row execute function public.ensure_primary_department_membership();

-- الموظف والمشرف يحتاجان قسمًا أساسيًا. المقارنة نصية لتبقى آمنة
-- في نفس معاملة PostgreSQL التي تضيف قيمة employee إلى enum.
create or replace function public.validate_staff_primary_department()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.role::text in ('department_supervisor', 'employee')
     and new.department_id is null then
    raise exception using
      errcode = '23514',
      message = 'القسم الأساسي مطلوب للمشرف والموظف.';
  end if;

  return new;
end;
$$;

drop trigger if exists profiles_validate_staff_primary_department on public.profiles;
create trigger profiles_validate_staff_primary_department
before insert or update of role, department_id on public.profiles
for each row execute function public.validate_staff_primary_department();

-- مساعد آمن للمراحل اللاحقة: يحسب القسم الأساسي والعضويات الإضافية.
create or replace function public.is_profile_department_member(
  p_profile_id uuid,
  p_department_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles as p
    join public.departments as d
      on d.id = p_department_id
     and d.is_active
    where p.id = p_profile_id
      and p.is_active
      and (
        p.department_id = p_department_id
        or exists (
          select 1
          from public.profile_departments as pd
          where pd.profile_id = p_profile_id
            and pd.department_id = p_department_id
        )
      )
  )
$$;

alter table public.profile_departments enable row level security;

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
      and department_id = public.current_profile_department_id()
    )
  )
);

drop policy if exists profile_departments_admin_insert on public.profile_departments;
create policy profile_departments_admin_insert
on public.profile_departments
for insert
to authenticated
with check (public.is_admin());

drop policy if exists profile_departments_admin_update on public.profile_departments;
create policy profile_departments_admin_update
on public.profile_departments
for update
to authenticated
using (public.is_admin())
with check (public.is_admin());

drop policy if exists profile_departments_admin_delete on public.profile_departments;
create policy profile_departments_admin_delete
on public.profile_departments
for delete
to authenticated
using (public.is_admin());

revoke all on table public.profile_departments from anon, authenticated;
grant select, insert, update, delete on table public.profile_departments to authenticated;

revoke all on function public.ensure_primary_department_membership() from public;
revoke all on function public.validate_staff_primary_department() from public;
revoke all on function public.is_profile_department_member(uuid, uuid) from public;
grant execute on function public.is_profile_department_member(uuid, uuid) to authenticated;

commit;
