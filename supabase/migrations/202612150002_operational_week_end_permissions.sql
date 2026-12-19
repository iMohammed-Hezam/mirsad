-- Older installations may retain a direct grant to anon after revoking PUBLIC.
do $$
declare
  week_end constant regprocedure := 'public.operational_week_end(integer,integer)'::regprocedure;
begin
  revoke execute on function public.operational_week_end(integer, integer) from anon;

  -- REVOKE can warn without changing an ACL when the executor lacks grant rights.
  if has_function_privilege('anon', week_end, 'EXECUTE')
     or not has_function_privilege('authenticated', week_end, 'EXECUTE')
     or not has_function_privilege('service_role', week_end, 'EXECUTE') then
    raise exception using errcode = '42501',
      message = 'Unexpected effective EXECUTE privileges on public.operational_week_end(integer,integer)';
  end if;
end;
$$;
