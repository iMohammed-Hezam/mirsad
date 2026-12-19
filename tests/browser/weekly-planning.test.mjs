// Opt-in: use only the isolated local Supabase project and its three synthetic accounts.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";

const app = new URL(process.env.WEEKLY_APP_URL ?? "http://127.0.0.1:4382");
const db = new URL(process.env.WEEKLY_DB_URL ?? "http://127.0.0.1:58571");
for (const u of [app, db])
  assert.ok(u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname));
const pass = process.env.WEEKLY_TEST_PASSWORD;
const publicKey = process.env.WEEKLY_TEST_PUBLIC_KEY;
const output = process.env.WEEKLY_SCREENSHOTS;
const { chromium } = createRequire(import.meta.url)("playwright");

const button = (p, name) => p.getByRole("button", { name, exact: true });
const planning = (p) => p.goto(new URL("/plan-setup", app).href);
const data = async (query) => {
  const r = await query;
  assert.equal(r.error, null, r.error?.message);
  return r.data;
};
async function signIn(browser, role, width) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(45000);
  const requests = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.origin === db.origin && u.pathname.startsWith("/rest/v1/")) requests.push(u.pathname.slice(9));
  });
  await page.goto(new URL("/login", app).href);
  await page.locator("input[type=email]").fill(role + "@weekly.example.test");
  await page.locator("input[type=password]").fill(pass);
  await button(page, "دخول إلى النظام").click();
  await page.waitForURL((u) => u.pathname !== "/login", { timeout: 90000 });
  assert.equal(requests.filter((n) => n.includes("weekly_plan")).length, 0);
  return { page, requests };
}
async function api(role) {
  const client = createClient(db.href, publicKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  await data(client.auth.signInWithPassword({ email: role + "@weekly.example.test", password: pass }));
  return client;
}
async function openRegisterRow(page, row) {
  const more = button(page, "عرض المزيد");
  await row.or(more).first().waitFor();
  while (!(await row.count())) await more.click();
  await row.click();
}
async function clickNotice(page, href, title) {
  await page.getByRole("button", { name: /^الإشعارات/ }).click();
  const link = page.locator(`a[href="${href}"]`).filter({ hasText: title });
  await link.click();
}
async function shot(page, name) {
  if (!output) return;
  await mkdir(output, { recursive: true });
  await page.screenshot({
    path: output + "/" + name + ".png",
    style: "nextjs-portal {display:none!important}",
  });
}

test(
  "local weekly plan through supervisor, management and My Tasks",
  { skip: !pass || !publicKey, timeout: 360000 },
  async () => {
    const browser = await chromium.launch({
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    });
    const tag = Date.now().toString(36);
    const goal = "هدف التكامل " + tag,
      task = "تنفيذ مرتبط " + tag,
      routine = "روتين مستقل " + tag;
    try {
      const { page: s, requests } = await signIn(browser, "supervisor", 1280);
      const { page: m } = await signIn(browser, "manager", 390);
      await planning(m);
      await m.getByRole("heading", { name: "خطط الأقسام", exact: true }).first().waitFor();
      assert.ok((await m.title()).includes("خطط الأقسام"));
      assert.ok(await m.locator('a[href="/plan-setup"]').filter({ hasText: "خطط الأقسام" }).count());
      await planning(s);
      await s.getByRole("heading", { name: "وضع الخطة", exact: true }).waitFor();
      assert.ok(await s.locator('a[href="/plan-setup"]').filter({ hasText: "وضع الخطة" }).count());
      await button(s, "خطة جديدة").click();
      for (let month = 1; month <= 12 && (await button(s, "إنشاء الخطة").isDisabled()); month++)
        await s.locator("#plan-month").selectOption(String(month));
      const start = await s.locator("#plan-week").inputValue();
      const selected = await s.locator("#plan-week option:checked").innerText();
      const week = selected.match(/الأسبوع (\d+)/)[1];
      const initial = s.waitForResponse((r) => r.url().endsWith("/rpc/create_weekly_plan"));
      await button(s, "إنشاء الخطة").click();
      const created = await (await initial).json();
      assert.ok(created.id);
      await button(s, "إضافة هدف").click();
      await s.getByLabel("اسم الهدف 1").fill(goal);
      await s.getByLabel("مسؤول الهدف").selectOption({ label: "منفذ الخطة" });
      await button(s, "إضافة مهمة للهدف").click();
      await s.getByLabel("اسم المهمة", { exact: true }).fill(task);
      await s.getByLabel("المنفذ", { exact: true }).selectOption({ label: "منفذ الخطة" });
      await button(s, "إضافة مهمة روتينية").click();
      await s.getByLabel("اسم المهمة", { exact: true }).last().fill(routine);
      await s.getByLabel("المنفذ", { exact: true }).last().selectOption({ label: "منفذ الخطة" });
      await button(s, "حفظ المسودة").click();
      await s.getByRole("dialog").waitFor({ state: "hidden" });
      await s.reload();
      const row = (p, status) =>
        button(p, "فتح خطة الأسبوع " + week + "، " + status).and(
          p.locator(`[data-week-start="${start}"]`),
        );
      await openRegisterRow(s, row(s, "مسودة"));
      await s.getByText(goal, { exact: true }).waitFor();
      const manager = await api("manager");
      const hidden = await data(manager.from("weekly_plan_revisions").select("id").eq("id", created.id));
      assert.equal(hidden.length, 0);
      await button(s, "رفع الخطة للاعتماد").click();
      await s.getByRole("dialog").waitFor({ state: "hidden" });
      const firstLink = "/plan-setup?revision=" + created.id;
      await clickNotice(m, firstLink, "خطة أسبوعية بانتظار الاعتماد");
      await m.getByRole("dialog").getByText(goal, { exact: true }).waitFor();
      await shot(m, "management-mobile");
      await button(m, "إعادة للتعديل").click();
      assert.ok(await button(m, "تأكيد الإعادة للتعديل").isDisabled());
      await m.getByLabel("سبب الإعادة للتعديل (مطلوب)").fill("مراجعة الاسم قبل النشر");
      await button(m, "تأكيد الإعادة للتعديل").click();
      await m.getByRole("dialog").waitFor({ state: "hidden" });
      await clickNotice(s, firstLink, "مراجعة الاسم قبل النشر");
      await s.getByText(/مراجعة الاسم قبل النشر/).waitFor();
      await button(s, "تعديل الخطة المعادة").click();
      await button(s, "تعديل الخطة").click();
      await s.getByLabel("اسم الهدف 1").fill(goal + " المعدّل");
      await shot(s, "supervisor-desktop");
      await button(s, "رفع الخطة للاعتماد").click();
      await s.getByRole("dialog").waitFor({ state: "hidden" });
      const next = await data(
        manager
          .from("weekly_plan_revisions")
          .select("id")
          .eq("plan_id", created.plan_id)
          .eq("revision_no", 2)
          .single(),
      );
      const nextLink = "/plan-setup?revision=" + next.id;
      await clickNotice(m, nextLink, "أُعيد رفع الخطة الأسبوعية للاعتماد");
      await m
        .getByRole("dialog")
        .getByText(goal + " المعدّل", { exact: true })
        .waitFor();
      await button(m, "اعتماد الخطة").click();
      // The server commits, but the browser loses the response. Retry through the dialog.
      let lost;
      await m.route(
        "**/rpc/approve_weekly_plan",
        async (route) => {
          lost = route.request().postDataJSON();
          assert.equal((await route.fetch()).status(), 200);
          await route.abort("failed");
        },
        { times: 1 },
      );
      await button(m, "تأكيد الاعتماد والنشر").click();
      await m.getByRole("dialog").getByRole("alert").waitFor();
      const approve = m.waitForResponse((r) => r.url().endsWith("/rpc/approve_weekly_plan"));
      await button(m, "تأكيد الاعتماد والنشر").click();
      const res = await approve;
      assert.deepEqual(res.request().postDataJSON(), lost);
      const receipt = await res.json();
      assert.equal(receipt.goal_count, 1);
      assert.equal(receipt.task_count, 2);
      await m.getByRole("dialog").waitFor({ state: "hidden" });
      const retry = await data(manager.rpc("approve_weekly_plan", res.request().postDataJSON()));
      assert.equal(retry.request_id, receipt.request_id);
      const emp = await api("employee");
      const tasks = await data(
        emp
          .from("tasks")
          .select("id,title,planned_date,due_date,goal_id,task_assignees(profile_id)")
          .in("title", [task, routine]),
      );
      assert.equal(tasks.length, 2);
      const employeeId = (await emp.auth.getSession()).data.session.user.id;
      for (const t of tasks) {
        assert.equal(t.due_date, t.planned_date);
        assert.deepEqual(t.task_assignees, [{ profile_id: employeeId }]);
      }
      assert.equal(tasks.find((t) => t.title === routine).goal_id, null);
      const linked = tasks.find((t) => t.title === task);
      assert.ok(linked.goal_id);
      const notifications = await data(
        emp
          .from("notifications")
          .select("task_id")
          .eq("notification_type", "task_assigned")
          .in(
            "task_id",
            tasks.map((t) => t.id),
          ),
      );
      assert.equal(notifications.length, 2);
      await clickNotice(s, nextLink, "اعتُمدت الخطة الأسبوعية");
      await s.getByRole("dialog").getByText("المهام المنجزة 0 من 2", { exact: true }).waitFor();
      await button(s, "إغلاق").click();
      const prep = await api("supervisor");
      for (const [client, expected] of [
        [manager, ["weekly_plan_submitted", "weekly_plan_resubmitted"]],
        [prep, ["weekly_plan_returned", "weekly_plan_approved"]],
        [emp, []],
      ]) {
        const rows = await data(
          client
            .from("notifications")
            .select("notification_type,recipient_id")
            .in("weekly_revision_id", [created.id, next.id]),
        );
        assert.deepEqual(rows.map((r) => r.notification_type).sort(), expected.sort());
        assert.ok(
          rows.every(
            (r) =>
              r.recipient_id ===
              (client === emp
                ? employeeId
                : client === manager
                  ? receipt.reviewer_id
                  : created.prepared_by),
          ),
        );
      }
      assert.deepEqual(
        await data(
          emp
            .from("notifications")
            .select("id")
            .eq("goal_id", linked.goal_id)
            .eq("notification_type", "goal_approved"),
        ),
        [],
      );
      assert.deepEqual(await data(emp.from("goals").select("id").eq("id", linked.goal_id)), []);
      await clickNotice(s, "/goals/" + linked.goal_id, "تم اعتماد الهدف");
      await s.getByRole("heading", { name: goal + " المعدّل", exact: true }).waitFor();
      const { page: e } = await signIn(browser, "employee", 390);
      await clickNotice(e, "/tasks/" + linked.id, "تم إسناد مهمة جديدة إليك");
      await e.getByRole("heading", { name: task, exact: true }).first().waitFor();
      await e.goto(new URL("/my-tasks", app).href);
      await e.getByText(task, { exact: true }).waitFor();
      const card = e
        .getByText(task, { exact: true })
        .locator('xpath=ancestor::*[.//button[normalize-space()="إكمال المهمة"]][1]');
      const completed = e.waitForResponse(
        (r) =>
          r.url().includes("/rest/v1/") && ["POST", "PATCH"].includes(r.request().method()) && r.ok(),
      );
      await button(card, "إكمال المهمة").click();
      if (await e.getByRole("dialog").isVisible())
        await e
          .getByRole("dialog")
          .getByRole("button", { name: /تأكيد|إكمال/, exact: false })
          .last()
          .click();
      await completed;
      assert.equal(
        (await data(emp.from("tasks").select("status").eq("id", linked.id).single())).status,
        "completed",
      );
      const progress = await data(manager.rpc("get_goal_progress", { p_goal_id: linked.goal_id }));
      assert.equal(Number(progress[0].progress_percentage), 100);
      await openRegisterRow(m, row(m, "معتمدة"));
      await m.getByText("المهام المنجزة 1 من 2", { exact: true }).waitFor();
      assert.equal(
        await m.getByRole("link", { name: "عرض الهدف وتقدم التنفيذ" }).getAttribute("href"),
        "/goals/" + linked.goal_id,
      );
      const period = await data(
        prep
          .from("goals")
          .select("goal_type,department_id,year,quarter,month,week_number,start_date,end_date")
          .eq("id", linked.goal_id)
          .single(),
      );
      const manualTitle = "هدف يدوي " + tag;
      const manual = await data(
        prep
          .from("goals")
          .insert({ ...period, title: manualTitle, owner_id: employeeId })
          .select("id")
          .single(),
      );
      await data(prep.rpc("submit_goal_for_approval", { p_goal_id: manual.id }));
      await data(
        manager.rpc("review_goal_approval", {
          p_goal_id: manual.id,
          p_decision: "approved",
          p_note: "",
        }),
      );
      assert.equal(
        (
          await data(
            prep
              .from("notifications")
              .select("id")
              .eq("goal_id", manual.id)
              .eq("notification_type", "goal_approved"),
          )
        ).length,
        1,
      );
      assert.equal(
        (await data(emp.from("notifications").select("id").eq("goal_id", manual.id))).length,
        0,
      );
      await clickNotice(s, "/goals/" + manual.id, "تم اعتماد الهدف");
      await s.getByRole("heading", { name: manualTitle, exact: true }).waitFor();
      const manualTask = "تكليف يدوي " + tag;
      await data(
        prep.rpc("create_task_with_assignees", {
          p_title: manualTask,
          p_notes: "",
          p_department_id: period.department_id,
          p_parent_task_id: null,
          p_goal_id: null,
          p_planned_date: start,
          p_due_date: start,
          p_priority: "medium",
          p_status: "not_started",
          p_execution_mode: "employee",
          p_assignee_ids: [employeeId],
          p_timer_enabled: false,
          p_estimated_minutes: null,
        }),
      );
      const manualAssigned = await data(emp.from("tasks").select("id").eq("title", manualTask).single());
      assert.equal(
        (
          await data(
            emp
              .from("notifications")
              .select("id")
              .eq("task_id", manualAssigned.id)
              .eq("notification_type", "task_assigned"),
          )
        ).length,
        1,
      );
      await clickNotice(e, "/tasks/" + manualAssigned.id, "تم إسناد مهمة جديدة إليك");
      await e.getByRole("heading", { name: manualTask, exact: true }).first().waitFor();
      console.log(
        "persisted goals=1 tasks=2 assignments=2 notifications=2 progress=100%; startup planning requests=0; supervisor register reads=" +
          requests.filter((x) => x === "weekly_plans").length,
      );
    } finally {
      await browser.close();
    }
  },
);

test(
  "routine copy into a partial week preserves edits on stale saves and enforces authorization",
  { skip: !pass || !publicKey, timeout: 180000 },
  async () => {
    const browser = await chromium.launch({
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    });
    try {
      const supervisor = await api("supervisor"),
        manager = await api("manager"),
        employee = await api("employee");
      const dept = (
        await data(supervisor.from("departments").select("id").eq("slug", "weekly-local").single())
      ).id;
      const who = (await employee.auth.getSession()).data.session.user.id;
      const existing = await data(
        supervisor.from("weekly_plans").select("week_start").eq("department_id", dept),
      );
      // Prefer a one-day Friday. Long-lived acceptance databases may already
      // contain those weeks; any January opening week without Saturday tests the same copy rule.
      const candidates = Array.from({ length: 81 }, (_, i) => {
        const year = 2100 - i;
        const first = new Date(Date.UTC(year, 0, 1));
        const daysSinceSaturday = (first.getUTCDay() + 1) % 7;
        const earlier = new Date(Date.UTC(year, 0, 1 - daysSinceSaturday)).toISOString().slice(0, 10);
        return { year, day: year + "-01-01", earlier, daysSinceSaturday };
      }).filter(
        ({ day, earlier, daysSinceSaturday }) =>
          daysSinceSaturday && !existing.some((p) => p.week_start === day || p.week_start === earlier),
      );
      const target = candidates.sort((a, b) => b.daysSinceSaturday - a.daysSinceSaturday)[0];
      assert.ok(target);
      const { year, day, earlier } = target;
      const source = await data(
        supervisor.rpc("create_weekly_plan", { p_department_id: dept, p_week_start: earlier }),
      );
      const sourceItem = {
        title: "روتين السبت السابق",
        schedule: "single",
        execution_date: earlier,
        assignee_id: who,
      };
      await data(
        supervisor.rpc("save_weekly_plan_draft", {
          p_revision_id: source.id,
          p_expected_version: 1,
          p_objectives: [],
          p_routines: [sourceItem],
        }),
      );
      const { page, requests } = await signIn(browser, "supervisor", 390);
      await planning(page);
      await button(page, "خطة جديدة").click();
      await page.locator("#plan-year").selectOption(String(year));
      await page.locator("#plan-month").selectOption("1");
      await page.locator("#plan-week").selectOption(day);
      await page.getByLabel("نسخ المهام الروتينية من الخطة السابقة").check();
      const created = page.waitForResponse((r) => r.url().endsWith("/rpc/create_weekly_plan"));
      await button(page, "إنشاء الخطة").click();
      const draft = await (await created).json();
      const input = page.getByLabel("اسم المهمة", { exact: true });
      await input.waitFor();
      assert.equal(await input.inputValue(), sourceItem.title);
      assert.ok(await button(page, "رفع الخطة للاعتماد").isDisabled());
      const [copy] = await data(
        supervisor.from("weekly_plan_items").select("id,execution_date").eq("revision_id", draft.id),
      );
      assert.equal(copy.execution_date, null);
      const denied = await employee.rpc("submit_weekly_plan", {
        p_revision_id: draft.id,
        p_expected_version: draft.version,
      });
      assert.equal(denied.error?.code, "42501");
      assert.equal(
        (await data(manager.from("weekly_plan_items").select("id").eq("revision_id", draft.id))).length,
        0,
      );
      const remoteTitle = "تعديل من جلسة أخرى";
      const other = (await signIn(browser, "supervisor", 1280)).page;
      await planning(other);
      const registerRow = other.locator(`button[data-week-start="${day}"]`);
      await openRegisterRow(other, registerRow);
      await other.getByLabel("اسم المهمة", { exact: true }).fill(remoteTitle);
      await other.getByLabel("تاريخ التنفيذ", { exact: true }).selectOption(day);
      const localTitle = "تعديل محفوظ في المحرر";
      await input.fill(localTitle);
      const saveResponse = (p) =>
        p.waitForResponse(
          (r) => r.request().method() === "POST" && r.url().endsWith("/rpc/save_weekly_plan_draft"),
        );
      const winner = saveResponse(other);
      await button(other, "حفظ المسودة").click();
      assert.equal((await winner).status(), 200);
      const callsBefore = requests.length;
      const rejected = saveResponse(page);
      await button(page, "حفظ المسودة").click();
      const conflict = await rejected;
      const body = await conflict.json();
      assert.equal(conflict.status(), 409);
      assert.deepEqual([body.code, body.message], ["PT409", "WEEKLY_PLAN_VERSION_CONFLICT"]);
      await page
        .getByRole("dialog")
        .getByRole("alert")
        .filter({ hasText: "تعديلاتك ما زالت مفتوحة" })
        .waitFor();
      assert.deepEqual(
        requests.slice(callsBefore).filter((n) => n.includes("weekly_plan")),
        ["rpc/save_weekly_plan_draft"],
      );
      await conflict.finished();
      const timing = conflict.request().timing();
      console.log(
        `Browser stale save: 1 POST, HTTP ${conflict.status()}, SQLSTATE ${body.code}, ${Math.round(timing.responseEnd - timing.requestStart)} ms`,
      );
      assert.equal(await input.inputValue(), localTitle);
      const savedTitle = async () =>
        (await data(supervisor.from("weekly_plan_items").select("title").eq("id", copy.id).single()))
          .title;
      assert.equal(await savedTitle(), remoteTitle);
      await button(page, "تحميل نسخة الخادم").click();
      await button(page, "إلغاء").click();
      assert.equal(await input.inputValue(), localTitle);
      await button(page, "تحميل نسخة الخادم").click();
      await button(page, "تجاهل التغييرات").click();
      await page.locator('input[value="تعديل من جلسة أخرى"]').waitFor();
      const reconciled = "تعديل بعد مراجعة نسخة الخادم";
      await input.fill(reconciled);
      const recovered = saveResponse(page);
      await button(page, "حفظ المسودة").click();
      assert.equal((await recovered).status(), 200);
      assert.equal(await savedTitle(), reconciled);
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      const refreshedRow = page.locator(`button[data-week-start="${day}"]`);
      await openRegisterRow(page, refreshedRow);
      await button(page, "رفع الخطة للاعتماد").click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      const row = await data(
        manager.from("weekly_plan_revisions").select("version").eq("id", draft.id).single(),
      );
      const receipt = await data(
        manager.rpc("approve_weekly_plan", {
          p_revision_id: draft.id,
          p_expected_version: row.version,
          p_request_id: crypto.randomUUID(),
        }),
      );
      assert.equal(receipt.task_count, 1);
      assert.equal(receipt.goal_count, 0);
      const [task] = await data(
        employee
          .from("tasks")
          .select("goal_id,planned_date,due_date")
          .eq("title", reconciled)
          .eq("planned_date", day),
      );
      assert.deepEqual(task, { goal_id: null, planned_date: day, due_date: day });
      const [origin] = await data(
        supervisor
          .from("weekly_plan_items")
          .select("id,title,execution_date")
          .eq("revision_id", source.id),
      );
      assert.notEqual(copy.id, origin.id);
      assert.equal(origin.title, sourceItem.title);
      assert.equal(origin.execution_date, earlier);
    } finally {
      await browser.close();
    }
  },
);
