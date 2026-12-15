-- Rollback requires a separate reviewed migration. The old week-number check
-- rejects valid W54 goals, and the old end function disagrees with corrected
-- first-week goals. Reconcile any such rows before restoring the old contract.
begin;

set local lock_timeout = '5s';
lock table public.goals in access exclusive mode;

create or replace function public.operational_week_end(
  p_year integer,
  p_week_number integer
)
returns date
language sql
immutable
strict
security invoker
set search_path = ''
as $$
  select least(
    week.start_date + case
      when p_week_number = 1
        then (5 - extract(dow from week.start_date)::integer + 7) % 7
      else 6
    end,
    pg_catalog.make_date(p_year, 12, 31)
  )
  from (select public.operational_week_start(p_year, p_week_number) as start_date) as week;
$$;

-- Audit every weekly goal, including archived and soft-deleted rows, under
-- the corrected contract. The transaction rolls back the function on failure.
do $$
declare
  v_incompatible bigint;
begin
  select count(*)
  into v_incompatible
  from public.goals as goal
  where goal.goal_type = 'weekly'
    and (case
      when goal.year between 2020 and 2100
        and goal.month between 1 and 12
        and goal.week_number between 1 and
          public.operational_week_number(pg_catalog.make_date(goal.year, 12, 31))
      then goal.start_date = public.operational_week_start(goal.year, goal.week_number)
        and goal.end_date = public.operational_week_end(goal.year, goal.week_number)
        and goal.quarter = pg_catalog.ceil(goal.month::numeric / 3)
        and pg_catalog.make_date(goal.year, goal.month, 1) <= goal.end_date
        and (pg_catalog.make_date(goal.year, goal.month, 1) + interval '1 month - 1 day')::date >= goal.start_date
      else false
    end) is not true;

  if v_incompatible > 0 then
    raise exception using
      errcode = '23514',
      message = pg_catalog.format(
        'Operational week parity preflight found %s incompatible weekly goals. Reconcile them separately before applying this migration.',
        v_incompatible
      );
  end if;
end;
$$;

alter table public.goals
  drop constraint goals_week_number_check,
  drop constraint goals_weekly_calendar_consistency;

alter table public.goals
  add constraint goals_week_number_check
    check (
      week_number is null or case
        when year between 2020 and 2100
          then week_number between 1 and public.operational_week_number(pg_catalog.make_date(year, 12, 31))
        else false
      end
    ) not valid,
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
    ) not valid;

alter table public.goals
  validate constraint goals_week_number_check,
  validate constraint goals_weekly_calendar_consistency;

commit;
