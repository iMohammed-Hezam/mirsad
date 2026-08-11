import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  getUserOrganizationLabel,
  isDepartmentScopedRole,
  normalizeUserDepartmentIds,
} from "../src/lib/user-departments";

test("الموظف والمشرف يدعمان قسمًا أساسيًا وأقسامًا إضافية دون تكرار", () => {
  assert.equal(isDepartmentScopedRole("employee"), true);
  assert.equal(isDepartmentScopedRole("department_supervisor"), true);
  assert.deepEqual(
    normalizeUserDepartmentIds("employee", "marketing", [
      "technology",
      "marketing",
      "technology",
    ]),
    ["marketing", "technology"],
  );
});

test("الأدوار العامة لا تحتفظ بعضويات أقسام", () => {
  assert.equal(isDepartmentScopedRole("admin"), false);
  assert.equal(isDepartmentScopedRole("management"), false);
  assert.deepEqual(
    normalizeUserDepartmentIds("management", "marketing", ["technology"]),
    [],
  );
});

test("الجهة المعروضة تميز أدوار المنصة عن الإدارة العامة والقسم الفعلي", () => {
  assert.equal(getUserOrganizationLabel("super_admin"), "إدارة المنصة");
  assert.equal(getUserOrganizationLabel("admin"), "إدارة النظام");
  assert.equal(getUserOrganizationLabel("hr"), "الموارد البشرية");
  assert.equal(getUserOrganizationLabel("management"), "الإدارة العامة");
  assert.equal(getUserOrganizationLabel("employee", ["التسويق", "التقني"]), "التسويق، التقني");
  assert.equal(getUserOrganizationLabel("department_supervisor"), "غير محدد");
});

test("دعوة المستخدم تحفظ جميع الأقسام بعد التحقق منها على الخادم", () => {
  const route = readFileSync(
    new URL("../app/api/admin/invite/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(route, /departmentIds:\s*z/);
  assert.match(route, /normalizeUserDepartmentIds/);
  assert.match(route, /from\("profile_departments"\)/);
  assert.match(route, /profile_id:\s*invitation\.user\.id/);
});

test("دعوة المستخدم تتحقق من دور المدير بجلسته قبل إنشاء العميل الخادمي", () => {
  const route = readFileSync(
    new URL("../app/api/admin/invite/route.ts", import.meta.url),
    "utf8",
  );
  const profileCheck = route.indexOf('await authClient\n      .from("profiles")');
  const privilegedClient = route.indexOf("const adminClient = createSupabaseAdminClient()");
  assert.ok(profileCheck >= 0);
  assert.ok(privilegedClient > profileCheck);
});

test("واجهة إدارة المستخدمين تعرض دور الموظف والأقسام الإضافية", () => {
  const page = readFileSync(
    new URL("../src/features/admin/admin-pages.tsx", import.meta.url),
    "utf8",
  );
  assert.match(page, /الأقسام الإضافية/);
  assert.match(page, /القسم الأساسي/);
  assert.doesNotMatch(page, /candidateRole !== "employee"/);
});
