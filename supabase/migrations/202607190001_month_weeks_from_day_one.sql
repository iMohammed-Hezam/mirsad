-- تقسيم أسبوع الشهر من يومه الأول:
-- 1–7، 8–14، 15–21، 22–28، ثم 29 إلى نهاية الشهر.
-- يحتفظ هذا الترحيل بنسخة خاصة من الفترات السابقة، ولا يعدّل المهام المرتبطة.

begin;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.goal_week_period_backup_202607190001 (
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

revoke all on private.goal_week_period_backup_202607190001
from public, anon, authenticated;

insert into private.goal_week_period_backup_202607190001 (
  goal_id,
  old_year,
  old_quarter,
  old_month,
  old_week_number,
  old_start_date,
  old_end_date,
  old_updated_at
)
select
  id,
  year,
  quarter,
  month,
  week_number,
  start_date,
  end_date,
  updated_at
from public.goals
where goal_type = 'weekly'
on conflict (goal_id) do nothing;

do $$
begin
  if exists (
    select 1
    from public.goals as g
    cross join lateral (
      select coalesce(g.month, extract(month from g.start_date)::smallint) as target_month
    ) as m
    cross join lateral (
      select
        make_date(g.year, m.target_month, 1) + ((g.week_number - 1) * 7) as target_start,
        (make_date(g.year, m.target_month, 1) + interval '1 month - 1 day')::date as month_end
    ) as d
    where g.goal_type = 'weekly'
      and (
        g.week_number is null
        or g.week_number not between 1 and 5
        or d.target_start > d.month_end
      )
  ) then
    raise exception 'توجد أهداف أسبوعية لا يمكن تحويلها إلى تقسيم أسابيع الشهر الجديد.';
  end if;
end;
$$;

create table if not exists private.goal_week_task_period_audit_202607190001 (
  goal_id uuid not null,
  task_id uuid not null,
  planned_date date not null,
  due_date date not null,
  target_start_date date not null,
  target_end_date date not null,
  audited_at timestamptz not null default now(),
  primary key (goal_id, task_id)
);

revoke all on private.goal_week_task_period_audit_202607190001
from public, anon, authenticated;

with target_periods as (
  select
    g.id as goal_id,
    make_date(
      g.year,
      coalesce(g.month, extract(month from g.start_date)::smallint),
      1
    ) + ((g.week_number - 1) * 7) as target_start,
    least(
      make_date(
        g.year,
        coalesce(g.month, extract(month from g.start_date)::smallint),
        1
      ) + (((g.week_number - 1) * 7) + 6),
      (
        make_date(
          g.year,
          coalesce(g.month, extract(month from g.start_date)::smallint),
          1
        ) + interval '1 month - 1 day'
      )::date
    ) as target_end
  from public.goals as g
  where g.goal_type = 'weekly'
)
insert into private.goal_week_task_period_audit_202607190001 (
  goal_id,
  task_id,
  planned_date,
  due_date,
  target_start_date,
  target_end_date
)
select
  p.goal_id,
  t.id,
  t.planned_date,
  t.due_date,
  p.target_start,
  p.target_end
from target_periods as p
join public.tasks as t on t.goal_id = p.goal_id
where t.planned_date not between p.target_start and p.target_end
   or t.due_date not between p.target_start and p.target_end
on conflict (goal_id, task_id) do nothing;

alter table public.goals disable trigger goals_enforce_period_limit;

alter table public.goals
  drop constraint if exists goals_weekly_calendar_consistency;

alter table public.goals
  drop constraint if exists goals_valid_period_dimensions;

with normalized as (
  select
    g.id,
    coalesce(g.month, extract(month from g.start_date)::smallint) as target_month,
    make_date(
      g.year,
      coalesce(g.month, extract(month from g.start_date)::smallint),
      1
    ) + ((g.week_number - 1) * 7) as target_start,
    (
      make_date(
        g.year,
        coalesce(g.month, extract(month from g.start_date)::smallint),
        1
      ) + interval '1 month - 1 day'
    )::date as month_end
  from public.goals as g
  where g.goal_type = 'weekly'
)
update public.goals as g
set
  month = n.target_month,
  quarter = ceil(n.target_month::numeric / 3)::smallint,
  start_date = n.target_start,
  end_date = least(n.target_start + 6, n.month_end)
from normalized as n
where g.id = n.id;

alter table public.goals
  add constraint goals_valid_period_dimensions
  check (
    (
      goal_type = 'annual'
      and quarter is null
      and month is null
      and week_number is null
    )
    or (
      goal_type = 'quarterly'
      and quarter is not null
      and month is null
      and week_number is null
    )
    or (
      goal_type = 'monthly'
      and month is not null
      and week_number is null
    )
    or (
      goal_type = 'weekly'
      and quarter is not null
      and month is not null
      and week_number is not null
    )
  ) not valid;

alter table public.goals
  validate constraint goals_valid_period_dimensions;

alter table public.goals
  add constraint goals_weekly_calendar_consistency
  check (
    goal_type <> 'weekly'
    or (
      month is not null
      and quarter is not null
      and week_number is not null
      and week_number between 1 and 5
      and quarter = ceil(month::numeric / 3)::smallint
      and start_date = make_date(year, month, 1) + ((week_number - 1) * 7)
      and start_date <= (make_date(year, month, 1) + interval '1 month - 1 day')::date
      and end_date = least(
        start_date + 6,
        (make_date(year, month, 1) + interval '1 month - 1 day')::date
      )
    )
  ) not valid;

alter table public.goals
  validate constraint goals_weekly_calendar_consistency;

alter table public.goals enable trigger goals_enforce_period_limit;

commit;
