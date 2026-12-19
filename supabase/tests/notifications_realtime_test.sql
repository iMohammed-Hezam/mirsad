begin;

create extension if not exists pgtap with schema extensions;
select no_plan();

select is(
  (
    select count(*)
    from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'notifications'
  ),
  1::bigint,
  'notifications belongs to supabase_realtime exactly once'
);

create temporary table realtime_publication_baseline as
select
  (
    select count(*)
    from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
  ) as publication_members,
  (
    select count(*)
    from pg_catalog.pg_policies
    where schemaname = 'public'
      and tablename = 'notifications'
  ) as notification_policies;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'notifications'
  ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end;
$$;

select is(
  (
    select count(*)
    from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
  ),
  (select publication_members from realtime_publication_baseline),
  'retry preserves all publication membership without duplication'
);

select is(
  (
    select count(*)
    from pg_catalog.pg_policies
    where schemaname = 'public'
      and tablename = 'notifications'
  ),
  (select notification_policies from realtime_publication_baseline),
  'publication retry does not change notification RLS policies'
);

select is(
  (
    select relreplident::text
    from pg_catalog.pg_class
    where oid = 'public.notifications'::regclass
  ),
  'd'::text,
  'INSERT-only realtime keeps the default replica identity'
);

select ok(
  (
    select relrowsecurity
    from pg_catalog.pg_class
    where oid = 'public.notifications'::regclass
  ),
  'notifications RLS remains enabled'
);

insert into public.departments (id, name, slug, display_order)
values ('b1000000-0000-4000-8000-000000000001', 'قسم اختبار Realtime', 'realtime-notifications-test', 961);

insert into auth.users (id, email, aud, role, created_at, updated_at)
values
  ('b2000000-0000-4000-8000-000000000001', 'realtime-a@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('b2000000-0000-4000-8000-000000000002', 'realtime-b@example.invalid', 'authenticated', 'authenticated', now(), now());

select set_config('request.jwt.claim.role', 'service_role', true);
update public.profiles as profile
set full_name = fixture.full_name,
    username = fixture.username,
    role = 'department_supervisor'::public.app_role,
    department_id = 'b1000000-0000-4000-8000-000000000001',
    is_active = true
from (values
  ('b2000000-0000-4000-8000-000000000001'::uuid, 'مستخدم Realtime أ', 'realtime-a'),
  ('b2000000-0000-4000-8000-000000000002'::uuid, 'مستخدم Realtime ب', 'realtime-b')
) as fixture(id, full_name, username)
where profile.id = fixture.id;

insert into public.goals (
  id, title, description, goal_type, year,
  department_id, owner_id, start_date, end_date, created_by
) values (
  'b3000000-0000-4000-8000-000000000001',
  'هدف اختبار عزل Realtime',
  '',
  'annual',
  2099,
  'b1000000-0000-4000-8000-000000000001',
  'b2000000-0000-4000-8000-000000000002',
  '2099-01-01',
  '2099-12-31',
  'b2000000-0000-4000-8000-000000000001'
);

insert into public.notifications (
  id, notification_type, recipient_id, actor_id, goal_id, title, message
) values
  (
    'b4000000-0000-4000-8000-000000000001',
    'goal_approved',
    'b2000000-0000-4000-8000-000000000001',
    'b2000000-0000-4000-8000-000000000002',
    'b3000000-0000-4000-8000-000000000001',
    'إشعار أ',
    'مرئي للمستخدم أ فقط'
  ),
  (
    'b4000000-0000-4000-8000-000000000002',
    'goal_approved',
    'b2000000-0000-4000-8000-000000000002',
    'b2000000-0000-4000-8000-000000000001',
    'b3000000-0000-4000-8000-000000000001',
    'إشعار ب',
    'مرئي للمستخدم ب فقط'
  );
select set_config('request.jwt.claim.role', '', true);

select set_config('request.jwt.claim.sub', 'b2000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select is(
  (
    select count(*)
    from public.notifications
    where id in (
      'b4000000-0000-4000-8000-000000000001',
      'b4000000-0000-4000-8000-000000000002'
    )
  ),
  1::bigint,
  'user A can select only the notification addressed to A'
);
select ok(
  exists (
    select 1 from public.notifications
    where id = 'b4000000-0000-4000-8000-000000000001'
  ),
  'user A can select notification A'
);
select ok(
  not exists (
    select 1 from public.notifications
    where id = 'b4000000-0000-4000-8000-000000000002'
  ),
  'user A cannot select notification B'
);
reset role;

select set_config('request.jwt.claim.sub', 'b2000000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select is(
  (
    select count(*)
    from public.notifications
    where id in (
      'b4000000-0000-4000-8000-000000000001',
      'b4000000-0000-4000-8000-000000000002'
    )
  ),
  1::bigint,
  'user B can select only the notification addressed to B'
);
select ok(
  exists (
    select 1 from public.notifications
    where id = 'b4000000-0000-4000-8000-000000000002'
  ),
  'user B can select notification B'
);
select ok(
  not exists (
    select 1 from public.notifications
    where id = 'b4000000-0000-4000-8000-000000000001'
  ),
  'user B cannot select notification A'
);
reset role;

select * from finish();
rollback;
