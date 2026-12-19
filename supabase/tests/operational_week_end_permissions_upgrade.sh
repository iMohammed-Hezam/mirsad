#!/usr/bin/env bash
# Run with the function owner or an authorized migration role on a local test DB.
# Each configuration, including its fixture grant, is rolled back on disconnect.
set -euo pipefail
unset PGHOSTADDR PGSERVICE PGSERVICEFILE
export PGHOST=${PGHOST:-/var/run/postgresql}
export PGDATABASE=${PGDATABASE:-postgres}
[[ $PGHOST == /* && $PGHOST != *,* && $PGDATABASE =~ ^[a-zA-Z0-9_]+$ ]] || exit 2
migration="$(dirname "$0")/../migrations/202612150002_operational_week_end_permissions.sql"
fn='public.operational_week_end(integer,integer)'

for direct in absent present; do
  if [[ $direct == present ]]; then
    fixture="grant execute on function $fn to anon"
    initial=t
  else
    fixture="revoke execute on function $fn from anon"
    initial=f
  fi
  # Compare both the function identity and owner with their transaction-start values.
  matrix="select has_function_privilege('anon',p.oid,'EXECUTE'),
                 has_function_privilege('authenticated',p.oid,'EXECUTE'),
                 has_function_privilege('service_role',p.oid,'EXECUTE'),
                 (p.oid,p.proowner) = (original.oid,original.proowner)
          from pg_proc p cross join original where p.oid='$fn'::regprocedure"
  result=$(psql -XwqAt -v ON_ERROR_STOP=1 \
    -c 'begin' \
    -c "create temporary table original as select oid,proowner from pg_proc where oid='$fn'::regprocedure" \
    -c "$fixture" -c "$matrix" -f "$migration" -c "$matrix" \
    -f "$migration" -c "$matrix" -c 'rollback')
  expected="$initial|t|t|t"$'\nf|t|t|t\nf|t|t|t'
  if [[ $result != "$expected" ]]; then
    echo "Unexpected privilege/ownership matrix (anon grant $direct): $result" >&2
    exit 1
  fi
  echo "PASS anon grant $direct: expected effective permissions, unchanged owner, repeatable migration"
done
