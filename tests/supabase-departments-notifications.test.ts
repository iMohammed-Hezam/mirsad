import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  createSupabaseDataAdapter,
  SupabaseAdapterError,
  SupabaseNotFoundError,
  SupabaseValidationError,
  type MirsadSupabaseClient,
} from "../src/data/supabase/adapter";
import type {
  AppNotificationRow,
  DepartmentRow,
} from "../src/data/supabase/database";

const now = "2026-09-05T09:30:00.000Z";

const department: DepartmentRow = {
  id: "department-1",
  name: "التقني",
  slug: "technology",
  description: "الأنظمة",
  color: "#2F80ED",
  supervision_mode: "single",
  is_active: true,
  display_order: 2,
  created_at: now,
  updated_at: now,
};

const notification: AppNotificationRow = {
  id: "notification-1",
  notification_type: "task_completed",
  recipient_id: "user-1",
  actor_id: "user-2",
  goal_id: null,
  task_id: "task-1",
  task_message_id: null,
  title: "اكتملت المهمة",
  message: "تم إنجاز المهمة.",
  read_at: now,
  created_at: now,
};

type QueryError = {
  code: string;
  message: string;
  details: string | null;
  hint: string | null;
};

type QueryResult = {
  data: unknown;
  error: QueryError | null;
};

type QueryCall = {
  table: string;
  actions: Array<{ method: string; args: unknown[] }>;
};

function recordingClient(results: QueryResult[]) {
  const calls: QueryCall[] = [];
  let resultIndex = 0;

  const nextResult = () => {
    const result = results[resultIndex];
    resultIndex += 1;
    if (!result) throw new Error(`Missing stub result at index ${resultIndex - 1}`);
    return result;
  };

  const client = {
    from(table: string) {
      const call: QueryCall = { table, actions: [] };
      calls.push(call);
      const query = {
        select(...args: unknown[]) {
          call.actions.push({ method: "select", args });
          return query;
        },
        insert(...args: unknown[]) {
          call.actions.push({ method: "insert", args });
          return query;
        },
        update(...args: unknown[]) {
          call.actions.push({ method: "update", args });
          return query;
        },
        eq(...args: unknown[]) {
          call.actions.push({ method: "eq", args });
          return query;
        },
        is(...args: unknown[]) {
          call.actions.push({ method: "is", args });
          return query;
        },
        order(...args: unknown[]) {
          call.actions.push({ method: "order", args });
          return query;
        },
        limit(...args: unknown[]) {
          call.actions.push({ method: "limit", args });
          return query;
        },
        maybeSingle() {
          call.actions.push({ method: "maybeSingle", args: [] });
          return Promise.resolve(nextResult());
        },
        single() {
          call.actions.push({ method: "single", args: [] });
          return Promise.resolve(nextResult());
        },
        then(
          resolve: (value: QueryResult) => unknown,
          reject: (reason: unknown) => unknown,
        ) {
          return Promise.resolve(nextResult()).then(resolve, reject);
        },
      };
      return query;
    },
  };

  return {
    client: client as unknown as MirsadSupabaseClient,
    calls,
    consumedResults: () => resultIndex,
  };
}

function ok(data: unknown): QueryResult {
  return { data, error: null };
}

function failed(code = "42501", message = "permission denied"): QueryResult {
  return {
    data: null,
    error: { code, message, details: null, hint: null },
  };
}

function assertAdapterError(
  operation: string,
  type: typeof SupabaseAdapterError = SupabaseAdapterError,
) {
  return (error: unknown) => {
    assert.equal(error instanceof type, true);
    assert.equal((error as SupabaseAdapterError).operation, operation);
    return true;
  };
}

test("department facade delegates every public operation to the extracted module", () => {
  const adapterSource = readFileSync(
    new URL("../src/data/supabase/adapter.ts", import.meta.url),
    "utf8",
  );

  assert.match(adapterSource, /createSupabaseDepartmentOperations\(\{/);
  for (const method of [
    "getDepartment",
    "createDepartment",
    "updateDepartment",
    "setDepartmentActive",
    "reorderDepartments",
  ]) {
    assert.match(
      adapterSource,
      new RegExp(`return this\\.departmentOperations\\.${method}\\(`),
    );
  }
});

test("getDepartment preserves query, mapping, not-found, and database errors", async () => {
  const found = recordingClient([ok(department)]);
  const mapped = await createSupabaseDataAdapter(found.client).getDepartment(department.id);

  assert.deepEqual(mapped, {
    id: department.id,
    name: department.name,
    slug: department.slug,
    description: department.description,
    color: department.color,
    supervisionMode: department.supervision_mode,
    isActive: department.is_active,
    displayOrder: department.display_order,
    createdAt: department.created_at,
    updatedAt: department.updated_at,
  });
  assert.deepEqual(found.calls, [{
    table: "departments",
    actions: [
      { method: "select", args: ["*"] },
      { method: "eq", args: ["id", department.id] },
      { method: "maybeSingle", args: [] },
    ],
  }]);

  const missing = recordingClient([ok(null)]);
  await assert.rejects(
    createSupabaseDataAdapter(missing.client).getDepartment("missing"),
    assertAdapterError("get-department", SupabaseNotFoundError),
  );

  const denied = recordingClient([failed()]);
  await assert.rejects(
    createSupabaseDataAdapter(denied.client).getDepartment(department.id),
    assertAdapterError("get-department"),
  );
});

test("createDepartment preserves slug normalization, defaults, order lookup, and mapping", async () => {
  const createdRow: DepartmentRow = {
    ...department,
    id: "department-created",
    name: "Customer Success",
    slug: "customer-success",
    description: null,
    color: null,
    supervision_mode: "single",
    display_order: 8,
  };
  const { client, calls } = recordingClient([
    ok({ display_order: 7 }),
    ok(createdRow),
  ]);

  const created = await createSupabaseDataAdapter(client).createDepartment({
    name: " Customer Success ",
    slug: "  Customer Success!  ",
  });

  assert.equal(created.id, createdRow.id);
  assert.equal(created.slug, "customer-success");
  assert.equal(created.displayOrder, 8);
  assert.deepEqual(calls, [
    {
      table: "departments",
      actions: [
        { method: "select", args: ["display_order"] },
        { method: "order", args: ["display_order", { ascending: false }] },
        { method: "limit", args: [1] },
        { method: "maybeSingle", args: [] },
      ],
    },
    {
      table: "departments",
      actions: [
        {
          method: "insert",
          args: [{
            name: "Customer Success",
            slug: "customer-success",
            description: null,
            color: null,
            supervision_mode: "single",
            is_active: true,
            display_order: 8,
          }],
        },
        { method: "select", args: ["*"] },
        { method: "single", args: [] },
      ],
    },
  ]);
});

test("createDepartment preserves explicit payload and generated slug fallback", async () => {
  const explicitRow: DepartmentRow = {
    ...department,
    id: "department-explicit",
    name: "خدمة العملاء",
    slug: "customer-service",
    description: "الدعم",
    color: "#123456",
    supervision_mode: "multiple",
    is_active: false,
    display_order: 5,
  };
  const explicit = recordingClient([ok(explicitRow)]);
  await createSupabaseDataAdapter(explicit.client).createDepartment({
    name: " خدمة العملاء ",
    slug: "customer-service",
    description: " الدعم ",
    color: "#123456",
    supervisionMode: "multiple",
    isActive: false,
    displayOrder: 5,
  });
  assert.deepEqual(explicit.calls[0].actions[0], {
    method: "insert",
    args: [{
      name: "خدمة العملاء",
      slug: "customer-service",
      description: "الدعم",
      color: "#123456",
      supervision_mode: "multiple",
      is_active: false,
      display_order: 5,
    }],
  });

  const generatedRow: DepartmentRow = {
    ...department,
    id: "department-generated",
    name: "التسويق",
    slug: "department-returned",
    display_order: 6,
  };
  const generated = recordingClient([ok(generatedRow)]);
  await createSupabaseDataAdapter(generated.client).createDepartment({
    name: "التسويق",
    displayOrder: 6,
  });
  const generatedPayload = generated.calls[0].actions[0].args[0] as { slug: string };
  assert.match(generatedPayload.slug, /^department-/);
});

test("createDepartment preserves validation and operation labels", async () => {
  const noClient = createSupabaseDataAdapter({} as MirsadSupabaseClient);
  await assert.rejects(
    noClient.createDepartment({ name: "   ", displayOrder: 1 }),
    assertAdapterError("validate", SupabaseValidationError),
  );
  await assert.rejects(
    noClient.createDepartment({ name: "قسم", slug: "###", displayOrder: 1 }),
    assertAdapterError("create-department", SupabaseValidationError),
  );

  const orderDenied = recordingClient([failed()]);
  await assert.rejects(
    createSupabaseDataAdapter(orderDenied.client).createDepartment({ name: "قسم" }),
    assertAdapterError("get-department-order"),
  );

  const insertDenied = recordingClient([failed()]);
  await assert.rejects(
    createSupabaseDataAdapter(insertDenied.client).createDepartment({
      name: "قسم",
      slug: "department",
      displayOrder: 1,
    }),
    assertAdapterError("create-department"),
  );
});

test("updateDepartment preserves partial payload, empty values, slug behavior, and mapping", async () => {
  const updatedRow: DepartmentRow = {
    ...department,
    name: "الدعم",
    slug: "support-team",
    description: null,
    color: null,
    supervision_mode: "multiple",
    is_active: false,
    display_order: 9,
  };
  const { client, calls } = recordingClient([ok(updatedRow)]);

  const updated = await createSupabaseDataAdapter(client).updateDepartment(department.id, {
    name: " الدعم ",
    slug: " Support Team ",
    description: " ",
    color: "",
    supervisionMode: "multiple",
    isActive: false,
    displayOrder: 9,
  });

  assert.equal(updated.name, "الدعم");
  assert.equal(updated.description, undefined);
  assert.equal(updated.color, undefined);
  assert.deepEqual(calls, [{
    table: "departments",
    actions: [
      {
        method: "update",
        args: [{
          name: "الدعم",
          slug: "support-team",
          description: null,
          color: null,
          supervision_mode: "multiple",
          is_active: false,
          display_order: 9,
        }],
      },
      { method: "eq", args: ["id", department.id] },
      { method: "select", args: ["*"] },
      { method: "maybeSingle", args: [] },
    ],
  }]);
});

test("updateDepartment preserves no-op, validation, not-found, and error labels", async () => {
  const noOp = recordingClient([ok(department)]);
  const result = await createSupabaseDataAdapter(noOp.client).updateDepartment(department.id, {});
  assert.equal(result.id, department.id);
  assert.deepEqual(noOp.calls[0].actions, [
    { method: "select", args: ["*"] },
    { method: "eq", args: ["id", department.id] },
    { method: "maybeSingle", args: [] },
  ]);

  const noClient = createSupabaseDataAdapter({} as MirsadSupabaseClient);
  await assert.rejects(
    noClient.updateDepartment(department.id, { slug: "###" }),
    assertAdapterError("update-department", SupabaseValidationError),
  );

  const missing = recordingClient([ok(null)]);
  await assert.rejects(
    createSupabaseDataAdapter(missing.client).updateDepartment(department.id, { name: "قسم" }),
    assertAdapterError("update-department", SupabaseNotFoundError),
  );

  const denied = recordingClient([failed()]);
  await assert.rejects(
    createSupabaseDataAdapter(denied.client).updateDepartment(department.id, { name: "قسم" }),
    assertAdapterError("update-department"),
  );
});

test("setDepartmentActive preserves update semantics", async () => {
  const updatedRow = { ...department, is_active: false };
  const { client, calls } = recordingClient([ok(updatedRow)]);
  const updated = await createSupabaseDataAdapter(client).setDepartmentActive(
    department.id,
    false,
  );

  assert.equal(updated.isActive, false);
  assert.deepEqual(calls[0].actions, [
    { method: "update", args: [{ is_active: false }] },
    { method: "eq", args: ["id", department.id] },
    { method: "select", args: ["*"] },
    { method: "maybeSingle", args: [] },
  ]);
});

test("reorderDepartments preserves requested-first ordering, update sequence, and reload", async () => {
  const first: DepartmentRow = { ...department, id: "department-first", display_order: 1 };
  const second: DepartmentRow = { ...department, id: "department-second", display_order: 2 };
  const third: DepartmentRow = { ...department, id: "department-third", display_order: 3 };
  const reorderedRows = [
    { ...third, display_order: 1 },
    { ...first, display_order: 2 },
    { ...second, display_order: 3 },
  ];
  const { client, calls, consumedResults } = recordingClient([
    ok([first, second, third]),
    ok(null),
    ok(null),
    ok(null),
    ok(reorderedRows),
  ]);

  const reordered = await createSupabaseDataAdapter(client).reorderDepartments([third.id]);

  assert.deepEqual(reordered.map((item) => item.id), [third.id, first.id, second.id]);
  assert.equal(consumedResults(), 5);
  assert.deepEqual(calls.slice(1, 4).map((call) => call.actions), [
    [
      { method: "update", args: [{ display_order: 1 }] },
      { method: "eq", args: ["id", third.id] },
    ],
    [
      { method: "update", args: [{ display_order: 2 }] },
      { method: "eq", args: ["id", first.id] },
    ],
    [
      { method: "update", args: [{ display_order: 3 }] },
      { method: "eq", args: ["id", second.id] },
    ],
  ]);
  assert.deepEqual(calls[0].actions, [
    { method: "select", args: ["*"] },
    { method: "order", args: ["display_order"] },
  ]);
  assert.deepEqual(calls[4].actions, [
    { method: "select", args: ["*"] },
    { method: "order", args: ["display_order"] },
  ]);
});

test("reorderDepartments preserves duplicate, unknown, load, and reload errors", async () => {
  const noClient = createSupabaseDataAdapter({} as MirsadSupabaseClient);
  await assert.rejects(
    noClient.reorderDepartments(["duplicate", "duplicate"]),
    assertAdapterError("reorder-departments", SupabaseValidationError),
  );

  const unknown = recordingClient([ok([department])]);
  await assert.rejects(
    createSupabaseDataAdapter(unknown.client).reorderDepartments(["unknown"]),
    assertAdapterError("reorder-departments", SupabaseValidationError),
  );

  const loadFailed = recordingClient([failed()]);
  await assert.rejects(
    createSupabaseDataAdapter(loadFailed.client).reorderDepartments([]),
    assertAdapterError("load-departments-for-order"),
  );

  const reloadFailed = recordingClient([
    ok([department]),
    ok(null),
    failed(),
  ]);
  await assert.rejects(
    createSupabaseDataAdapter(reloadFailed.client).reorderDepartments([department.id]),
    assertAdapterError("reload-departments"),
  );
});

test("reorderDepartments rolls back every original order and preserves the first update error", async () => {
  const first: DepartmentRow = { ...department, id: "department-first", display_order: 2 };
  const second: DepartmentRow = { ...department, id: "department-second", display_order: 7 };
  const { client, calls } = recordingClient([
    ok([first, second]),
    failed("42501", "original update failure"),
    ok(null),
    failed("23505", "rollback failure"),
    ok(null),
  ]);

  await assert.rejects(
    createSupabaseDataAdapter(client).reorderDepartments([second.id, first.id]),
    (error) => {
      assert.equal(error instanceof SupabaseAdapterError, true);
      assert.equal((error as SupabaseAdapterError).operation, "reorder-departments");
      assert.equal((error as SupabaseAdapterError).code, "42501");
      return true;
    },
  );

  assert.deepEqual(calls.slice(3).map((call) => call.actions), [
    [
      { method: "update", args: [{ display_order: first.display_order }] },
      { method: "eq", args: ["id", first.id] },
    ],
    [
      { method: "update", args: [{ display_order: second.display_order }] },
      { method: "eq", args: ["id", second.id] },
    ],
  ]);
});

test("notification facade delegates both public operations to the extracted module", () => {
  const adapterSource = readFileSync(
    new URL("../src/data/supabase/adapter.ts", import.meta.url),
    "utf8",
  );

  assert.match(adapterSource, /createSupabaseNotificationOperations\(\{/);
  assert.match(
    adapterSource,
    /return this\.notificationOperations\.markNotificationRead\(id\)/,
  );
  assert.match(
    adapterSource,
    /return this\.notificationOperations\.markAllNotificationsRead\(\)/,
  );
});

test("markNotificationRead preserves query, timestamp, mapping, and return shape", async () => {
  const { client, calls } = recordingClient([ok(notification)]);
  const marked = await createSupabaseDataAdapter(client, {
    now: () => new Date(now),
  }).markNotificationRead(notification.id);

  assert.deepEqual(marked, {
    id: notification.id,
    type: notification.notification_type,
    recipientId: notification.recipient_id,
    actorId: notification.actor_id,
    goalId: notification.goal_id,
    taskId: notification.task_id,
    taskMessageId: notification.task_message_id,
    title: notification.title,
    message: notification.message,
    readAt: notification.read_at,
    createdAt: notification.created_at,
  });
  assert.deepEqual(calls, [{
    table: "notifications",
    actions: [
      { method: "update", args: [{ read_at: now }] },
      { method: "eq", args: ["id", notification.id] },
      { method: "select", args: ["*"] },
      { method: "maybeSingle", args: [] },
    ],
  }]);
});

test("markNotificationRead preserves not-found and database error labels", async () => {
  const missing = recordingClient([ok(null)]);
  await assert.rejects(
    createSupabaseDataAdapter(missing.client, { now: () => new Date(now) })
      .markNotificationRead("missing"),
    assertAdapterError("mark-notification-read", SupabaseNotFoundError),
  );

  const denied = recordingClient([failed()]);
  await assert.rejects(
    createSupabaseDataAdapter(denied.client, { now: () => new Date(now) })
      .markNotificationRead(notification.id),
    assertAdapterError("mark-notification-read"),
  );
});

test("markAllNotificationsRead returns authoritative mapped rows", async () => {
  const { client, calls } = recordingClient([ok([notification])]);
  const result = await createSupabaseDataAdapter(client, {
    now: () => new Date(now),
  }).markAllNotificationsRead();

  assert.equal(result.length, 1);
  assert.equal(result[0].id, notification.id);
  assert.equal(result[0].readAt, notification.read_at);
  assert.deepEqual(calls, [{
    table: "notifications",
    actions: [
      { method: "update", args: [{ read_at: now }] },
      { method: "is", args: ["read_at", null] },
      { method: "select", args: ["*"] },
    ],
  }]);
});

test("markAllNotificationsRead preserves its database error label", async () => {
  const denied = recordingClient([failed()]);
  await assert.rejects(
    createSupabaseDataAdapter(denied.client, { now: () => new Date(now) })
      .markAllNotificationsRead(),
    assertAdapterError("mark-all-notifications-read"),
  );
});
