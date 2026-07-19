-- توحيد الأسبوع التشغيلي ليكون ترتيبه داخل شهر سبت البداية (1–5)،
-- مع فترة ثابتة من السبت إلى الجمعة.

begin;

with normalized_weekly_goals as (
  select
    g.id,
    case
      -- يعالج سجلات النموذج المبكر التي حفظت الشهر/الأسبوع صحيحين
      -- لكن تركت فترة الهدف كتاريخ يدوي غير أسبوعي.
      when g.month is not null
        and g.week_number between 1 and 5
        and (
          extract(dow from g.start_date)::integer <> 6
          or g.end_date <> g.start_date + 6
        )
      then
        make_date(g.year, g.month, 1)
        + ((6 - extract(dow from make_date(g.year, g.month, 1))::integer + 7) % 7)
        + ((g.week_number - 1) * 7)
      else
        g.start_date - ((extract(dow from g.start_date)::integer + 1) % 7)
    end as normalized_start
  from public.goals as g
  where g.goal_type = 'weekly'
), normalized_periods as (
  select
    n.id,
    n.normalized_start,
    extract(year from n.normalized_start)::smallint as normalized_year,
    extract(month from n.normalized_start)::smallint as normalized_month,
    (
      ((extract(day from n.normalized_start)::integer - 1) / 7) + 1
    )::smallint as normalized_week
  from normalized_weekly_goals as n
)
update public.goals as g
set
  start_date = n.normalized_start,
  end_date = n.normalized_start + 6,
  year = n.normalized_year,
  month = n.normalized_month,
  quarter = ceil(n.normalized_month::numeric / 3)::smallint,
  week_number = n.normalized_week,
  updated_at = now()
from normalized_periods as n
where g.id = n.id;

alter table public.goals
  drop constraint if exists goals_week_number_check;

alter table public.goals
  add constraint goals_week_number_check
  check (week_number is null or week_number between 1 and 5);

alter table public.goals
  drop constraint if exists goals_weekly_calendar_consistency;

alter table public.goals
  add constraint goals_weekly_calendar_consistency
  check (
    goal_type <> 'weekly'
    or (
      extract(dow from start_date)::integer = 6
      and end_date = start_date + 6
      and year = extract(year from start_date)::smallint
      and month = extract(month from start_date)::smallint
      and quarter = ceil(extract(month from start_date)::numeric / 3)::smallint
      and week_number = (((extract(day from start_date)::integer - 1) / 7) + 1)
    )
  );

commit;
