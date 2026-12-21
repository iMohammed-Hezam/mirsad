-- Dashboard membership is independent of permission to manage season content.
create or replace function public.is_season_audience_member(p_season_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select from public.seasons s
    join public.profiles p on p.id = auth.uid() and p.is_active
    where s.id = p_season_id and s.status = 'published'
      and exists (select from public.system_settings cfg where cfg.singleton and cfg.seasons_enabled)
      and (
        p.role = 'management' or (p.role = 'department_supervisor' and exists (
          select from public.season_supervisor_departments d where d.season_id = s.id
            and public.is_profile_department_member(p.id, d.department_id)
        )) or (p.role = 'employee' and exists (
          select from public.season_employee_targets e where e.season_id = s.id and e.employee_id = p.id
        ))
      )
  )
$$;
