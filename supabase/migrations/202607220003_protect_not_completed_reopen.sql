-- مِرصد: إعادة فتح المهمة غير المنجزة متاحة للمشرف والإدارة فقط.

begin;

create or replace function public.protect_not_completed_reopen()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'not_completed'
     and new.status <> 'not_completed'
     and public.current_profile_role() = 'employee' then
    raise exception using
      errcode = '42501',
      message = 'إعادة فتح المهمة متاحة للمشرف أو مدير النظام فقط.';
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_protect_not_completed_reopen on public.tasks;
create trigger tasks_protect_not_completed_reopen
before update of status on public.tasks
for each row execute function public.protect_not_completed_reopen();

commit;
