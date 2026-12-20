begin;

create table public.stores (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null check (length(btrim(name)) > 0),
  is_active boolean not null default true
);

-- Gregorian annual dates anchor the first occurrence. Hijri dates are supplied
-- as local civil dates for each individual Hijri year, never calculated.
create table public.seasons (
  id uuid primary key,
  title text not null check (length(btrim(title)) > 0),
  description text not null default '',
  status text not null check (status in ('draft', 'published', 'archived')),
  recurrence text not null check (recurrence in ('once', 'gregorian_annual', 'hijri_manual')),
  starts_on date,
  ends_on date,
  timezone text not null default 'Asia/Riyadh' check (timezone = 'Asia/Riyadh'),
  version bigint not null default 1 check (version > 0),
  created_by uuid not null references public.profiles(id),
  updated_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, recurrence),
  check (case when recurrence = 'hijri_manual'
              then starts_on is null and ends_on is null
              else starts_on is not null and isfinite(starts_on)
                and (ends_on is null or (isfinite(ends_on) and ends_on >= starts_on))
         end),
  check (recurrence <> 'gregorian_annual' or ends_on < starts_on + interval '1 year')
);
create index seasons_published_date_idx on public.seasons (starts_on, id) where status = 'published';

create table public.season_hijri_dates (
  season_id uuid not null,
  recurrence text not null default 'hijri_manual' check (recurrence = 'hijri_manual'),
  hijri_year integer not null check (hijri_year > 0),
  starts_on date not null check (isfinite(starts_on)),
  ends_on date check (isfinite(ends_on) and ends_on >= starts_on),
  primary key (season_id, hijri_year),
  unique (season_id, starts_on),
  foreign key (season_id, recurrence) references public.seasons(id, recurrence) on delete cascade
);
create index season_hijri_dates_start_idx on public.season_hijri_dates (starts_on, season_id);

create table public.season_stores (
  season_id uuid not null references public.seasons(id) on delete cascade,
  store_id uuid not null references public.stores(id),
  primary key (season_id, store_id)
);
create index season_stores_store_idx on public.season_stores (store_id, season_id);

create table public.season_supervisor_departments (
  season_id uuid not null references public.seasons(id) on delete cascade,
  department_id uuid not null references public.departments(id),
  primary key (season_id, department_id)
);
create index season_supervisor_departments_department_idx
  on public.season_supervisor_departments (department_id, season_id);

create table public.season_employee_targets (
  season_id uuid not null references public.seasons(id) on delete cascade,
  employee_id uuid not null references public.profiles(id) on delete cascade,
  primary key (season_id, employee_id)
);
create index season_employee_targets_employee_idx on public.season_employee_targets (employee_id, season_id);

-- Configuration only. Each enabled rule is an in-app reminder relative to
-- an occurrence start, at notify_at in the season's Asia/Riyadh time zone.
create table public.season_notification_rules (
  season_id uuid not null references public.seasons(id) on delete cascade,
  days_before integer not null check (days_before >= 0),
  notify_at time not null check (notify_at < time '24:00'),
  enabled boolean not null,
  primary key (season_id, days_before, notify_at)
);

-- Explicit workspace capability, independent of user administration and goal permissions.
create function public.can_manage_seasons() returns boolean
language sql stable security invoker set search_path = ''
as $$
  select coalesce(public.is_active_user() and (
    public.current_profile_role() in ('management', 'admin') or public.has_active_support_access()
  ), false)
$$;

-- Match the public can_read_task contract: a direct call answers only
-- whether this caller can select this season. Missing and hidden IDs both
-- return false. The table owner's read avoids recursion through seasons_read.
create function public.can_read_season(p_season_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.seasons s
    where s.id = p_season_id and (
      public.can_manage_seasons() or (
        s.status = 'published' and public.is_active_user() and
        case public.current_profile_role()
          when 'department_supervisor' then exists (
            select 1 from public.season_supervisor_departments d
            where d.season_id = s.id and public.is_profile_department_member(auth.uid(), d.department_id)
          )
          when 'employee' then exists (
            select 1 from public.season_employee_targets e
            where e.season_id = s.id and e.employee_id = auth.uid()
          )
          else false
        end
      )
    )
  )
$$;

alter table public.stores enable row level security;
alter table public.seasons enable row level security;
alter table public.season_hijri_dates enable row level security;
alter table public.season_stores enable row level security;
alter table public.season_supervisor_departments enable row level security;
alter table public.season_employee_targets enable row level security;
alter table public.season_notification_rules enable row level security;

create policy seasons_read on public.seasons for select to authenticated using (
  public.can_read_season(id)
);
create policy season_stores_read on public.season_stores for select to authenticated using (
  exists (select 1 from public.seasons s where s.id = season_id)
);
create policy season_hijri_dates_read on public.season_hijri_dates for select to authenticated using (
  exists (select 1 from public.seasons s where s.id = season_id)
);
create policy stores_read on public.stores for select to authenticated using (
  (select public.can_manage_seasons()) or exists (
    select 1 from public.season_stores ss where ss.store_id = stores.id
  )
);
create policy stores_create on public.stores for insert to authenticated
  with check ((select public.can_manage_seasons()));
create policy stores_update on public.stores for update to authenticated
  using ((select public.can_manage_seasons())) with check ((select public.can_manage_seasons()));
create policy season_departments_manage_read on public.season_supervisor_departments for select to authenticated
  using ((select public.can_manage_seasons()));
create policy season_employees_manage_read on public.season_employee_targets for select to authenticated
  using ((select public.can_manage_seasons()));
create policy season_rules_manage_read on public.season_notification_rules for select to authenticated
  using ((select public.can_manage_seasons()));

revoke all on public.stores, public.seasons, public.season_hijri_dates, public.season_stores,
  public.season_supervisor_departments, public.season_employee_targets, public.season_notification_rules
  from public, anon, authenticated, service_role;
grant select on public.stores, public.seasons, public.season_hijri_dates, public.season_stores,
  public.season_supervisor_departments, public.season_employee_targets, public.season_notification_rules
  to authenticated;
grant insert (slug, name, is_active), update (slug, name, is_active) on public.stores to authenticated;

-- All arrays are required, including empty arrays. An explicit season UUID
-- and expected version (0 on create) protect against duplicate creates and stale saves.
create function public.save_season(
  p_id uuid, p_expected_version bigint, p_title text, p_description text,
  p_status text, p_recurrence text, p_starts_on date, p_ends_on date,
  p_store_ids uuid[], p_supervisor_department_ids uuid[], p_employee_ids uuid[],
  p_hijri_dates jsonb, p_notification_rules jsonb
) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_version bigint;
begin
  if not public.can_manage_seasons() then
    raise exception 'Season management permission required' using errcode = '42501';
  end if;
  if p_id is null or p_expected_version is null or p_expected_version < 0
     or p_store_ids is null or p_supervisor_department_ids is null or p_employee_ids is null
     or jsonb_typeof(p_hijri_dates) is distinct from 'array'
     or jsonb_typeof(p_notification_rules) is distinct from 'array' then
    raise exception 'Invalid season id, version or collection' using errcode = '22023';
  end if;
  if p_status = 'published' and p_recurrence = 'hijri_manual' and p_hijri_dates = '[]' then
    raise exception 'A published Hijri season requires a dated occurrence' using errcode = '23514';
  end if;

  if p_expected_version = 0 then
    insert into public.seasons (id, title, description, status, recurrence, starts_on, ends_on, created_by, updated_by)
    values (p_id, p_title, p_description, p_status, p_recurrence, p_starts_on, p_ends_on, auth.uid(), auth.uid())
    returning version into v_version;
  else
    perform 1 from public.seasons where id = p_id and version = p_expected_version for update;
    if not found then
      raise exception 'Season version conflict or missing season' using errcode = '40001';
    end if;
    -- Remove the old calendar rows before changing the composite FK parent.
    delete from public.season_hijri_dates where season_id = p_id;
    update public.seasons set title = p_title, description = p_description, status = p_status,
      recurrence = p_recurrence, starts_on = p_starts_on, ends_on = p_ends_on, updated_by = auth.uid(),
      updated_at = statement_timestamp(), version = version + 1
    where id = p_id returning version into v_version;

    delete from public.season_stores where season_id = p_id;
    delete from public.season_supervisor_departments where season_id = p_id;
    delete from public.season_employee_targets where season_id = p_id;
    delete from public.season_notification_rules where season_id = p_id;
  end if;

  if exists (select 1 from unnest(p_employee_ids) t(id) where not exists (
    select 1 from public.profiles p where p.id = t.id and p.role = 'employee' and p.is_active
  )) or exists (select 1 from unnest(p_supervisor_department_ids) t(id) where not exists (
    select 1 from public.departments d where d.id = t.id and d.is_active
  )) then
    raise exception 'Audience requires active employees and active departments' using errcode = '23514';
  end if;

  insert into public.season_stores select p_id, unnest(p_store_ids);
  insert into public.season_supervisor_departments select p_id, unnest(p_supervisor_department_ids);
  insert into public.season_employee_targets select p_id, unnest(p_employee_ids);
  insert into public.season_hijri_dates (season_id, hijri_year, starts_on, ends_on)
    select p_id, h.hijri_year, h.starts_on, h.ends_on
    from jsonb_to_recordset(p_hijri_dates) as h(hijri_year integer, starts_on date, ends_on date);
  insert into public.season_notification_rules (season_id, days_before, notify_at, enabled)
    select p_id, r.days_before, r.notify_at, r.enabled
    from jsonb_to_recordset(p_notification_rules) as r(days_before integer, notify_at time, enabled boolean);
  return v_version;
end
$$;

revoke all on function public.can_manage_seasons(), public.can_read_season(uuid),
  public.save_season(uuid,bigint,text,text,text,text,date,date,uuid[],uuid[],uuid[],jsonb,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.can_manage_seasons(), public.can_read_season(uuid),
  public.save_season(uuid,bigint,text,text,text,text,date,date,uuid[],uuid[],uuid[],jsonb,jsonb)
  to authenticated;

commit;
