-- ترقيم الأسابيع تشغيليًا على مستوى السنة: الأسبوع 1 يبدأ في 1 يناير
-- وقد يكون جزئيًا، ثم تبدأ الأسابيع الكاملة يوم السبت وتنتهي يوم الجمعة.
-- هذا الملف يجهز التحويل فقط؛ لا يُطبّق على أي بيئة إلا بأمر صريح.

begin;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function public.operational_week_start(
  p_year integer,
  p_week_number integer
)
returns date
language plpgsql
immutable
strict
set search_path = ''
as $$
declare
  v_year_start date := pg_catalog.make_date(p_year, 1, 1);
  v_year_end date := pg_catalog.make_date(p_year, 12, 31);
  v_first_saturday date;
  v_start date;
begin
  if p_year < 2020 or p_year > 2100 or p_week_number < 1 then
    raise exception 'invalid operational week';
  end if;

  v_first_saturday := v_year_start + (
    (6 - extract(dow from v_year_start)::integer + 7) % 7
  );

  if v_first_saturday > v_year_start then
    v_start := case
      when p_week_number = 1 then v_year_start
      else v_first_saturday + ((p_week_number - 2) * 7)
    end;
  else
    v_start := v_first_saturday + ((p_week_number - 1) * 7);
  end if;

  if v_start > v_year_end then
    raise exception 'operational week does not exist in year';
  end if;
  return v_start;
end;
$$;

create or replace function public.operational_week_end(
  p_year integer,
  p_week_number integer
)
returns date
language sql
immutable
strict
set search_path = ''
as $$
  select least(
    public.operational_week_start(p_year, p_week_number) + 6,
    pg_catalog.make_date(p_year, 12, 31)
  );
$$;

create or replace function public.operational_week_number(p_date date)
returns integer
language plpgsql
immutable
strict
set search_path = ''
as $$
declare
  v_year integer := extract(year from p_date)::integer;
  v_year_start date := pg_catalog.make_date(v_year, 1, 1);
  v_first_saturday date;
begin
  v_first_saturday := v_year_start + (
    (6 - extract(dow from v_year_start)::integer + 7) % 7
  );
  if p_date < v_first_saturday then return 1; end if;
  return ((p_date - v_first_saturday) / 7) +
    case when v_first_saturday > v_year_start then 2 else 1 end;
end;
$$;

revoke all on function public.operational_week_start(integer, integer) from public;
revoke all on function public.operational_week_end(integer, integer) from public;
revoke all on function public.operational_week_number(date) from public;
grant execute on function public.operational_week_start(integer, integer) to authenticated, service_role;
grant execute on function public.operational_week_end(integer, integer) to authenticated, service_role;
grant execute on function public.operational_week_number(date) to authenticated, service_role;

create table if not exists private.goal_week_period_backup_202608130001 (
  goal_id uuid primary key,
  old_year smallint not null,
  old_quarter smallint,
  old_month smallint,
  old_week_number smallint,
  old_start_date date not null,
  old_end_date date not null,
  old_updated_at timestamptz not null,
  backed_up_at timestamptz not null default now()
);

revoke all on private.goal_week_period_backup_202608130001
from public, anon, authenticated;

insert into private.goal_week_period_backup_202608130001 (
  goal_id,
  old_year,
  old_quarter,
  old_month,
  old_week_number,
  old_start_date,
  old_end_date,
  old_updated_at
)
select id, year, quarter, month, week_number, start_date, end_date, updated_at
from public.goals
where goal_type = 'weekly'
on conflict (goal_id) do nothing;

alter table public.goals disable trigger user;

alter table public.goals drop constraint if exists goals_week_number_check;
alter table public.goals drop constraint if exists goals_weekly_calendar_consistency;
alter table public.goals drop constraint if exists goals_valid_period_dimensions;

with normalized as (
  select
    g.id,
    extract(year from g.start_date)::smallint as target_year,
    coalesce(g.month, extract(month from g.start_date)::smallint) as target_month,
    public.operational_week_number(g.start_date) as target_week
  from public.goals as g
  where g.goal_type = 'weekly'
)
update public.goals as g
set
  year = n.target_year,
  month = n.target_month,
  quarter = pg_catalog.ceil(n.target_month::numeric / 3)::smallint,
  week_number = n.target_week,
  start_date = public.operational_week_start(n.target_year, n.target_week),
  end_date = public.operational_week_end(n.target_year, n.target_week),
  updated_at = now()
from normalized as n
where g.id = n.id;

alter table public.goals
  add constraint goals_week_number_check
  check (week_number is null or week_number between 1 and 53);

alter table public.goals
  add constraint goals_valid_period_dimensions
  check (
    (goal_type = 'annual' and quarter is null and month is null and week_number is null)
    or (goal_type = 'quarterly' and quarter is not null and month is null and week_number is null)
    or (goal_type = 'monthly' and month is not null and week_number is null)
    or (
      goal_type = 'weekly'
      and quarter is not null
      and month is not null
      and week_number is not null
    )
  );

alter table public.goals
  add constraint goals_weekly_calendar_consistency
  check (
    goal_type <> 'weekly'
    or (
      quarter = pg_catalog.ceil(month::numeric / 3)::smallint
      and start_date = public.operational_week_start(year, week_number)
      and end_date = public.operational_week_end(year, week_number)
      and pg_catalog.make_date(year, month, 1) <= end_date
      and (
        pg_catalog.make_date(year, month, 1) + interval '1 month - 1 day'
      )::date >= start_date
    )
  );

create or replace function public.enforce_goal_period_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := 15;
  v_count integer;
  v_period_key text;
begin
  if new.deleted_at is not null
     or new.status in ('archived', 'cancelled')
     or new.approval_status in ('draft', 'rejected') then
    return new;
  end if;

  select settings.goal_limit_per_period into v_limit
  from public.system_settings as settings where settings.singleton limit 1;
  v_limit := coalesce(v_limit, 15);
  v_period_key := case new.goal_type
    when 'annual' then new.year::text
    when 'quarterly' then concat(new.year, ':Q', new.quarter)
    when 'monthly' then concat(new.year, ':M', new.month)
    when 'weekly' then concat(new.year, ':W', new.week_number)
  end;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      concat_ws(':', new.department_id::text, new.goal_type::text, v_period_key),
      0
    )
  );

  select count(*)::integer into v_count
  from public.goals as goal
  where goal.id <> new.id
    and goal.deleted_at is null
    and goal.department_id = new.department_id
    and goal.goal_type = new.goal_type
    and goal.year = new.year
    and (
      new.goal_type = 'annual'
      or (new.goal_type = 'quarterly' and goal.quarter is not distinct from new.quarter)
      or (new.goal_type = 'monthly' and goal.month is not distinct from new.month)
      or (new.goal_type = 'weekly' and goal.week_number is not distinct from new.week_number)
    )
    and goal.status not in ('archived', 'cancelled')
    and goal.approval_status not in ('draft', 'rejected');

  if v_count >= v_limit then
    raise exception using errcode = '23514',
      message = format('تم بلوغ الحد الأعلى للأهداف في هذه الفترة (%s).', v_limit);
  end if;
  return new;
end;
$$;

alter table public.goals enable trigger user;

commit;
