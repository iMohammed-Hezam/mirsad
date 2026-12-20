begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

create function pg_temp.sid(label text) returns uuid language sql immutable as $$
  select md5('seasons-p1a:' || label)::uuid
$$;
create function pg_temp.sign_in(label text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', pg_temp.sid(label)::text, true);
  select set_config('request.jwt.claim.role', 'authenticated', true);
$$;

insert into public.departments (id, name, slug, display_order)
select pg_temp.sid(label), label, label, 980 + n
from unnest(array['season-primary', 'season-secondary', 'season-other']) with ordinality d(label,n);
create temp table actors (label text, role public.app_role, department text);
insert into actors values
  ('management', 'management', null), ('admin', 'admin', null), ('support', 'super_admin', null),
  ('hr', 'hr', null), ('supervisor', 'department_supervisor', 'season-primary'),
  ('other-supervisor', 'department_supervisor', 'season-other'),
  ('employee', 'employee', 'season-primary'), ('peer', 'employee', 'season-secondary'),
  ('inactive', 'management', null);
insert into auth.users (id, email, aud, role, created_at, updated_at)
select pg_temp.sid(label), 'season-' || label || '@example.invalid', 'authenticated', 'authenticated', now(), now()
from actors;
select set_config('request.jwt.claim.role', 'service_role', true);
update public.profiles p set role = a.role, department_id = pg_temp.sid(a.department),
  is_active = a.label <> 'inactive', full_name = 'Season ' || a.label
from actors a where p.id = pg_temp.sid(a.label);
insert into public.profile_departments (profile_id, department_id)
values (pg_temp.sid('supervisor'), pg_temp.sid('season-secondary'));

-- Invoker helper exercises the public RPC with all collection arguments.
create function pg_temp.save(
  label text, revision bigint default 0, state text default 'published',
  pattern text default 'once', first_date date default '2028-02-29', last_date date default null,
  shops uuid[] default '{}', departments uuid[] default '{}', employees uuid[] default '{}',
  dates jsonb default '[]', rules jsonb default '[]'
) returns bigint language sql as $$
  select public.save_season(pg_temp.sid(label), revision, label, '', state, pattern,
    first_date, last_date, shops, departments, employees, dates, rules)
$$;

set local role authenticated;
select pg_temp.sign_in('management');
select ok(public.can_manage_seasons(), 'management has explicit seasons permission');
insert into public.stores (slug, name) values ('season-shop', 'Test shop'), ('unused-shop', 'Unused shop');
select is(pg_temp.save('shared', pattern => 'hijri_manual', first_date => null,
  shops => array[(select id from public.stores where slug = 'season-shop')],
  departments => array[pg_temp.sid('season-secondary')], employees => array[pg_temp.sid('employee')],
  dates => '[{"hijri_year":1450,"starts_on":"2028-12-01"},{"hijri_year":1451,"starts_on":"2029-11-20"}]',
  rules => '[{"days_before":7,"notify_at":"09:00","enabled":true}]'), 1::bigint, 'save header, stores, audience, years and rule together');
select is(pg_temp.save('empty'), 1::bigint, 'published season can have an empty audience');
select is(pg_temp.save('draft', state => 'draft', employees => array[pg_temp.sid('employee')]), 1::bigint, 'draft with audience');
select is(pg_temp.save('archived', state => 'archived', departments => array[pg_temp.sid('season-secondary')]), 1::bigint, 'archived with audience');
select is(pg_temp.save('fixed', pattern => 'gregorian_annual'), 1::bigint, 'fixed Gregorian annual date can be February 29');
select is(pg_temp.save('year-boundary', pattern => 'gregorian_annual', first_date => '2028-12-30',
  last_date => '2029-01-02'), 1::bigint, 'annual season can span New Year');
select is((select timezone from public.seasons where id = pg_temp.sid('fixed')), 'Asia/Riyadh', 'dates and rule times use Riyadh');
select ok(exists (select 1 from public.season_notification_rules where season_id = pg_temp.sid('shared')
  and days_before = 7 and notify_at = '09:00' and enabled), 'management reads stored rule');
select throws_ok($$select pg_temp.save('shared')$$, '23505', null, 'repeated creation cannot duplicate or replace');
select throws_ok($$select pg_temp.save('shared', 2)$$, '40001', null, 'stale version rejected');
select throws_ok($$select pg_temp.save('shared', 1, rules => '[{"days_before":-1,"notify_at":"09:00","enabled":true}]')$$,
  '23514', null, 'late failure rolls back a replacement');
select ok((select version = 1 and recurrence = 'hijri_manual' from public.seasons where id = pg_temp.sid('shared'))
  and (select count(*) = 2 from public.season_hijri_dates where season_id = pg_temp.sid('shared'))
  and exists (select 1 from public.season_employee_targets where season_id = pg_temp.sid('shared'))
  and exists (select 1 from public.season_supervisor_departments where season_id = pg_temp.sid('shared'))
  and exists (select 1 from public.season_stores where season_id = pg_temp.sid('shared'))
  and exists (select 1 from public.season_notification_rules where season_id = pg_temp.sid('shared')), 'all six parts of the original save survive failure');

select throws_ok($$select pg_temp.save('bad', employees => array[pg_temp.sid('hr')])$$, '23514', null, 'reject nonemployee target');
select throws_ok($$select pg_temp.save('bad', employees => array[pg_temp.sid('employee'), pg_temp.sid('employee')])$$,
  '23505', null, 'duplicate employee targets rejected');
select throws_ok($$select pg_temp.save('bad', departments => array[pg_temp.sid('absent')])$$, '23514', null, 'reject invalid department');
select throws_ok($$select pg_temp.save('bad', shops => array[pg_temp.sid('absent')])$$, '23503', null, 'reject invalid store');
select throws_ok($$select pg_temp.save('bad', last_date => '2028-02-01')$$, '23514', null, 'reject reversed dates');
select throws_ok($$select pg_temp.save('bad', first_date => null)$$, '23514', null, 'one-time date is required');
select throws_ok($$select pg_temp.save('bad', pattern => 'hijri_manual')$$, '23514', null, 'published Hijri requires manual entries');
select throws_ok($$select pg_temp.save('bad', dates => '[{"hijri_year":1450,"starts_on":"2028-12-01"}]')$$,
  '23503', null, 'one-time Gregorian season cannot have Hijri rows');
select throws_ok($$select pg_temp.save('bad', first_date => null, pattern => 'hijri_manual',
  dates => '[{"hijri_year":1450,"starts_on":"2028-12-01"},{"hijri_year":1450,"starts_on":"2028-12-02"}]')$$,
  '23505', null, 'manual dates unique per Hijri year');
select throws_ok($$select pg_temp.save('bad', rules => '[{"days_before":1,"enabled":true}]')$$, '23502', null, 'rule requires a local send time');
select throws_ok($$select pg_temp.save('bad', employees => null)$$, '22023', null, 'missing collection is not an empty replacement');
select is((select count(*) from public.seasons where id = pg_temp.sid('bad')), 0::bigint, 'invalid creates leave no season');
select ok(not exists (
  select 1 from unnest(array['seasons','season_stores','season_hijri_dates','season_supervisor_departments',
    'season_employee_targets','season_notification_rules']) t(name)
  where has_table_privilege('authenticated', 'public.' || name, 'INSERT, UPDATE, DELETE, TRUNCATE')
), 'writes to seasons and children require the atomic RPC even for managers');

select pg_temp.sign_in('admin');
select is(pg_temp.save('fixed', 1), 2::bigint, 'admin can manage seasons');
select is((select updated_by from public.seasons where id = pg_temp.sid('fixed')), pg_temp.sid('admin'), 'saving actor recorded');
select pg_temp.sign_in('supervisor');
select is((select array_agg(title) from public.seasons), array['shared'], 'supervisor reads published season via secondary department only');
select is((select count(*) from public.season_hijri_dates), 2::bigint, 'can read both manual occurrences');
select is((select array_agg(slug) from public.stores), array['season-shop'], 'only associated store is visible');
select is((select count(*) from public.season_supervisor_departments), 0::bigint, 'department target lists are private');
select throws_ok($$select pg_temp.save('unauthorized')$$, '42501', null, 'supervisor cannot save');
select pg_temp.sign_in('employee');
select ok(public.can_read_season(pg_temp.sid('shared'))
  and not public.can_read_season(pg_temp.sid('draft'))
  and not public.can_read_season(pg_temp.sid('empty'))
  and not public.can_read_season(pg_temp.sid('nonexistent')), 'direct read check reveals only visible seasons, including for a targeted draft');
select is((select array_agg(title) from public.seasons), array['shared'], 'explicit employee can read published season only');
select is((select count(*) from public.season_employee_targets), 0::bigint, 'employee target lists are private');
select throws_ok($$select pg_temp.save('shared', 1)$$, '42501', null, 'target employee cannot edit the season');
select is((select count(*) from public.season_notification_rules), 0::bigint, 'reminder settings are private');
select throws_ok($$insert into public.stores (slug, name) values ('denied', 'Denied')$$, '42501', null, 'employee cannot create a store');
select pg_temp.sign_in('peer');
select is((select count(*) from public.seasons), 0::bigint, 'department membership alone grants employee no access');
select is((select count(*) from public.season_stores), 0::bigint, 'inaccessible season-store links are hidden');
select is((select count(*) from public.season_hijri_dates), 0::bigint, 'inaccessible occurrences are hidden');
select pg_temp.sign_in('other-supervisor');
select is((select count(*) from public.seasons), 0::bigint, 'unrelated supervisor has no audience access');
select pg_temp.sign_in('hr');
select ok(not public.can_manage_seasons() and not exists (select 1 from public.seasons), 'HR has no default access');
select pg_temp.sign_in('inactive');
select ok(not public.can_manage_seasons() and not exists (select 1 from public.seasons), 'inactive manager has no access');
select pg_temp.sign_in('support');
select ok(not public.can_manage_seasons() and not exists (select 1 from public.seasons), 'super admin outside support has no access');
select throws_ok($$select pg_temp.save('unauthorized')$$, '42501', null, 'super admin outside support cannot write');
select count(*) from public.start_support_access('Season fixture support session', 15);
select is(pg_temp.save('fixed', 2, state => 'archived'), 3::bigint, 'active support session permits management');
select count(*) from public.end_support_access();
select ok(not public.can_manage_seasons() and not exists (select 1 from public.seasons), 'ending support removes read and manage access');

reset role;
insert into public.support_access_sessions (super_admin_id, reason, started_at, expires_at)
values (pg_temp.sid('support'), 'Expired fixture support session', now() - interval '2 hours', now() - interval '1 hour');
set local role authenticated;
select ok(not public.can_manage_seasons() and not exists (select 1 from public.seasons), 'expired support session grants no access');
reset role;
update public.departments set is_active = false where id = pg_temp.sid('season-secondary');
set local role authenticated;
select pg_temp.sign_in('supervisor');
select is((select count(*) from public.seasons), 0::bigint, 'inactive secondary department grants no access');
select pg_temp.sign_in('management');
select is(pg_temp.save('shared', 1), 2::bigint, 'replace Hijri series and all targets with one-time season and empty audience');
select ok(not exists (select 1 from public.season_hijri_dates where season_id = pg_temp.sid('shared'))
  and not exists (select 1 from public.season_notification_rules where season_id = pg_temp.sid('shared'))
  and not exists (select 1 from public.season_stores where season_id = pg_temp.sid('shared')), 'calendar, store and rule replacement clears removed rows');
select pg_temp.sign_in('employee');
select is((select count(*) from public.seasons), 0::bigint, 'removing employee target revokes access immediately');
reset role;
select ok(not has_function_privilege('anon', 'public.save_season(uuid,bigint,text,text,text,text,date,date,uuid[],uuid[],uuid[],jsonb,jsonb)', 'EXECUTE')
  and not has_table_privilege('anon', 'public.seasons', 'SELECT'), 'anonymous clients have no read or save access');
select ok(not exists (
  select 1 from pg_roles r where r.rolname in ('anon','authenticated','authenticator','service_role')
  and has_schema_privilege(r.oid, 'private', 'CREATE')
), 'application roles have no CREATE privilege in private');
select ok(not has_schema_privilege('authenticated', 'private', 'USAGE'),
  'reading seasons needs no authenticated access to the private schema');
select ok(not has_function_privilege('anon','public.can_read_season(uuid)','EXECUTE')
  and not has_function_privilege('service_role','public.can_read_season(uuid)','EXECUTE')
  and has_function_privilege('authenticated','public.can_read_season(uuid)','EXECUTE'),
  'only the authenticated API role can invoke the season read check');
select * from finish();
rollback;
