import assert from "node:assert/strict";
import test from "node:test";
import { modalTabTarget } from "../src/components/ui/modal-focus";

test("the first Shift+Tab from the confirmation container stays on its last control", () => {
  const controls = ["close", "cancel", "confirm"];
  assert.equal(modalTabTarget(controls, "dialog", true, "dialog"), "confirm");
  assert.equal(modalTabTarget(controls, "dialog", false, "dialog"), "close");
  assert.equal(modalTabTarget(controls, "close", true, "dialog"), "confirm");
  assert.equal(modalTabTarget(controls, "confirm", false, "dialog"), "close");
  assert.equal(modalTabTarget(controls, "cancel", false, "dialog"), null);
  assert.equal(modalTabTarget([], null, true, "dialog"), "dialog");
});
