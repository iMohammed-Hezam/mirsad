import assert from "node:assert/strict";
import test from "node:test";
import { createFakeSeasonsSource, previewScope } from "../fake-source";
import { emptySeason } from "../model";

const today = "2026-12-21";
const manager = previewScope("management", null);
const signal = new AbortController().signal;

test("account targeting and secondary department membership apply before dashboard projection", async () => {
  const { source } = createFakeSeasonsSource(today);
  const { employees, departments } = await source.readManagement(manager, signal);
  const employee = previewScope("employee", null);
  const titles = (rows: { title: string }[]) => rows.map(row => row.title).sort();
  const first = await source.readDashboard(employee, signal);
  assert.deepEqual(titles(first.rows), ["أسبوع الهدايا","مهرجان الألعاب"].sort());
  const second = await source.readDashboard({ ...employee, accountId: employees[1].id }, signal);
  assert.deepEqual(titles(second.rows), ["معرض الهوايات"]);
  const supervisor = { ...previewScope("department_supervisor", null), departmentIds: ["another", departments[1].id] };
  assert.deepEqual(titles((await source.readDashboard(supervisor, signal)).rows), ["أيام العائلة","معرض الهوايات"].sort());
  for (const row of (await source.readDashboard(manager, signal)).rows) {
    assert.equal(row.status, "published");
    for (const key of ["employee_ids", "supervisor_department_ids", "notification_rules"]) assert.ok(!(key in row));
  }
  await assert.rejects(source.readManagement(employee, signal));
  await assert.rejects(source.readDashboard(previewScope("super_admin", null), signal));
});

test("mock writes respect scope, stable id, version and cancellation; preview removal stays outside the contract", async () => {
  const { source, removeFromPreview } = createFakeSeasonsSource(today);
  const draft = { ...emptySeason(today), id: crypto.randomUUID(), title: "example" };
  assert.equal(await source.save(manager, draft, signal), 1);
  await assert.rejects(source.save(manager, draft, signal));
  assert.equal(await source.save(manager, { ...draft, version: 1 }, signal), 2);
  const employee = previewScope("employee", null);
  await assert.rejects(source.save(employee, draft, signal));
  assert.throws(() => removeFromPreview(employee, draft.id, signal));
  const cancelled = AbortSignal.abort();
  await assert.rejects(source.readManagement(manager, cancelled));
  await assert.rejects(source.save(manager, { ...draft, version: 2 }, cancelled));
  assert.throws(() => removeFromPreview(manager, draft.id, cancelled));
  const saved = (await source.readManagement(manager, signal)).rows.find(s => s.id === draft.id);
  assert.equal(saved?.version, 2);
  removeFromPreview(manager, draft.id, signal);
  assert.ok(!(await source.readManagement(manager, signal)).rows.some(s => s.id === draft.id));
  assert.equal("delete" in source, false);
});

test("application management dashboard reads published seasons with or without delegation", async () => {
  const { source } = createFakeSeasonsSource(today, () => ({ employees: [], departments: [] }));
  const viewer = { ...manager, access: { view: true, manage: false } };
  const editable = await source.readManagement(manager, signal);
  const published = editable.rows.filter(row => row.status === "published").map(row => row.id).sort();
  assert.ok(published.length > 0 && published.length < editable.rows.length);
  for (const scope of [viewer, manager]) {
    const { rows } = await source.readDashboard(scope, signal);
    assert.deepEqual(rows.map(row => row.id).sort(), published);
  }
  await assert.rejects(source.readManagement(viewer, signal));
  await assert.rejects(source.readDashboard({ ...viewer, access: { view: false, manage: false } }, signal));
});
