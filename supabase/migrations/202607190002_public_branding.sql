-- Expose only the non-sensitive brand name used before authentication.
-- All operational settings remain protected by the existing RLS policies.

begin;

create or replace function public.get_public_branding()
returns table (
  system_name text,
  company_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.system_name, s.company_name
  from public.system_settings as s
  where s.singleton = true
  limit 1;
$$;

revoke all on function public.get_public_branding() from public;
grant execute on function public.get_public_branding() to anon, authenticated;

commit;

notify pgrst, 'reload schema';
