import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { resolveDepartmentSupervisor } from "../src/lib/department-supervision";

test("مشرف القسم الوحيد يختار تلقائيًا دون إظهار قائمة", () => {
  assert.deepEqual(
    resolveDepartmentSupervisor(
      { supervisionMode: "single" },
      [{ id: "supervisor-1" }],
    ),
    { state: "automatic", supervisorId: "supervisor-1" },
  );
});

test("القسم متعدد المشرفين يطلب الاختيار فقط عند وجود أكثر من مشرف", () => {
  assert.equal(
    resolveDepartmentSupervisor(
      { supervisionMode: "multiple" },
      [{ id: "supervisor-1" }],
    ).state,
    "automatic",
  );
  assert.equal(
    resolveDepartmentSupervisor(
      { supervisionMode: "multiple" },
      [{ id: "supervisor-1" }, { id: "supervisor-2" }],
    ).state,
    "selection_required",
  );
});

test("يمنع الإسناد للقسم بلا مشرف وينبه عند تعارض النمط", () => {
  assert.equal(
    resolveDepartmentSupervisor({ supervisionMode: "single" }, []).state,
    "no_supervisor",
  );
  assert.equal(
    resolveDepartmentSupervisor(
      { supervisionMode: "single" },
      [{ id: "supervisor-1" }, { id: "supervisor-2" }],
    ).state,
    "configuration_error",
  );
});

test("ترحيل Supabase يحفظ النمط ويفرض عدد المشرفين على الخادم", () => {
  const migration = readFileSync(
    "supabase/migrations/202608010003_department_supervision_mode.sql",
    "utf8",
  );
  assert.match(migration, /department_supervision_mode/);
  assert.match(migration, /supervision_mode/);
  assert.match(migration, /active_supervisors/);
  assert.match(migration, /validate_task_department_supervision/);
});
