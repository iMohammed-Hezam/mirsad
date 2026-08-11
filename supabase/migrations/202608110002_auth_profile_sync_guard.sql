-- يسمح لمشغل Supabase Auth بمزامنة البريد وآخر تسجيل دخول فقط.
-- يظل أي تعديل آخر على الملف خاضعًا لصلاحيات أدوار التطبيق.

begin;

create or replace function public.protect_profile_role_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_role public.app_role;
begin
  if auth.role() = 'service_role' then return new; end if;

  -- يحدث هذا المسار داخل trigger المزامنة القادم من auth.users أثناء
  -- تسجيل الدخول أو تغيير البريد، وليس من تحديث مباشر لجدول profiles.
  if auth.uid() is null
     and pg_trigger_depth() > 1
     and new.id is not distinct from old.id
     and new.full_name is not distinct from old.full_name
     and new.username is not distinct from old.username
     and new.role is not distinct from old.role
     and new.department_id is not distinct from old.department_id
     and new.is_active is not distinct from old.is_active
     and new.created_at is not distinct from old.created_at
     and new.job_title is not distinct from old.job_title
     and new.avatar_url is not distinct from old.avatar_url
     and new.task_timer_enabled is not distinct from old.task_timer_enabled then
    return new;
  end if;

  v_actor_role := public.current_profile_role();

  if v_actor_role = 'super_admin'::public.app_role then
    if old.role = 'super_admin'::public.app_role
       and old.is_active
       and (new.role <> 'super_admin'::public.app_role or not new.is_active)
       and not exists (
         select 1 from public.profiles as other
         where other.id <> old.id
           and other.role = 'super_admin'::public.app_role
           and other.is_active
       ) then
      raise exception using errcode = '23514', message = 'يجب أن يبقى مدير منصة واحد نشط على الأقل.';
    end if;
    return new;
  end if;

  if v_actor_role = 'admin'::public.app_role then
    if old.role not in ('management'::public.app_role, 'department_supervisor'::public.app_role, 'employee'::public.app_role)
       or new.role not in ('management'::public.app_role, 'department_supervisor'::public.app_role, 'employee'::public.app_role) then
      raise exception using errcode = '42501', message = 'مسؤول المستخدمين لا يدير الحسابات الإدارية الحساسة.';
    end if;
    return new;
  end if;

  if v_actor_role = 'hr'::public.app_role then
    if old.role not in ('management'::public.app_role, 'department_supervisor'::public.app_role, 'employee'::public.app_role)
       or new.role is distinct from old.role
       or new.id is distinct from old.id
       or new.email is distinct from old.email
       or new.username is distinct from old.username
       or new.is_active is distinct from old.is_active
       or new.last_login_at is distinct from old.last_login_at
       or new.created_at is distinct from old.created_at
       or new.task_timer_enabled is distinct from old.task_timer_enabled
       or new.avatar_url is distinct from old.avatar_url then
      raise exception using errcode = '42501', message = 'الموارد البشرية تعدّل البيانات الوظيفية فقط.';
    end if;
    return new;
  end if;

  raise exception using errcode = '42501', message = 'ليس لديك صلاحية تعديل هذا الحساب.';
end;
$$;

commit;
