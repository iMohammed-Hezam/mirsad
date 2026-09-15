begin;

create extension if not exists pgtap with schema extensions;
select no_plan();

insert into public.departments (id, name, slug, display_order)
values
  ('a1000000-0000-4000-8000-000000000001', 'قسم إشعار الإسناد أ', 'assignment-notification-a', 951),
  ('a1000000-0000-4000-8000-000000000002', 'قسم إشعار الإسناد ب', 'assignment-notification-b', 952),
  ('a1000000-0000-4000-8000-000000000003', 'قسم إشعار الإسناد ج', 'assignment-notification-c', 953);

insert into auth.users (id, email, aud, role, created_at, updated_at)
values
  ('a2000000-0000-4000-8000-000000000001', 'assignment-supervisor-a@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('a2000000-0000-4000-8000-000000000002', 'assignment-supervisor-b@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('a2000000-0000-4000-8000-000000000003', 'assignment-employee-b1@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('a2000000-0000-4000-8000-000000000004', 'assignment-employee-b2@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('a2000000-0000-4000-8000-000000000005', 'assignment-unrelated-b@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('a2000000-0000-4000-8000-000000000006', 'assignment-employee-c@example.invalid', 'authenticated', 'authenticated', now(), now());

select set_config('request.jwt.claim.role', 'service_role', true);
update public.profiles as profile
set full_name = fixture.full_name,
    username = fixture.username,
    role = fixture.role::public.app_role,
    department_id = fixture.department_id,
    is_active = true
from (values
  ('a2000000-0000-4000-8000-000000000001'::uuid, 'مشرف الإرسال أ', 'assignment-supervisor-a', 'department_supervisor', 'a1000000-0000-4000-8000-000000000001'::uuid),
  ('a2000000-0000-4000-8000-000000000002'::uuid, 'مشرف التنفيذ ب', 'assignment-supervisor-b', 'department_supervisor', 'a1000000-0000-4000-8000-000000000002'::uuid),
  ('a2000000-0000-4000-8000-000000000003'::uuid, 'موظف الإشعار ب 1', 'assignment-employee-b1', 'employee', 'a1000000-0000-4000-8000-000000000002'::uuid),
  ('a2000000-0000-4000-8000-000000000004'::uuid, 'موظف الإشعار ب 2', 'assignment-employee-b2', 'employee', 'a1000000-0000-4000-8000-000000000002'::uuid),
  ('a2000000-0000-4000-8000-000000000005'::uuid, 'موظف غير مسند ب', 'assignment-unrelated-b', 'employee', 'a1000000-0000-4000-8000-000000000002'::uuid),
  ('a2000000-0000-4000-8000-000000000006'::uuid, 'موظف خارج النطاق ج', 'assignment-employee-c', 'employee', 'a1000000-0000-4000-8000-000000000003'::uuid)
) as fixture(id, full_name, username, role, department_id)
where profile.id = fixture.id;
select set_config('request.jwt.claim.role', '', true);

select set_config('mirsad.task_routing_transition', 'allowed', true);
insert into public.tasks (
  id, title, notes, department_id, parent_task_id,
  requesting_department_id, executing_department_id,
  requested_executing_department_id, responsible_supervisor_id,
  execution_mode, goal_id, planned_date, due_date, priority, status,
  routing_status, deleted_at, created_by
) values
  (
    'a3000000-0000-4000-8000-000000000001', 'أب محلي لإشعار الإسناد', '',
    'a1000000-0000-4000-8000-000000000002', null,
    'a1000000-0000-4000-8000-000000000002',
    'a1000000-0000-4000-8000-000000000002', null,
    'a2000000-0000-4000-8000-000000000002', 'employee', null,
    '2099-11-01', '2099-11-10', 'medium', 'not_started',
    'not_required', null, 'a2000000-0000-4000-8000-000000000002'
  ),
  (
    'a3000000-0000-4000-8000-000000000002', 'أب موجه من أ إلى ب لإشعار الإسناد', '',
    'a1000000-0000-4000-8000-000000000001', null,
    'a1000000-0000-4000-8000-000000000001',
    'a1000000-0000-4000-8000-000000000002',
    'a1000000-0000-4000-8000-000000000002',
    'a2000000-0000-4000-8000-000000000002', 'supervisor', null,
    '2099-11-01', '2099-11-10', 'medium', 'not_started',
    'routed_external', null, 'a2000000-0000-4000-8000-000000000001'
  );
select set_config('mirsad.task_routing_transition', '', true);

create function pg_temp.sqlstate_of(p_sql text)
returns text
language plpgsql
as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlstate;
end;
$$;

create function pg_temp.create_assignment_task(
  p_title text,
  p_parent_task_id uuid,
  p_assignee_ids uuid[]
)
returns jsonb
language plpgsql
as $$
declare
  v_result jsonb;
begin
  perform set_config('request.jwt.claim.sub', 'a2000000-0000-4000-8000-000000000002', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  select public.create_task_with_assignees(
    p_title,
    '',
    'a1000000-0000-4000-8000-000000000002',
    p_parent_task_id,
    null,
    '2099-11-02',
    '2099-11-09',
    'medium',
    'not_started',
    'employee',
    p_assignee_ids,
    false,
    null
  ) into v_result;
  reset role;
  return v_result;
exception when others then
  reset role;
  raise;
end;
$$;

create temporary table assignment_results (
  result_name text primary key,
  payload jsonb not null
);

insert into assignment_results (result_name, payload)
values
  (
    'normal',
    pg_temp.create_assignment_task(
      'مهمة عادية بإشعار إسناد',
      null,
      array['a2000000-0000-4000-8000-000000000003']::uuid[]
    )
  ),
  (
    'local-detail',
    pg_temp.create_assignment_task(
      'مهمة تفصيلية محلية بإشعار إسناد',
      'a3000000-0000-4000-8000-000000000001',
      array['a2000000-0000-4000-8000-000000000003']::uuid[]
    )
  ),
  (
    'cross-detail',
    pg_temp.create_assignment_task(
      'مهمة تفصيلية موجهة بإشعار إسناد',
      'a3000000-0000-4000-8000-000000000002',
      array['a2000000-0000-4000-8000-000000000003']::uuid[]
    )
  ),
  (
    'multi',
    pg_temp.create_assignment_task(
      'مهمة متعددة المنفذين بإشعار إسناد',
      null,
      array[
        'a2000000-0000-4000-8000-000000000003',
        'a2000000-0000-4000-8000-000000000004',
        'a2000000-0000-4000-8000-000000000004',
        'a2000000-0000-4000-8000-000000000002'
      ]::uuid[]
    )
  ),
  (
    'self',
    pg_temp.create_assignment_task(
      'مهمة إسناد ذاتي دون إشعار',
      null,
      array['a2000000-0000-4000-8000-000000000002']::uuid[]
    )
  );

select is(
  (
    select count(*)
    from public.notifications as notification
    join public.tasks as task on task.id = notification.task_id
    where task.title = 'مهمة عادية بإشعار إسناد'
      and notification.notification_type = 'task_assigned'
      and notification.recipient_id = 'a2000000-0000-4000-8000-000000000003'
  ),
  1::bigint,
  'normal task creates one assignment notification for its assignee'
);

select is(
  (
    select count(*)
    from public.notifications as notification
    join public.tasks as child on child.id = notification.task_id
    where child.title = 'مهمة تفصيلية محلية بإشعار إسناد'
      and child.parent_task_id = 'a3000000-0000-4000-8000-000000000001'
      and notification.notification_type = 'task_assigned'
      and notification.recipient_id = 'a2000000-0000-4000-8000-000000000003'
  ),
  1::bigint,
  'local detail creates one notification referencing the child'
);

select is(
  (
    select count(*)
    from public.notifications as notification
    join public.tasks as child on child.id = notification.task_id
    where child.title = 'مهمة تفصيلية موجهة بإشعار إسناد'
      and child.parent_task_id = 'a3000000-0000-4000-8000-000000000002'
      and child.requesting_department_id = 'a1000000-0000-4000-8000-000000000001'
      and child.executing_department_id = 'a1000000-0000-4000-8000-000000000002'
      and notification.notification_type = 'task_assigned'
      and notification.recipient_id = 'a2000000-0000-4000-8000-000000000003'
  ),
  1::bigint,
  'routed cross-department detail notifies Employee B using the child task ID'
);

select is(
  (
    select count(*)
    from public.notifications
    where notification_type = 'task_assigned'
      and task_id in (
        'a3000000-0000-4000-8000-000000000001',
        'a3000000-0000-4000-8000-000000000002'
      )
  ),
  0::bigint,
  'assignment notifications never reference either parent task'
);

select is(
  (
    select count(*)
    from public.notifications as notification
    join public.tasks as task on task.id = notification.task_id
    where task.title = 'مهمة تفصيلية موجهة بإشعار إسناد'
      and notification.recipient_id in (
        'a2000000-0000-4000-8000-000000000001',
        'a2000000-0000-4000-8000-000000000005'
      )
  ),
  0::bigint,
  'sender Supervisor A and unrelated Department B users are not notified'
);

select is(
  (
    select count(*)
    from public.notifications as notification
    join public.tasks as task on task.id = notification.task_id
    where task.title = 'مهمة متعددة المنفذين بإشعار إسناد'
      and notification.notification_type = 'task_assigned'
  ),
  2::bigint,
  'multi-assignee input creates one notification per unique non-self assignee'
);

select is(
  (
    select count(distinct notification.recipient_id)
    from public.notifications as notification
    join public.tasks as task on task.id = notification.task_id
    where task.title = 'مهمة متعددة المنفذين بإشعار إسناد'
      and notification.notification_type = 'task_assigned'
  ),
  2::bigint,
  'duplicate assignee input does not duplicate a notification'
);

select is(
  (
    select count(*)
    from public.notifications as notification
    join public.tasks as task on task.id = notification.task_id
    where task.title in (
        'مهمة متعددة المنفذين بإشعار إسناد',
        'مهمة إسناد ذاتي دون إشعار'
      )
      and notification.recipient_id = 'a2000000-0000-4000-8000-000000000002'
      and notification.notification_type = 'task_assigned'
  ),
  0::bigint,
  'the creating supervisor does not receive a self-assignment notification'
);

select is(
  (
    select count(*)
    from public.task_activity_events as activity
    join public.tasks as task on task.id = activity.task_id
    where task.title = 'مهمة متعددة المنفذين بإشعار إسناد'
      and activity.event_type = 'assigned'
  ),
  3::bigint,
  'existing assignment activity remains exactly once per normalized assignee'
);

select set_config('request.jwt.claim.sub', 'a2000000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select public.create_task_assignment_notifications(
  (select id from public.tasks where title = 'مهمة عادية بإشعار إسناد')
);
reset role;

select is(
  (
    select count(*)
    from public.notifications as notification
    join public.tasks as task on task.id = notification.task_id
    where task.title = 'مهمة عادية بإشعار إسناد'
      and notification.notification_type = 'task_assigned'
  ),
  1::bigint,
  'replaying the narrow helper is idempotent'
);

select is(
  pg_temp.sqlstate_of($$select pg_temp.create_assignment_task(
    'مهمة منفذها غير صالح',
    null,
    array['a2000000-0000-4000-8000-000000000006']::uuid[]
  )$$),
  '23514',
  'an out-of-scope assignee fails task creation'
);

select is(
  (select count(*) from public.tasks where title = 'مهمة منفذها غير صالح'),
  0::bigint,
  'invalid assignee failure rolls back the task'
);
select is(
  (
    select count(*)
    from public.notifications as notification
    join public.tasks as task on task.id = notification.task_id
    where task.title = 'مهمة منفذها غير صالح'
  ),
  0::bigint,
  'invalid assignee failure leaves no notification'
);

create function pg_temp.reject_assignment_notification()
returns trigger
language plpgsql
as $$
begin
  if new.notification_type = 'task_assigned'::public.app_notification_type then
    raise exception using errcode = 'P0001', message = 'forced assignment notification failure';
  end if;
  return new;
end;
$$;
create trigger assignment_notification_failure_fixture
before insert on public.notifications
for each row execute function pg_temp.reject_assignment_notification();

select is(
  pg_temp.sqlstate_of($$select pg_temp.create_assignment_task(
    'مهمة يجب أن تتراجع عند فشل الإشعار',
    null,
    array['a2000000-0000-4000-8000-000000000003']::uuid[]
  )$$),
  'P0001',
  'notification insertion failure aborts atomic task creation'
);
drop trigger assignment_notification_failure_fixture on public.notifications;

select is(
  (select count(*) from public.tasks where title = 'مهمة يجب أن تتراجع عند فشل الإشعار'),
  0::bigint,
  'notification failure rolls back the task row'
);
select is(
  (
    select count(*)
    from public.task_assignees as assignment
    join public.tasks as task on task.id = assignment.task_id
    where task.title = 'مهمة يجب أن تتراجع عند فشل الإشعار'
  ),
  0::bigint,
  'notification failure leaves no assignment row'
);
select is(
  (
    select count(*)
    from public.task_activity_events as activity
    join public.tasks as task on task.id = activity.task_id
    where task.title = 'مهمة يجب أن تتراجع عند فشل الإشعار'
  ),
  0::bigint,
  'notification failure leaves no assignment activity row'
);

select set_config('request.jwt.claim.sub', 'a2000000-0000-4000-8000-000000000003', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select is(
  (select count(*) from public.notifications where recipient_id <> auth.uid()),
  0::bigint,
  'notification RLS hides every other recipient from Employee B1'
);
select ok(
  (select count(*) from public.notifications where recipient_id = auth.uid()) > 0,
  'Employee B1 can read assignment notifications addressed to them'
);
reset role;

select * from finish();
rollback;
