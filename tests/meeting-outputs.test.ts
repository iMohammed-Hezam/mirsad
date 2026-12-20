import assert from "node:assert/strict";
import test from "node:test";
import { createMockWorkspace } from "../src/data/meeting-outputs/mock";
import { BeginEditConflict, createMeetingEditReader, EditConflict, isEditableWorkingCopy, matchesSearch, readMeetingDetails, weeksFor } from "../src/data/meeting-outputs/model";

test("independent meetings, private returned revisions and terminal approval", async () => {
  const mock = createMockWorkspace("2026-12-19");
  const s = mock.forRole("supervisor"), m = mock.forRole("management");
  const { week } = await s.context();
  const copy = { date: "2025-11-03", points: [{ id: "one", title: "أصل", description: "" }] };
  await s.create(week, copy, false);
  await s.create(week, copy, true);
  const draft = (await s.list()).find(row => row.date === copy.date && row.status === "draft")!;
  const submitted = (await m.list()).find(row => row.date === copy.date)!;
  assert.notEqual(draft.id, submitted.id);
  await assert.rejects(m.get(draft.id));
  await assert.rejects(s.get("campaign"));
  await assert.rejects(s.save(submitted.id, submitted.version, copy));
  await assert.rejects(m.approved(submitted.id));
  await assert.rejects(m.review(submitted.id, submitted.version, { decision: "returned", note: "  " }));
  const revise = () => m.review(submitted.id, submitted.version, { decision: "returned", note: "تفصيل" });
  await revise();
  const locked = await m.get(submitted.id);
  await s.beginEdit(submitted.id);
  const edit = await s.get(submitted.id);
  const updated = { date: "2025-11-04", points: [{ ...copy.points[0], description: "خاص" }] };
  await s.save(edit.id, edit.version, updated);
  assert.deepEqual(await m.get(edit.id), locked);
  await assert.rejects(s.submit(edit.id, edit.version, updated), EditConflict);
  await s.submit(edit.id, (await s.get(edit.id)).version, updated);
  const pending = await m.get(edit.id);
  assert.deepEqual(pending.comparison?.date, { before: copy.date, after: updated.date });
  await assert.rejects(revise());
  await m.review(edit.id, pending.version, { decision: "returned", note: "مرة أخرى" });
  await s.beginEdit(edit.id);
  await s.submit(edit.id, (await s.get(edit.id)).version, copy);
  const final = await m.get(edit.id);
  assert.deepEqual(final.comparison?.date, { before: updated.date, after: copy.date });
  await m.review(edit.id, final.version, { decision: "approved" });
  await assert.rejects(s.beginEdit(edit.id));
  await assert.rejects(s.submit(edit.id, (await s.get(edit.id)).version, copy));
  await assert.rejects(m.review(edit.id, final.version, { decision: "returned", note: "x" }));
  assert.deepEqual((await m.approved(edit.id)).points, copy.points);
  await s.create(week, copy, true);
});

test("mock validates content, projects department scope and compares by stable IDs", async () => {
  const mock = createMockWorkspace("2026-12-19");
  const s = mock.forRole("supervisor"), m = mock.forRole("management");
  const { week } = await s.context();
  assert.equal((await s.departments()).length, 1);
  assert.equal((await m.departments()).length, 6);
  assert.ok(!(await m.list()).some(row => row.departmentId === "store"));
  await assert.rejects(s.create(week, { date: week, points: [] }, true));
  await assert.rejects(s.create(week, { date: week, points: [{ id: "x", title: "   ", description: "" }] }, false));
  await assert.rejects(m.beginEdit("colors"));
  const revised = await m.get("stock");
  assert.deepEqual(revised.comparison?.points.map(d => d.kind), ["modified", "added", "deleted"]);
  assert.ok(weeksFor("2044-12-31").some(w => w.weekNumber === 54));
});

test("unnumbered drafts, named first submissions and stable public numbering through eleven", async () => {
  const workspace = createMockWorkspace("2026-12-19");
  const s = workspace.forRole("supervisor"), m = workspace.forRole("management");
  const week = "2026-01-01";
  const body = { date: "2026-12-19", points: [{ id: "a", title: "عنوان نقطة مستقل", description: "وصف" }] };
  const drafts = [];
  for (const meeting_name of ["", null, "   ", "\u0085", "  مخصص  "]) {
    const receipt = await s.create(week, { ...body, meeting_name }, false);
    const draft = await s.get(receipt.meeting_id);
    assert.equal(draft.public_ordinal, null);
    assert.equal(draft.operational_week_number, 1);
    assert.equal(draft.display_name, draft.meeting_name ?? "مسودة اجتماع – الأسبوع 1");
    assert.equal(draft.meeting_name, meeting_name === "  مخصص  " ? "مخصص" : null);
    assert.equal(matchesSearch(draft, draft.display_name), draft.meeting_name !== null);
    assert.ok(matchesSearch(draft, body.points[0].title));
    assert.equal(receipt.submission_no, 0);
    await assert.rejects(m.get(draft.id));
    drafts.push(draft);
  }
  assert.ok(!(await m.list()).some(row => row.week === week));
  const first = drafts.pop()!;
  await assert.rejects(s.submit(first.id, first.version, { ...body, points: [] }));
  assert.equal((await s.get(first.id)).public_ordinal, null);
  await s.submit(first.id, first.version, first);
  assert.equal((await m.get(first.id)).display_name, "مخصص");
  assert.equal((await m.get(first.id)).public_ordinal, 1);
  const words = ["الثاني", "الثالث", "الرابع", "الخامس", "السادس", "السابع", "الثامن", "التاسع", "العاشر", "رقم 11"];
  for (const [index, word] of words.entries()) {
    const receipt = await s.create(week, body, true);
    const meeting = await m.get(receipt.meeting_id);
    assert.equal(meeting.public_ordinal, index + 2);
    assert.equal(meeting.display_name, `مخرجات الاجتماع ${word} – الأسبوع 1`);
    assert.equal(meeting.date, body.date);
  }
  for (const row of (await m.list()).reverse()) assert.equal((await m.get(row.id)).display_name, row.display_name);
  assert.equal((await s.get(drafts[0].id)).public_ordinal, null);
  assert.equal((await m.get("colors")).public_ordinal, 1);
  assert.equal((await m.get("responses")).public_ordinal, 1);
});

test("receipts, legacy preserve, explicit clear, latest returned snapshot and final approval", async () => {
  const workspace = createMockWorkspace("2026-12-19");
  const s = workspace.forRole("supervisor"), m = workspace.forRole("management");
  const original = await m.get("colors");
  const fallback = "مخرجات الاجتماع الأول – الأسبوع 52";
  assert.equal(original.display_name, fallback);
  let edit = await s.beginEdit(original.id);
  const body = { date: original.date, points: original.points };
  const custom = "مراجعة الأحبار";
  const saved = await s.save(original.id, edit.edit_version, { ...body, meeting_name: "  " + custom + "\u0085" });
  assert.equal("display_name" in saved, false);
  const preserved = await s.save(original.id, saved.edit_version, body);
  assert.equal((await s.get(original.id)).meeting_name, custom);
  assert.deepEqual(await m.get(original.id), original);
  assert.equal((await m.list()).some(row => matchesSearch(row, custom)), false);
  await s.submit(original.id, preserved.edit_version, body);
  const published = await m.get(original.id);
  const named = { meeting_name: custom, display_name: custom };
  const automatic = { meeting_name: null, display_name: fallback };
  assert.deepEqual(published.comparison?.meeting_name, { previous: automatic, current: named });
  await m.review(original.id, published.version, { decision: "returned", note: "توضيح" });
  edit = await s.beginEdit(original.id);
  await assert.rejects(s.beginEdit(original.id));
  await s.submit(original.id, edit.edit_version, { ...body, meeting_name: "\u2003" + custom + " " });
  const repeated = await m.get(original.id);
  assert.deepEqual(repeated.comparison, { points: [], date: null });
  await m.review(original.id, repeated.version, { decision: "returned", note: "إعادة التسمية" });
  edit = await s.beginEdit(original.id);
  const cleared = await s.save(original.id, edit.edit_version, { ...body, meeting_name: null });
  assert.equal((await s.get(original.id)).display_name, fallback);
  assert.equal((await m.get(original.id)).display_name, custom);
  await s.submit(original.id, cleared.edit_version, body);
  const final = await m.get(original.id);
  assert.deepEqual(final.comparison?.meeting_name, { previous: named, current: automatic });
  assert.equal(final.public_ordinal, original.public_ordinal);
  await m.review(original.id, final.version, { decision: "approved" });
  await assert.rejects(s.save(original.id, final.version, { ...body, meeting_name: "اسم جديد" }));
  const approved = await m.approved(original.id);
  assert.equal(approved.display_name, fallback);
  assert.equal(approved.public_ordinal, 1);
  assert.equal(approved.meeting_name, null);
  assert.equal(approved.comparison, null);
});

test("a resubmission includes each changed point once plus date and name changes", async () => {
  const meeting = await createMockWorkspace("2026-12-19").forRole("management").get("stock");
  const changes = meeting.comparison!;
  assert.equal(changes.points.length + Number(!!changes.date) + Number(!!changes.meeting_name), 5);
  assert.deepEqual(changes.points.map(item => item.kind), ["modified", "added", "deleted"]);
  assert.equal(changes.meeting_name?.previous.display_name, "مراجعة عينات الطباعة");
  assert.equal(changes.date?.after, meeting.date);
  assert.equal(meeting.points.length, 3);
});

test("opening an editor shares one begin, reuses saved work and respects a cancelled intent", async () => {
  const s = createMockWorkspace("2026-12-19").forRole("supervisor");
  let begins = 0, invalidations = 0;
  const open = createMeetingEditReader({
    ...s, async beginEdit(id) { begins++; return s.beginEdit(id); },
  }, () => { invalidations++; });
  const cancelled = open("colors", () => false);
  assert.equal((await cancelled).kind, "submitted");
  assert.equal(begins, 0);
  const first = open("colors", () => true);
  assert.equal(open("colors", () => true), first);
  const working = await first;
  assert.ok(isEditableWorkingCopy(working));
  const saved = { ...working, meeting_name: "تعديل محفوظ", date: "2026-12-16", points: [] };
  await s.save(working.id, working.version, saved);
  for (let i = 0; i < 3; i++) {
    const reopened = await open("colors", () => true);
    assert.deepEqual(reopened, await s.get("colors"));
    assert.equal(reopened.note, working.note);
    assert.equal(reopened.meeting_name, saved.meeting_name);
    assert.equal(reopened.date, saved.date);
    assert.deepEqual(reopened.points, saved.points);
  }
  for (const id of ["proofs", "stock", "finish"]) {
    assert.equal(isEditableWorkingCopy(await open(id, () => true)), id === "proofs");
  }
  assert.equal(begins, 1);
  assert.equal(invalidations, 1);
});

test("a concurrent begin or review is resolved from the authorized state after the conflict", async () => {
  for (const state of ["working", "pending", "approved"]) {
    const workspace = createMockWorkspace("2026-12-19");
    const s = workspace.forRole("supervisor"), m = workspace.forRole("management");
    const open = createMeetingEditReader({ ...s, async beginEdit(id) {
      await s.beginEdit(id); // Another supervisor session acts between get and begin.
      if (state !== "working") {
        const working = await s.get(id);
        const receipt = await s.submit(id, working.version, working);
        if (state === "approved") await m.review(id, receipt.submission_no, { decision: "approved" });
      }
      return s.beginEdit(id);
    } }, () => {});
    const current = await open("colors", () => true);
    assert.deepEqual(current, await s.get("colors"));
    assert.equal(isEditableWorkingCopy(current), state === "working");
  }
});

test("begin errors remain visible when a fresh read cannot establish a new permitted action", async () => {
  const s = createMockWorkspace("2026-12-19").forRole("supervisor");
  for (const error of [new BeginEditConflict(), new Error("access denied")]) {
    let reads = 0;
    const open = createMeetingEditReader({
      ...s,
      async get(id) { reads++; return s.get(id); },
      async beginEdit() { throw error; },
    }, () => {});
    await assert.rejects(open("colors", () => true), e => e === error);
    assert.equal(reads, error instanceof BeginEditConflict ? 2 : 1);
  }
});

test("details use the approved document when a listed pending meeting has since been approved", async () => {
  const m = createMockWorkspace("2026-12-19").forRole("management");
  const listed = await m.get("stock");
  const calls: string[] = [];
  const repo = { ...m,
    async get(id: string) { calls.push("get"); return m.get(id); },
    async approved(id: string) { calls.push("approved"); return m.approved(id); },
  };
  assert.equal((await readMeetingDetails(repo, listed)).status, "pending");
  await m.review(listed.id, listed.version, { decision: "approved" });
  const approved = await readMeetingDetails(repo, listed);
  assert.deepEqual(approved, await m.approved(listed.id));
  await readMeetingDetails(repo, approved);
  assert.deepEqual(calls, ["get", "get", "approved", "approved"]);
});
