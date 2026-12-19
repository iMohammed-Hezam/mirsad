-- Synthetic, deterministic fixtures for the rollback-only pgTAP transaction
-- and the concurrent test's disposable clone. Not a migration.
create function pg_temp.wid(n integer) returns uuid language sql immutable as $$
  select md5('munjaz-weekly-publication/'||n)::uuid
$$;
create function pg_temp.actor(n integer) returns void language sql as $$
  select set_config('request.jwt.claim.sub',pg_temp.wid(n)::text,true);
  select set_config('request.jwt.claim.role','authenticated',true);
$$;
insert into public.departments(id,name,slug) values (pg_temp.wid(1),'Publication A','publication-fixture-a'),
  (pg_temp.wid(2),'Publication B','publication-fixture-b');
insert into auth.users(id,email,aud,role,created_at,updated_at)
  select pg_temp.wid(n),'weekly-publication-'||n||'@example.invalid','authenticated','authenticated',now(),now()
    from generate_series(3,9) n;
select set_config('request.jwt.claim.role','service_role',true);
update public.profiles p set is_active=true,role=f.role::public.app_role,department_id=pg_temp.wid(f.dept)
from (values(3,'department_supervisor',1),(4,'employee',1),(5,'management',null),
  (6,'management',null),(7,'employee',2),(8,'department_supervisor',2),(9,'employee',1))
  f(n,role,dept) where p.id=pg_temp.wid(f.n);
insert into public.profile_departments(profile_id,department_id) values(pg_temp.wid(7),pg_temp.wid(1));
update public.system_settings set goal_approval_enabled=true,goal_approver_mode='management',goal_limit_per_period=15 where singleton;

create function pg_temp.pending_plan(week_start date, objectives integer, daily integer default 1, selected integer default 0)
returns uuid language plpgsql as $$
declare
  rev uuid;
  work jsonb;
  routines jsonb;
begin
  perform pg_temp.actor(3);
  select id into rev from public.create_weekly_plan(pg_temp.wid(1),week_start);
  select coalesce(jsonb_agg(jsonb_build_object('title','Objective '||n,'owner_id',pg_temp.wid(9),
    'tasks',jsonb_build_array(
      jsonb_build_object('title','Linked employee','assignee_id',pg_temp.wid(7),'execution_date',week_start),
      jsonb_build_object('title','Linked supervisor','assignee_id',pg_temp.wid(3),'execution_date',week_start)))),'[]')
    into work from generate_series(1,objectives) n;
  select coalesce(jsonb_agg(jsonb_build_object('title','Daily '||n,'assignee_id',pg_temp.wid(4),'schedule','daily')),'[]')
    into routines from generate_series(1,daily) n;
  if selected>0 then routines:=routines||jsonb_build_array(jsonb_build_object('title','Selected routine',
    'assignee_id',pg_temp.wid(4),'schedule','weekdays','weekday_mask',selected)); end if;
  perform public.save_weekly_plan_draft(rev,1,work,routines);
  perform public.submit_weekly_plan(rev,2);
  return rev;
end;
$$;
