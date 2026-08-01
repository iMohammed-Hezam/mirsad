-- مِرصد: يحدد مدير النظام هل القسم يعمل بمشرف واحد أو يسمح بعدة مشرفين.
-- عند وجود مشرف فعال واحد تختاره الواجهة تلقائيًا، وعند التعدد لا يقبل
-- الخادم الإسناد إلا إذا كان القسم مضبوطًا على نمط المشرفين المتعددين.

begin;

do $$
begin
  if not exists (select 1 from pg_type where typname = 'department_supervision_mode') then
    create type public.department_supervision_mode as enum ('single', 'multiple');
  end if;
end
$$;

alter table public.departments
  add column if not exists supervision_mode public.department_supervision_mode
  not null default 'single';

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

  select department.supervision_mode
    into department_mode
  from public.departments as department
  where department.id = new.executing_department_id
    and department.is_active;

  if department_mode is null then
    raise exception using
      errcode = '23514',
      message = 'القسم المنفذ غير موجود أو معطل.';
  end if;

  select count(*)
    into active_supervisors
  from public.profiles as profile
  where profile.is_active
    and profile.role = 'department_supervisor'
    and public.is_profile_department_member(profile.id, new.executing_department_id);

  if active_supervisors = 0 then
    raise exception using
      errcode = '23514',
      message = 'لا يوجد مشرف فعال للقسم المنفذ.';
  end if;

  if department_mode = 'single' and active_supervisors <> 1 then
    raise exception using
      errcode = '23514',
      message = 'القسم مضبوط على مشرف واحد بينما يوجد أكثر من مشرف فعال.';
  end if;

  if not exists (
    select 1
    from public.profiles as profile
    where profile.id = new.responsible_supervisor_id
      and profile.is_active
      and profile.role = 'department_supervisor'
      and public.is_profile_department_member(profile.id, new.executing_department_id)
  ) then
    raise exception using
      errcode = '23514',
      message = 'المشرف المستلم غير فعال أو لا ينتمي إلى القسم المنفذ.';
  end if;

  return new;
end
$$;

drop trigger if exists tasks_validate_department_supervision on public.tasks;
create trigger tasks_validate_department_supervision
before insert or update of executing_department_id, responsible_supervisor_id, execution_mode
on public.tasks
for each row execute function public.validate_task_department_supervision();

revoke all on function public.validate_task_department_supervision() from public;

commit;
