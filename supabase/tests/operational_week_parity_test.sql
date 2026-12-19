-- Run only against an isolated local Supabase test database.
begin;

create extension if not exists pgtap with schema extensions;
select no_plan();

create temporary table calendar_years on commit drop as
select year, make_date(year, 1, 1) as first_day, make_date(year, 12, 31) as last_day
from generate_series(2020, 2100) as years(year);

create temporary table calendar_weeks on commit drop as
select year, week_number,
  public.operational_week_start(year, week_number) as start_date,
  public.operational_week_end(year, week_number) as end_date
from calendar_years
cross join lateral generate_series(1, public.operational_week_number(last_day)) as weeks(week_number);

-- Canonical rows from getYearWeeks, checked by tests/calculations.test.ts.
select is(
  (select encode(sha256(convert_to(string_agg(
    concat_ws('|', year, week_number, to_char(start_date, 'YYYY-MM-DD'), to_char(end_date, 'YYYY-MM-DD')),
    E'\n' order by year, week_number
  ), 'UTF8')), 'hex') from calendar_weeks),
  '3e3dfaf49c862c7fecf0a21269fea903e88629af5ebca274120823cfb63f41b3',
  'all 4,295 week identities and bounds match the TypeScript calendar'
);

with dates as (
  select year, first_day + offset_days as calendar_date
  from calendar_years
  cross join lateral generate_series(0, last_day - first_day) as days(offset_days)
), membership as (
  select dates.calendar_date, count(weeks.week_number) as matches, min(weeks.week_number) as week_number
  from dates
  left join calendar_weeks as weeks
    on weeks.year = dates.year and dates.calendar_date between weeks.start_date and weeks.end_date
  group by dates.calendar_date
)
select is(
  (select count(*) from membership where matches = 1
    and week_number = public.operational_week_number(calendar_date)),
  29585::bigint,
  'every date belongs to exactly one week and round-trips to that week number'
);

select results_eq(
  $$select year, week_number, start_date, end_date
    from calendar_weeks
    where (year, week_number) in (
      (2025, 53), (2026, 1), (2026, 53), (2027, 1), (2028, 1), (2028, 9), (2044, 54), (2072, 54)
    ) order by year, week_number$$,
  $$values
    (2025, 53, date '2025-12-27', date '2025-12-31'),
    (2026, 1, date '2026-01-01', date '2026-01-02'),
    (2026, 53, date '2026-12-26', date '2026-12-31'),
    (2027, 1, date '2027-01-01', date '2027-01-01'),
    (2028, 1, date '2028-01-01', date '2028-01-07'),
    (2028, 9, date '2028-02-26', date '2028-03-03'),
    (2044, 54, date '2044-12-31', date '2044-12-31'),
    (2072, 54, date '2072-12-31', date '2072-12-31')$$,
  'year boundaries, Friday, a Saturday start, leap day and both week 54 cases'
);

select throws_ok($$select public.operational_week_end(2026, 0)$$,
  'P0001', 'invalid operational week', 'rejects week zero');
select throws_ok($$select public.operational_week_end(2026, 54)$$,
  'P0001', 'operational week does not exist in year', 'rejects 2026-W54');
select throws_ok($$select public.operational_week_end(2044, 55)$$,
  'P0001', 'operational week does not exist in year', 'rejects week 55 in a 54-week year');

select is(
  (select count(*) from pg_catalog.pg_constraint
    where conrelid = 'public.goals'::regclass and convalidated
      and conname in ('goals_week_number_check', 'goals_weekly_calendar_consistency', 'goals_valid_period_dimensions')),
  3::bigint,
  'the calendar and period-dimension constraints are validated'
);

select ok(
  (select provolatile = 'i' and proisstrict and not prosecdef and proconfig = array['search_path=""']
    from pg_catalog.pg_proc where oid = 'public.operational_week_end(integer,integer)'::regprocedure)
  and has_function_privilege('authenticated', 'public.operational_week_end(integer,integer)', 'execute')
  and has_function_privilege('service_role', 'public.operational_week_end(integer,integer)', 'execute')
  and not has_function_privilege('anon', 'public.operational_week_end(integer,integer)', 'execute'),
  'week-end function attributes and execution grants are preserved'
);

insert into public.departments (id, name, slug)
values ('87000000-0000-4000-8000-000000000001', 'Calendar parity', 'calendar-parity-test');

insert into auth.users (id, email, aud, role, created_at, updated_at)
values
  ('87000000-0000-4000-8000-000000000011', 'calendar-supervisor@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('87000000-0000-4000-8000-000000000012', 'calendar-management@example.invalid', 'authenticated', 'authenticated', now(), now());

select set_config('request.jwt.claim.role', 'service_role', true);
update public.profiles
set role = 'department_supervisor', department_id = '87000000-0000-4000-8000-000000000001', is_active = true
where id = '87000000-0000-4000-8000-000000000011';
update public.profiles
set role = 'management', is_active = true
where id = '87000000-0000-4000-8000-000000000012';
update public.system_settings
set goal_approval_enabled = true, goal_approver_mode = 'management', goal_limit_per_period = 1
where singleton;

create function pg_temp.insert_weekly_goal(
  p_id uuid, p_year integer, p_month integer, p_week integer, p_start date, p_end date
) returns void
language sql
as $$
  insert into public.goals (
    id, title, goal_type, year, quarter, month, week_number, department_id, owner_id, start_date, end_date
  ) values (
    p_id, 'Calendar parity goal', 'weekly', p_year, (p_month + 2) / 3, p_month, p_week,
    '87000000-0000-4000-8000-000000000001', auth.uid(), p_start, p_end
  );
$$;

select set_config('request.jwt.claim.sub', '87000000-0000-4000-8000-000000000011', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select lives_ok(
  $$select pg_temp.insert_weekly_goal('87000000-0000-4000-8000-000000000021', 2026, 1, 1, '2026-01-01', '2026-01-02')$$,
  'Goals accepts the corrected first partial week ending on Friday'
);
select throws_ok(
  $$select pg_temp.insert_weekly_goal(gen_random_uuid(), 2026, 1, 1, '2026-01-01', '2026-01-07')$$,
  '23514', null, 'Goals rejects the previously accepted overlapping week-end'
);
select lives_ok(
  $$select pg_temp.insert_weekly_goal('87000000-0000-4000-8000-000000000022', 2044, 12, 54, '2044-12-31', '2044-12-31')$$,
  'Goals accepts 2044-W54'
);
select lives_ok(
  $$select pg_temp.insert_weekly_goal(gen_random_uuid(), 2072, 12, 54, '2072-12-31', '2072-12-31')$$,
  'Goals accepts 2072-W54'
);
select throws_ok(
  $$select pg_temp.insert_weekly_goal(gen_random_uuid(), 2026, 12, 54, '2026-12-31', '2026-12-31')$$,
  '23514', null, 'Goals rejects 2026-W54'
);
select lives_ok(
  $$select pg_temp.insert_weekly_goal(gen_random_uuid(), 2026, 3, 14, '2026-03-28', '2026-04-03')$$,
  'an intersecting month in the first quarter accepts the whole week'
);
select lives_ok(
  $$select pg_temp.insert_weekly_goal(gen_random_uuid(), 2026, 4, 14, '2026-03-28', '2026-04-03')$$,
  'an intersecting month in the second quarter accepts the same whole week'
);
select throws_ok(
  $$select pg_temp.insert_weekly_goal(gen_random_uuid(), 2026, 2, 14, '2026-03-28', '2026-04-03')$$,
  '23514', null, 'Goals still rejects a month outside the week'
);
select throws_ok(
  $$select pg_temp.insert_weekly_goal(gen_random_uuid(), 2026, null, 14, '2026-03-28', '2026-04-03')$$,
  '23514', null, 'Goals still requires weekly period dimensions'
);

select lives_ok(
  $$select pg_temp.insert_weekly_goal('87000000-0000-4000-8000-000000000023', 2044, 12, 54, '2044-12-31', '2044-12-31')$$,
  'the period limit does not count drafts'
);
select is(
  (select approval_status::text from public.submit_goal_for_approval('87000000-0000-4000-8000-000000000022')),
  'pending', 'submission of a W54 goal still requires approval'
);
-- The submit RPC sets this flag transaction-locally. A fresh API request does
-- not inherit it, so clear it before testing a direct update in this test transaction.
select set_config('mirsad.goal_approval_transition', '', true);
select throws_ok(
  $$update public.goals set approval_status = 'approved' where id = '87000000-0000-4000-8000-000000000022'$$,
  '42501', null, 'a supervisor cannot bypass review by writing approval_status'
);
select throws_ok(
  $$select public.submit_goal_for_approval('87000000-0000-4000-8000-000000000023')$$,
  '23514', 'تم بلوغ الحد الأعلى للأهداف في هذه الفترة (1).',
  'the normal period limit applies to an additional goal in W54'
);
select set_config('request.jwt.claim.sub', '87000000-0000-4000-8000-000000000012', true);
select is(
  (select approval_status::text from public.review_goal_approval('87000000-0000-4000-8000-000000000022', 'approved')),
  'approved', 'the authorized management review can still approve the W54 goal'
);

reset role;
select * from finish();
rollback;
