// Run against a loopback development build with NEXT_PUBLIC_DATA_MODE=mock.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const { chromium } = createRequire(import.meta.url)("playwright");
const origin = new URL(process.env.MOCK_PREVIEW_URL ?? "http://127.0.0.1:3000").origin;
assert.ok(/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin));

function watchUserManagement() {
  const label = "إدارة المستخدمين";
  const result = { header: false, content: false, tab: false, frames: 0, readyMs: null };
  window.routeEvidence = result;
  function sample(frame) {
    const header = [...document.querySelectorAll("header p")].find(p => p.textContent === label);
    const content = [...document.querySelectorAll("main h1")].find(h => h.textContent === label);
    result.header ||= Boolean(header);
    result.content ||= Boolean(content);
    result.tab ||= document.title.includes(label);
    if (content && result.readyMs === null) result.readyMs = performance.now();
    if (frame && [header, content].some(el => el?.checkVisibility({ visibilityProperty: true }))) result.frames++;
  }
  new MutationObserver(() => sample(false)).observe(document, { subtree: true, childList: true, characterData: true });
  requestAnimationFrame(function frame() { sample(true); requestAnimationFrame(frame); });
}

test("direct user management access, restoration, refresh and history obey the mock session", async t => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: "block" });
  const external = [], api = [];
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) { external.push(url.origin); return route.abort(); }
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/rest/")) api.push(url.pathname);
    return route.continue();
  });
  await context.addInitScript(watchUserManagement);
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  await page.goto(origin + "/login");
  const storage = "mirsad:demo-data:v1";
  await page.waitForFunction(key => !!localStorage.getItem(key), storage);
  const setRole = role => page.evaluate(({ key, role }) => {
    const user = JSON.parse(localStorage.getItem(key)).users.find(u => u.isActive && u.role === role);
    if (role) localStorage.setItem("mirsad:demo-session:v1", user.id);
    else localStorage.removeItem("mirsad:demo-session:v1");
  }, { key: storage, role });
  const users = origin + "/admin/users";
  const enter = async role => {
    await setRole(role);
    await page.goto(users, { waitUntil: "domcontentloaded" });
    if (role === "admin") await page.getByRole("heading", { name: "إدارة المستخدمين", exact: true }).waitFor();
    else await page.waitForURL(origin + (role ? "/employee" : "/login"));
    return page.evaluate(() => window.routeEvidence);
  };
  await enter("admin"); // Warm the two routes before collecting comparable samples.
  await enter("employee");
  const denied = [], authorized = [];
  for (let i = 0; i < 5; i++) {
    denied.push(await enter("employee"));
    authorized.push(await enter("admin"));
  }
  await setRole("employee");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForURL(origin + "/employee");
  const refresh = await page.evaluate(() => window.routeEvidence);
  const visitor = await enter(null);
  // Store a real history entry as an admin. Restore it after replacing the mock session.
  await enter("admin");
  await page.goto(origin + "/profile");
  await setRole("employee");
  await page.goBack({waitUntil:"domcontentloaded"});
  await page.waitForURL(origin + "/employee");
  const back = await page.evaluate(() => window.routeEvidence);
  await page.goForward({waitUntil:"domcontentloaded"});
  await page.waitForURL(origin + "/profile");
  const forward = await page.evaluate(() => window.routeEvidence);
  console.info("Mock route samples", JSON.stringify({ denied, authorized, refresh, visitor, back, forward, api, external }));
  for (const observation of [...denied, refresh, visitor, back, forward]) {
    assert.deepEqual([observation.header, observation.content, observation.tab, observation.frames], [false, false, false, 0]);
  }
  assert.ok(authorized.every(x => x.header && x.content && x.tab && x.readyMs !== null));
  assert.deepEqual([api, external], [[], []]);
});
