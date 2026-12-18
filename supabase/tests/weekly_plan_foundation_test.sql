begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- Synthetic identities, only inside this rollback-only transaction.
create function pg_temp.wid(n integer) returns uuid language sql immutable as $$
  select md5('weekly-plan-foundation-test/' || n)::uuid
$$;
create function pg_temp.actor(n integer) returns void language sql as $$
  select set_config('request.jwt.claim.sub', pg_temp.wid(n)::text, true);
  select set_config('request.jwt.claim.role', 'authenticated', true);
$$;
insert into public.departments (id,name,slug)
  values (pg_temp.wid(1),'Planning A','weekly-plan-a'), (pg_temp.wid(2),'Planning B','weekly-plan-b');
insert into auth.users (id,email,aud,role,created_at,updated_at)
  select pg_temp.wid(n), 'weekly-plan-' || n || '@example.invalid','authenticated','authenticated',now(),now()
    from generate_series(11,21) n;
select set_config('request.jwt.claim.role','service_role',true);
update public.profiles p set role = f.role::public.app_role,
  department_id = pg_temp.wid(f.dept), is_active = f.active
from (values
  (11,'department_supervisor',1,true),(12,'department_supervisor',2,true),
  (13,'employee',1,true),(14,'employee',2,true),(15,'management',null,true),
  (16,'department_supervisor',1,true),(17,'employee',1,false),(18,'admin',null,true),
  (19,'super_admin',null,true),(20,'hr',null,true),(21,'management',null,false)
) f(id,role,dept,active) where p.id = pg_temp.wid(f.id);
insert into public.profile_departments(profile_id,department_id) values (pg_temp.wid(14),pg_temp.wid(1));
select set_config('request.jwt.claim.role','authenticated',true);

select is((select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind='r' and c.relname ~ '^weekly_plan' and c.relrowsecurity),
  7::bigint,'All seven planning tables exist with RLS');
select ok(not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
  cross join (values ('anon'),('authenticated'),('service_role')) roles(name)
  where n.nspname='public' and c.relkind='r' and c.relname ~ '^weekly_plan'
    and has_table_privilege(roles.name,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE')),
  'No API role can write any planning table directly, including links and review decisions');

select throws_ok($$insert into public.weekly_plan_supervisors values (pg_temp.wid(1),pg_temp.wid(12))$$,
  '23514', null, 'Foreign supervisor cannot be designated');
select throws_ok($$insert into public.weekly_plan_supervisors values (pg_temp.wid(1),pg_temp.wid(13))$$,
  '23514', null, 'Employee cannot be designated');
insert into public.weekly_plan_supervisors values (pg_temp.wid(1),pg_temp.wid(11)),(pg_temp.wid(2),pg_temp.wid(12));
select throws_ok($$insert into public.weekly_plan_supervisors values (pg_temp.wid(1),pg_temp.wid(16))$$,
  '23505',null,'One responsible supervisor per department across weeks');

insert into public.weekly_plans (id,department_id,week_start) values
  (pg_temp.wid(31),pg_temp.wid(1),'2026-01-01'),(pg_temp.wid(32),pg_temp.wid(2),'2026-01-01'),
  (pg_temp.wid(33),pg_temp.wid(1),'2044-12-31');
select is(public.operational_week_number(date '2044-12-31'),54,'A real one-day W54 has its own plan identity');
select throws_ok($$insert into public.weekly_plans (department_id,week_start) values (pg_temp.wid(1),'2026-01-01')$$,
  '23505',null,'Duplicate department/week blocked');
select throws_ok($$insert into public.weekly_plans (department_id,week_start) values (pg_temp.wid(1),'2026-01-02')$$,
  '23514',null,'Noncanonical week start blocked');
select throws_ok($$update public.weekly_plans set department_id=pg_temp.wid(2) where id=pg_temp.wid(33)$$,
  '23514',null,'Cannot transfer a plan and its children to another department');

create function pg_temp.draft(rev integer, head integer, round_no integer, author integer)
returns void language sql as $$
  insert into public.weekly_plan_revisions (id,plan_id,revision_no,prepared_by)
    values (pg_temp.wid(rev),pg_temp.wid(head),round_no,pg_temp.wid(author))
$$;
create function pg_temp.submit(rev integer) returns void language sql as $$
  update public.weekly_plan_revisions set submitted_at=now() where id=pg_temp.wid(rev)
$$;
create function pg_temp.review(rev integer, outcome text, note text) returns void language sql as $$
  update public.weekly_plan_revisions set decision=outcome, review_note=note, reviewed_at=now(), reviewed_by=auth.uid()
    where id=pg_temp.wid(rev)
$$;
create function pg_temp.item(item integer, rev integer, objective integer, assignee integer,
    mode text, on_date date default null, mask integer default null)
returns void language sql as $$
  insert into public.weekly_plan_items (id,revision_id,objective_id,title,assignee_id,schedule,execution_date,weekday_mask)
  values (pg_temp.wid(item),pg_temp.wid(rev),pg_temp.wid(objective),'Planning task',
    pg_temp.wid(assignee),mode,on_date,mask)
$$;
select throws_ok($$select pg_temp.draft(41,31,1,16)$$,'23514',null,'Second supervisor cannot prepare this plan');
select pg_temp.draft(41,31,1,11), pg_temp.draft(42,32,1,12), pg_temp.draft(43,33,1,11);
select throws_ok($$select pg_temp.draft(44,31,2,11)$$,'23514',null,'Two editable rounds cannot coexist');
select pg_temp.actor(11);
select throws_ok($$select pg_temp.submit(41)$$,'23514',null,'Empty plan cannot be submitted');

insert into public.weekly_plan_objectives (id,revision_id,title,owner_id)
  values (pg_temp.wid(51),pg_temp.wid(41),'Weekly objective',pg_temp.wid(11)),
    (pg_temp.wid(52),pg_temp.wid(42),'Other department draft',pg_temp.wid(12));
select throws_ok($$update public.weekly_plan_objectives set owner_id=pg_temp.wid(14) where id=pg_temp.wid(51)$$,
  '23514',null,'A secondary department membership cannot satisfy operational goal ownership');
select throws_ok($$select pg_temp.item(61,41,52,13,'single','2026-01-01')$$,
  '23503',null,'Objective and task must belong to the same revision');
select throws_ok($$select pg_temp.item(61,41,51,13,'daily')$$,'23514',null,'Objective tasks cannot recur');
select throws_ok($$select pg_temp.item(61,41,null,13,'weekdays',null,128)$$,
  '23514',null,'Only the seven real weekdays fit a selected-day schedule');
select throws_ok($$select pg_temp.item(61,41,null,13,'daily','2026-01-01')$$,
  '23514',null,'Daily and single-date definitions cannot be mixed');
select throws_ok($$select pg_temp.item(61,41,51,12,'single','2026-01-01')$$,
  '23514',null,'Cross-department supervisor cannot be assigned');
select throws_ok($$select pg_temp.item(61,41,51,16,'single','2026-01-01')$$,
  '23514',null,'Another supervisor in the same department cannot be assigned');
select throws_ok($$select pg_temp.item(61,41,51,17,'single','2026-01-01')$$,
  '23514',null,'Inactive employee cannot be assigned');
select throws_ok($$select pg_temp.item(61,41,51,15,'single','2026-01-01')$$,
  '23514',null,'Management cannot be an assignee');
select throws_ok($$select pg_temp.item(61,42,null,13,'daily')$$,'23514',null,'Employee outside the department blocked');
select throws_ok($$select pg_temp.item(61,41,null,13,'single','2026-01-03')$$,
  '23514',null,'Saturday following partial W01 is outside that plan');
select throws_ok($$select pg_temp.item(61,43,null,13,'single','2045-01-01')$$,
  '23514',null,'Partial W54 cannot cross the year');
select pg_temp.item(62,41,null,11,'daily');
select throws_ok($$select pg_temp.submit(41)$$,'23514',null,'A routine cannot satisfy an objective with zero linked tasks');
select pg_temp.item(61,41,51,14,'single','2026-01-02');
select lives_ok($$select pg_temp.item(63,41,null,13,'weekdays',null,32)$$,
  'Friday is a valid selected weekday');
select pg_temp.item(64,43,null,null,'single');
select throws_ok($$select pg_temp.submit(43)$$,'23514',null,'Draft may be incomplete but submission needs an assignee and a date');
update public.weekly_plan_items set assignee_id=pg_temp.wid(13),schedule='weekdays',weekday_mask=32 where id=pg_temp.wid(64);
select throws_ok($$select pg_temp.submit(43)$$,'23514',null,'A Friday-only routine has no occurrence in Saturday-only W54');
update public.weekly_plan_items set weekday_mask=64 where id=pg_temp.wid(64);
select lives_ok($$select pg_temp.submit(43)$$,'Routine-only W54 with one valid occurrence is accepted');

-- Exercise policies as the real API role, including the indirect path through child rows.
set local role authenticated;
select pg_temp.actor(15);
select is((select count(*) from public.weekly_plans),1::bigint,'Management sees only the submitted W54 plan');
select is((select count(*) from public.weekly_plan_revisions),1::bigint,'Management cannot enumerate draft revisions');
select is((select count(*) from public.weekly_plan_objectives),0::bigint,'Management cannot read draft objectives');
select is((select count(*) from public.weekly_plan_items),1::bigint,'Management sees only the submitted routine');
select throws_ok($$update public.weekly_plan_revisions set decision='approved'$$,'42501',null,'Management cannot bypass review with direct UPDATE');

select pg_temp.actor(12);
select is((select count(*) from public.weekly_plan_revisions),1::bigint,'Other supervisor sees only their own draft');
select is((select count(*) from public.weekly_plan_items),0::bigint,'Other supervisor cannot read foreign content');
select pg_temp.actor(11);
select is((select count(*) from public.weekly_plans),2::bigint,'Responsible supervisor sees both own weeks');
select is((select count(*) from public.weekly_plan_objectives),1::bigint,'Responsible supervisor reads own draft objective');
select throws_ok($$insert into public.weekly_plans(department_id,week_start) values (pg_temp.wid(1),'2026-01-03')$$,
  '42501',null,'Supervisor cannot bypass a future creation RPC');
select throws_ok($$delete from public.weekly_plan_items where id=pg_temp.wid(61)$$,
  '42501',null,'Supervisor cannot issue a direct content deletion');

create function pg_temp.visible_plans_as(n integer) returns bigint language plpgsql as $$
begin
  perform pg_temp.actor(n);
  return (select count(*) from public.weekly_plans);
end;
$$;
select is(pg_temp.visible_plans_as(n),0::bigint,'No plan access for ' || label) from (values
  (13,'employee'),(16,'undesignated same-department supervisor'),(17,'inactive employee'),
  (18,'admin'),(19,'super admin'),(20,'HR'),(21,'inactive management')) roles(n,label);
reset role;
set local role anon;
select throws_ok($$select id from public.weekly_plans$$,'42501',null,'Anonymous role has no read access');
reset role;

-- Add a second objective in the same revision, then exercise eligibility drift.
insert into public.weekly_plan_objectives (id,revision_id,title,owner_id)
  values (pg_temp.wid(53),pg_temp.wid(41),'Another weekly objective',pg_temp.wid(13));
select pg_temp.actor(11);
select throws_ok($$select pg_temp.submit(41)$$,'23514',null,'Every objective, including the second, needs its own task');
select pg_temp.item(66,41,53,11,'single','2026-01-01');
delete from public.profile_departments where profile_id=pg_temp.wid(14) and department_id=pg_temp.wid(1);
select throws_ok($$select pg_temp.submit(41)$$,'23514',null,'Submission rechecks an employee who lost membership');
insert into public.profile_departments(profile_id,department_id) values (pg_temp.wid(14),pg_temp.wid(1));
select pg_temp.actor(12);
select throws_ok($$select pg_temp.submit(41)$$,'42501',null,'Only the responsible author may submit');
select pg_temp.actor(11);
select lives_ok($$select pg_temp.submit(41)$$,'Valid supervisor, secondary-member employee and Friday task can submit');
select throws_ok($$update public.weekly_plan_items set title='Changed' where id=pg_temp.wid(61)$$,
  '23514',null,'Submitted content is frozen even for a trusted writer');
select throws_ok($$delete from public.weekly_plan_objectives where id=pg_temp.wid(51)$$,
  '23514',null,'Submitted objective is immutable');
select throws_ok($$select pg_temp.review(41,'approved',null)$$,'42501',null,'Supervisor cannot approve own submission');
select pg_temp.actor(15);
select throws_ok($$select pg_temp.review(41,'returned',E' \t ')$$,'23514',null,'Return requires a substantive reason');
update public.system_settings set goal_approval_enabled=true,goal_approver_mode='specific_users' where singleton;
select throws_ok($$select pg_temp.review(41,'approved',null)$$,
  '42501',null,'Management without goal approval cannot approve a plan with objectives');
select lives_ok($$select pg_temp.review(41,'returned','Clarify the task')$$,'Management can return the complete round');
select throws_ok($$select pg_temp.review(41,'approved',null)$$,'23514',null,'Review history cannot be overwritten');
select throws_ok($$delete from public.weekly_plan_revisions where id=pg_temp.wid(41)$$,'23514',null,'Reviewed round cannot be deleted');
select pg_temp.draft(44,31,2,11);
select pg_temp.item(65,44,null,11,'daily');
set local role authenticated;
select pg_temp.actor(15);
select is((select count(*) from public.weekly_plan_revisions where plan_id=pg_temp.wid(31)),1::bigint,
  'Management sees the returned round only while round two is a draft');
select is((select review_note from public.weekly_plan_revisions where id=pg_temp.wid(41)),
  'Clarify the task','Return reason remains attached to the exact submitted round');
select is((select count(*) from public.weekly_plan_items where revision_id=pg_temp.wid(44)),0::bigint,
  'Unsubmitted replacement content is private even when its plan head is visible');
reset role;
select pg_temp.actor(11);
select pg_temp.submit(44);
select pg_temp.actor(15);
select lives_ok($$select pg_temp.review(44,'approved',null)$$,'Routine-only review requires independent management');
select throws_ok($$select pg_temp.draft(45,31,3,11)$$,'23514',null,'An approved plan cannot gain another revision');

-- A real approval-eligible manager can review an objective plan. Changing the
-- author's role later must never enable self-approval.
select pg_temp.item(67,42,52,12,'single','2026-01-02');
select pg_temp.actor(12);
select pg_temp.submit(42);
select set_config('request.jwt.claim.role','service_role',true);
update public.profiles set role='management' where id=pg_temp.wid(12);
select pg_temp.actor(12);
select throws_ok($$select pg_temp.review(42,'approved',null)$$,'42501',null,'Role change cannot enable self-review');
select pg_temp.actor(15);
insert into public.goal_approvers(profile_id,created_by) values (pg_temp.wid(15),pg_temp.wid(19));
select lives_ok($$select pg_temp.review(42,'approved',null)$$,'Named goal approver with management role may review objectives');
select is((select count(*) from public.weekly_plan_goal_links),0::bigint,'Review alone cannot publish a goal link');
select is((select count(*) from public.weekly_plan_task_links),0::bigint,'Review alone cannot publish a task occurrence');

select col_is_unique('public','weekly_plan_goal_links','goal_id','One source for each operational goal');
select col_is_unique('public','weekly_plan_task_links','task_id','One source for each operational task');
select col_is_pk('public','weekly_plan_task_links',array['item_id','execution_date'],'One publication per source occurrence');
select fk_ok('public','weekly_plan_goal_links','goal_id','public','goals','id','Trace points to existing goals');
select fk_ok('public','weekly_plan_task_links','task_id','public','tasks','id','Trace points to existing tasks');
select is((select count(*) from public.goals where department_id=pg_temp.wid(1)),0::bigint,'Foundation review creates no operational goals');
select is((select count(*) from public.tasks where department_id=pg_temp.wid(1)),0::bigint,'Foundation review creates no operational tasks');
select * from finish();
rollback;
