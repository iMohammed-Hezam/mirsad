-- The existing singleton's INSERT/UPDATE policies already require an active super_admin.
alter table public.system_settings
  add column seasons_enabled boolean not null default false;

create table public.season_manager_roles (
  role public.app_role primary key check (role <> 'super_admin')
);
create table public.season_manager_users (
  profile_id uuid primary key references public.profiles(id) on delete cascade
);

alter table public.season_manager_roles enable row level security;
alter table public.season_manager_users enable row level security;

create policy season_manager_roles_settings_read on public.season_manager_roles
  for select to authenticated using ((select public.is_super_admin()));
create policy season_manager_users_settings_read on public.season_manager_users
  for select to authenticated using ((select public.is_super_admin()));

revoke all on public.season_manager_roles, public.season_manager_users
  from public, anon, authenticated, service_role;
grant select on public.season_manager_roles, public.season_manager_users to authenticated;

create function public.get_season_settings()
returns table (seasons_enabled boolean, manager_roles public.app_role[], manager_user_ids uuid[])
language plpgsql stable security invoker set search_path = ''
as $$
begin
  if not public.is_super_admin() then
    raise exception 'Platform administrator required' using errcode = '42501';
  end if;
  return query
    select s.seasons_enabled,
      array(select r.role from public.season_manager_roles r order by r.role),
      array(select u.profile_id from public.season_manager_users u order by u.profile_id)
    from public.system_settings s where s.singleton;
end
$$;

create function public.save_season_settings(
  p_enabled boolean, p_manager_roles public.app_role[], p_manager_user_ids uuid[]
) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_super_admin() then
    raise exception 'Platform administrator required' using errcode = '42501';
  end if;
  if p_enabled is null or p_manager_roles is null or p_manager_user_ids is null then
    raise exception 'Enabled state and both grant lists are required' using errcode = '22023';
  end if;
  -- Serialize complete replacements, including edits made while Seasons is off.
  update public.system_settings set seasons_enabled = p_enabled where singleton;
  if not found then
    raise exception 'Platform settings row missing' using errcode = 'P0002';
  end if;
  delete from public.season_manager_roles where not (role = any(p_manager_roles));
  delete from public.season_manager_users where not (profile_id = any(p_manager_user_ids));
  insert into public.season_manager_roles(role)
    select unnest(p_manager_roles) on conflict (role) do nothing;
  insert into public.season_manager_users(profile_id)
    select unnest(p_manager_user_ids) on conflict (profile_id) do nothing;
end
$$;

-- Look up only the calling profile's capability without exposing the grant lists.
create or replace function public.can_manage_seasons() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.system_settings s
    join public.profiles p on p.id = auth.uid() and p.is_active
    where s.singleton and s.seasons_enabled and (
      p.role = 'super_admin'
      or exists (select from public.season_manager_roles r where r.role = p.role)
      or exists (select from public.season_manager_users u where u.profile_id = p.id)
    )
  )
$$;

-- Coordinate content mutations with activation and grant changes. The row lock
-- is shared by writers and remains held until their transaction finishes.
create function public.guard_season_content_write() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.system_settings where singleton for share;
  if not public.can_manage_seasons() then
    raise exception 'Season management permission required' using errcode = '42501';
  end if;
  return null;
end
$$;

revoke all on function public.guard_season_content_write() from public, anon, authenticated, service_role;
create trigger seasons_check_write before insert or update on public.seasons
  for each statement execute function public.guard_season_content_write();
create trigger stores_check_write before insert or update on public.stores
  for each statement execute function public.guard_season_content_write();

create function public.is_season_audience_member(p_season_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select from public.seasons s
    join public.profiles p on p.id = auth.uid() and p.is_active
    where s.id = p_season_id and s.status = 'published'
      and exists (select from public.system_settings cfg where cfg.singleton and cfg.seasons_enabled)
      and (
        (p.role = 'department_supervisor' and exists (
          select from public.season_supervisor_departments d where d.season_id = s.id
            and public.is_profile_department_member(p.id, d.department_id)
        )) or (p.role = 'employee' and exists (
          select from public.season_employee_targets e where e.season_id = s.id and e.employee_id = p.id
        ))
      )
  )
$$;

create or replace function public.can_read_season(p_season_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select case when public.can_manage_seasons() then
    exists (select from public.seasons s where s.id = p_season_id)
  else public.is_season_audience_member(p_season_id) end
$$;

-- Evaluate the session-wide capability once per scan. The policy already has
-- the current row, so managers do not need an additional lookup by season ID.
alter policy seasons_read on public.seasons using (
  (select public.can_manage_seasons()) or public.is_season_audience_member(id)
);

-- A manager can edit all records, but delegation does not put them in the carousel.
create view public.season_audience_feed with (security_invoker = true) as
  select s.* from public.seasons s where public.is_season_audience_member(s.id);

revoke all on public.season_audience_feed from public, anon, authenticated, service_role;
grant select on public.season_audience_feed to authenticated;
revoke all on function public.get_season_settings(),
  public.save_season_settings(boolean, public.app_role[], uuid[]), public.is_season_audience_member(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_season_settings(),
  public.save_season_settings(boolean, public.app_role[], uuid[]), public.is_season_audience_member(uuid)
  to authenticated;
