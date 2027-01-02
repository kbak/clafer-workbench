import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import type { Browser, Page } from "playwright";
import { mkdtemp, readFile, writeFile, rm, mkdir } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { startService } from "../server/http.ts";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
let browser: Browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });
async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const root = process.env.CLAFER_TOOLCHAIN_ROOT; if (!root) throw new Error("Native toolchain required");
  const service = await startService({ client: new ClaferToolchain(installationFromRoot(root)), assets: path.resolve("dist") });
  const context = await browser.newContext({ viewport: { width: 1024, height: 900 } }); context.setDefaultTimeout(15_000);
  await context.addInitScript(() => { if (window === window.top) localStorage.setItem("clafer.welcome", "off"); });
  const page = await context.newPage(), errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  t.after(async () => { await context.close(); await service.close(); assert.deepEqual(errors, []); });
  await page.goto(service.origin); await page.locator(".ace_text-input").waitFor({ state: "attached" });
  return page;
}
async function edit(page: Page, text: string) {
  await page.locator("#editor").click(); await page.keyboard.press("Control+a"); await page.keyboard.insertText(text);
  await page.waitForFunction(expected => (window as any).ace.edit("editor").getValue() === expected, text);
}
async function ready(page: Page) { await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>("#next")!.disabled, undefined, { timeout: 30_000 }); }
async function reported(page: Page, count: number) {
  await page.waitForFunction(expected => document.querySelectorAll(".model-report-choice option").length === expected && !document.querySelector(".model-report-context")!.textContent!.startsWith("Reading"), count);
}
async function geometry(page: Page) { return { source: await page.locator("#editor").boundingBox(), output: await page.locator(".output").boundingBox() }; }

// [utest->req~runtime-model~1]
test("large native model reports retain scrolling, exact downloads, historical bounds and stable source/output", async t => {
  const page = await setup(t);
  const source = "abstract Base\n" + Array.from({ length: 205 }, (_, i) => `  x${i} ?\n`).join("") + "A ?\n";
  await edit(page, source); await page.locator("#backend").selectOption("alloy"); await page.locator("#run").click(); await ready(page);
  const before = await geometry(page);
  await page.locator("#clafer-model").click(); await reported(page, 1);
  const first = await page.locator(".model-report-text").textContent(); assert.ok(first);
  assert.match(first, /x204/); assert.match(first, /Integer range = -32\.\.31 \(bitwidth = 6\)/);
  assert.equal(await page.locator(".output-log").innerText().then(text => text.includes("Global scope  = 1")), true);
  assert.deepEqual(await geometry(page), before);
  await page.locator(".model-report-content").evaluate(element => { element.scrollTop = 700; });
  const scroll = await page.locator(".model-report-content").evaluate(element => element.scrollTop); assert.ok(scroll > 0);
  // Trigger ordinary polling and a rendering update; retained inspection must not jump.
  const poll = await page.waitForResponse(response => response.url().endsWith("/api/session/poll"));
  await poll.finished(); await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  assert.equal(await page.locator("#backend").isDisabled(), true, "The loaded session keeps its resolved backend");
  assert.equal(await page.locator("#clafer-model").isEnabled(), true);
  assert.equal(await page.locator(".model-report-content").evaluate(element => element.scrollTop), scroll);
  const download = page.waitForEvent("download"); await page.locator(".model-report-download").click();
  const saved = await download; assert.equal(await readFile((await saved.path())!, "utf8"), first);
  await page.locator("#scope").fill("3"); await page.locator("#set-scope").click();
  await page.waitForFunction(() => document.querySelector(".model-report-context")!.textContent!.includes("session bounds have since changed"));
  assert.equal(await page.locator(".model-report-text").textContent(), first);
  await edit(page, source + "NewerOnly\n");
  await page.locator("#clafer-model").click(); await reported(page, 2);
  assert.match(await page.locator(".model-report-text").innerText(), /Global scope  = 3/);
  assert.doesNotMatch(await page.locator(".model-report-text").innerText(), /NewerOnly/);
  assert.match(await page.locator("#result-origin").innerText(), /source has newer edits/);
  await page.locator(".model-report-choice").selectOption("0"); assert.equal(await page.locator(".model-report-text").textContent(), first);
  await page.locator("#quit").click(); await page.waitForFunction(() => document.querySelector("#session-state")!.textContent!.includes("Session closed"));
  assert.equal(await page.locator(".model-report-download").isEnabled(), true); assert.deepEqual(await geometry(page), before);
  if (process.env.WORKBENCH_SCREENSHOTS) { await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, "runtime-model-dock.png") }); }
});

// [utest->req~runtime-model~1]
test("delayed imported Reference inspection keeps its captured target and native unsat annotations", async t => {
  const page = await setup(t), directory = await mkdtemp(path.join(tmpdir(), "workbench-model-browser-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(path.join(directory, "main.cfr"), "//# OPTIONS --import=lib.cfr\nA\n[no A]\n");
  await writeFile(path.join(directory, "lib.cfr"), "B ?\n");
  assert.equal(await page.locator("#clafer-model").isDisabled(), true);
  await page.locator("#source-files").click();
  const chooser = page.waitForEvent("filechooser"); await page.locator("#open-folder").click(); await (await chooser).setFiles(directory);
  await page.locator("#bundle-entry").selectOption("main.cfr"); await page.locator("#accept-bundle").click();
  await page.locator("#confirm").waitFor({ state: "visible" }); await page.locator("#confirm-alternate").click();
  await page.waitForURL(/reference/); await page.locator("#backend").selectOption("alloy"); await page.locator("#run").click(); await ready(page);
  const before = await geometry(page);
  let release!: () => void, intercepted!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }), captured = new Promise<void>(resolve => { intercepted = resolve; });
  t.after(async () => { release(); });
  await page.route("**/api/session/action", async route => { if (route.request().postDataJSON().action.kind === "clafer-model") { intercepted(); await gate; } await route.continue(); });
  await page.locator("#clafer-model").click(); await captured;
  await page.locator('[data-slot="draft"]').click(); assert.equal(await page.locator("#clafer-model").isDisabled(), true); release();
  await page.locator('[data-slot="reference"]').click(); await reported(page, 1);
  assert.match(await page.locator(".model-report-text").innerText(), /--- lib\.cfr/);
  assert.match(await page.locator(".model-report-text").innerText(), /<UnSAT/);
  assert.deepEqual(await geometry(page), before);
  await page.locator('[data-view="compiler"]').click(); assert.equal(await page.locator('[data-view="runtime-model"]').isVisible(), true);
  await page.locator('[data-view="runtime-model"]').click(); assert.match(await page.locator(".model-report-text").innerText(), /<UnSAT/);
});
