import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const appShell = readFileSync(
  new URL("../src/components/layout/app-shell.tsx", import.meta.url),
  "utf8",
);

test("قائمتا الإشعارات والمستخدم تغلقان عند الضغط خارجهما أو استخدام Escape", () => {
  assert.match(appShell, /notificationMenuRef/);
  assert.match(appShell, /userMenuRef/);
  assert.match(appShell, /document\.addEventListener\("pointerdown"/);
  assert.match(appShell, /document\.addEventListener\("keydown"/);
  assert.match(appShell, /event\.key !== "Escape"/);
  assert.match(appShell, /setNotificationOpen\(false\)/);
  assert.match(appShell, /setUserOpen\(false\)/);
});

test("بطاقة المستخدم المكررة محذوفة من أسفل القائمة الجانبية", () => {
  assert.doesNotMatch(appShell, /border-t border-white\/10 p-3/);
  assert.match(appShell, /aria-label="قائمة المستخدم"/);
});
