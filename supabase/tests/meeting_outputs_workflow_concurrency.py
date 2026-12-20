"""Run RPC races inside a network-isolated local Docker PostgreSQL container.

Usage: python3 meeting_outputs_workflow_concurrency.py CONTAINER IDLE_TEMPLATE_DB
The template must include phases 2.A and 2.B. Only a new disposable clone is written.
"""
import json
import re
import subprocess
import sys
import time
import uuid
from concurrent.futures import ThreadPoolExecutor

container, template = sys.argv[1:]
if not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]*", template):
    raise ValueError("Invalid template database name")
network = subprocess.check_output(["docker", "inspect", "--format", "{{.HostConfig.NetworkMode}}", container], text=True)
if network.strip() != "none":
    raise ValueError("A dedicated network-isolated container is required")
db = "meeting_rpc_race_" + uuid.uuid4().hex
docker = ["docker", "exec", "-i", container]
psql = docker + ["psql", "-XwqAt", "-h", "/var/run/postgresql", "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1"]
supervisor, manager, department = (str(uuid.uuid4()) for _ in range(3))


def query(sql):
    return subprocess.run(psql, input=sql, text=True, capture_output=True, check=True, timeout=20).stdout.strip()


def transaction(actor, label, expression):
    return f"""\\set VERBOSITY verbose
begin;
set local statement_timeout='12s';
set local application_name='{label}';
set local role authenticated;
set local request.jwt.claim.sub='{actor}';
select {expression};
"""


def race(label, actor, a, b, should_wait=True, expected_error=None):
    """Hold A open. Start B and observe its lock wait or its independent commit."""
    left = subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        left.stdin.write(transaction(actor, "meeting_rpc_a", a) + "select 78123;\n")
        left.stdin.flush()
        observe("state='idle in transaction' and query='select 78123;'", "meeting_rpc_a")
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(subprocess.run, psql, input=transaction(actor, "meeting_rpc_b", b) + "commit;",
                                 text=True, capture_output=True, timeout=18)
            if should_wait:
                observe("exists(select from pg_stat_activity a where a.application_name='meeting_rpc_a' "
                        "and a.datname=current_database() and a.pid=any(pg_blocking_pids(b.pid)))", "meeting_rpc_b")
            else:
                assert future.result(timeout=8).returncode == 0
            left.stdin.write("commit;\n")
            left.stdin.close()
            assert left.wait(timeout=12) == 0, left.stderr.read()
            reply_a = json.loads(left.stdout.readline())
            right = future.result(timeout=15)
        if expected_error:
            assert right.returncode and expected_error in right.stderr, right.stderr
            reply_b = None
        else:
            assert right.returncode == 0, right.stderr
            reply_b = json.loads(right.stdout.strip())
        print("PASS", label, flush=True)
        return reply_a, reply_b
    finally:
        if left.poll() is None:
            left.stdin.close()
            left.wait(timeout=15)


def observe(condition, app):
    for _ in range(80):
        if query(f"select exists(select from pg_stat_activity b where datname=current_database() "
                 f"and application_name='{app}' and {condition})") == "t":
            return
        time.sleep(0.025)
    raise AssertionError(f"Did not observe {app}: {condition}")


def key():
    return str(uuid.uuid4())


def create(request):
    return f"public.create_meeting_output('2026-01-01','2026-03-05','{request}')"


def save(meeting, title):
    data = json.dumps([{"client_id": key(), "title": title}])
    return f"public.save_meeting_output_working('{meeting}',0,'2026-03-05','{data}','{key()}')"


def run():
    query(f"""begin;
    insert into public.departments(id,name,slug) values('{department}','Race department','meeting-rpc-race');
    insert into auth.users(id,email,aud,role,created_at,updated_at) values
      ('{supervisor}','race-s@example.invalid','authenticated','authenticated',now(),now()),
      ('{manager}','race-m@example.invalid','authenticated','authenticated',now(),now());
    set local request.jwt.claim.role='service_role';
    update public.profiles set role='department_supervisor',department_id='{department}',is_active=true where id='{supervisor}';
    update public.profiles set role='management',is_active=true where id='{manager}'; commit;""")
    one, two = race("independent creates commit concurrently", supervisor, create(key()), create(key()), should_wait=False)
    assert one["meeting_id"] != two["meeting_id"]
    same = create(key())
    three, replay = race("identical concurrent create replays the winner", supervisor, same, same)
    assert three == replay
    assert query(f"select count(*) from private.meeting_outputs where department_id='{department}'") == "3"
    meeting = one["meeting_id"]
    race("one edit succeeds, the waiting edit gets STALE_EDIT", supervisor,
         save(meeting, "first"), save(meeting, "second"), expected_error="PT409: STALE_EDIT")
    assert query(f"select title from private.meeting_output_points where output_id='{meeting}'") == "first"
    query(transaction(supervisor, "submit", f"public.submit_meeting_output('{meeting}',1,'{key()}')") + "commit;")
    race("approval wins over a simultaneous return", manager,
         f"public.review_meeting_output('{meeting}',1,'approve',null,'{key()}')",
         f"public.review_meeting_output('{meeting}',1,'return','update','{key()}')", expected_error="PT409: FINAL_APPROVED")
    assert query(f"select review_state from private.meeting_outputs where id='{meeting}'") == "approved"
    assert query(f"select count(*) from private.meeting_output_request_receipts where output_id='{meeting}'") == "4"


subprocess.run(docker + ["createdb", "-h", "/var/run/postgresql", "-U", "supabase_admin", "-O", "postgres", "-T", template, db], check=True)
try:
    run()
finally:
    subprocess.run(docker + ["dropdb", "-h", "/var/run/postgresql", "-U", "supabase_admin", db], check=True)
