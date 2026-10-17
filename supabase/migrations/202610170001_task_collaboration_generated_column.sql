begin;

alter table public.tasks
  add column is_shared boolean
  generated always as (
    requesting_department_id is distinct from executing_department_id
    or routing_status is distinct from
      'not_required'::public.task_routing_status
  ) stored;

comment on column public.tasks.is_shared is
  'Canonical task collaboration flag derived from department ownership and routing state.';

commit;
