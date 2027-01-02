import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import type { Browser, Page } from "playwright";
import { mkdtemp, writeFile, rm, mkdir } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { startService } from "../server/http.ts";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
let browser: Browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });
async function setup(t: { after: (fn: () => Promise<void>) => void }, width = 1440) {
  const root = process.env.CLAFER_TOOLCHAIN_ROOT; if (!root) throw new Error("Native toolchain required");
  const service = await startService({ client: new ClaferToolchain(installationFromRoot(root)), assets: path.resolve("dist") });
  const context = await browser.newContext({ viewport: { width, height: 900 } }); context.setDefaultTimeout(15_000);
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
async function status(page: Page, text: string) {
  await page.waitForFunction(expected => document.querySelector("#run-state")!.textContent!.includes(expected), text, { timeout: 30_000 });
}
async function geometry(page: Page) { return { source: await page.locator("#editor").boundingBox(), output: await page.locator(".output").boundingBox() }; }
async function checked(page: Page, count: number) {
  await page.waitForFunction(expected => document.querySelectorAll(".assertion-check option").length === expected && !document.querySelector(".assertions-summary")!.textContent!.startsWith("Checking"), count);
}

// [utest->req~assertion-dock~1]
test("Check all/by-line, native witnesses and stale source links keep the dock and loaded model intact", async t => {
  const page = await setup(t), text = "A ?\nassert [some A]\nassert [some A ||\n no A]\n";
  await edit(page, text); await page.locator("#backend").selectOption("choco");
  await page.locator("#run").click(); await status(page, "Batch complete");
  const before = await geometry(page);
  await page.locator("#check-all").click(); await checked(page, 1);
  assert.equal(await page.locator('[data-assertion-status="counterexample"]').count(), 1);
  assert.equal(await page.locator('[data-assertion-status="no-counterexample"]').count(), 1);
  assert.match(await page.locator(".assertions-target").innerText(), /local line/);
  assert.match(await page.locator(".assertions-summary").innerText(), /model feasibility established/);
  assert.deepEqual(await geometry(page), before);
  const requests: string[] = []; page.on("request", request => { if (request.url().endsWith("/api/session/action")) requests.push(request.postData()!); });
  await page.getByRole("button", { name: /Graph witness/ }).click();
  await page.frameLocator(".solution-graph").locator("svg").waitFor();
  assert.match(await page.locator(".solution-context").innerText(), /Assertion witness/);
  assert.equal(await page.locator(".solution-index").inputValue(), "2"); assert.equal(requests.length, 0);
  assert.deepEqual(await geometry(page), before);
  await page.locator('[data-view="assertions"]').click();
  await page.locator("#check-line").fill("4"); await page.locator("#check-line-run").click(); await checked(page, 2);
  assert.equal(await page.locator(".assertions-table tbody tr").count(), 1);
  assert.match(await page.locator(".assertions-table").innerText(), /No counterexample within bounds/);
  await page.locator(".assertion-check").selectOption("0");
  await edit(page, text + "// newer edits\n");
  await page.locator(".assertions-table th button").first().click();
  assert.match(await page.locator("#overlay-title").innerText(), /captured revision/);
  assert.doesNotMatch(await page.locator(".diagnostic-source").innerText(), /newer edits/);
  assert.deepEqual(await geometry(page), before); await page.keyboard.press("Escape");
  await page.locator("#check-all").click(); await checked(page, 3);
  assert.match(await page.locator("#result-origin").innerText(), /source has newer edits/);
  assert.match(await page.locator(".output-log").innerText(), /Counterexample of/);
  if (process.env.WORKBENCH_SCREENSHOTS) {
    await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, "assertions-dock.png") });
  }
});

// [utest->req~assertion-dock~1]
test("imported Z3 line selection shows combined positions and stays with Reference while Draft remains independent", async t => {
  const page = await setup(t, 1024), directory = await mkdtemp(path.join(tmpdir(), "workbench-assertion-browser-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(path.join(directory, "main.cfr"), "//# OPTIONS --import=lib.cfr\nA ?\nassert [some A]\n");
  await writeFile(path.join(directory, "lib.cfr"), "B ?\n// library\nassert [some B]\n");
  await page.locator("#source-files").click();
  const chooser = page.waitForEvent("filechooser"); await page.locator("#open-folder").click(); await (await chooser).setFiles(directory);
  await page.locator("#bundle-entry").selectOption("main.cfr"); await page.locator("#accept-bundle").click();
  await page.locator("#confirm").waitFor({ state: "visible" }); await page.locator("#confirm-alternate").click();
  await page.waitForURL(/reference/); await page.locator("#backend").selectOption("z3"); await page.locator("#run").click(); await status(page, "Batch complete");
  const before = await geometry(page);
  await page.locator("#check-line").fill("3"); await page.locator("#check-line-run").click(); await checked(page, 1);
  assert.match(await page.locator(".assertions-target").innerText(), /combined model/);
  assert.equal(await page.locator(".assertions-table tbody tr").count(), 1);
  assert.match(await page.locator(".assertions-table").innerText(), /lib.cfr:3:9 · combined line 3/);
  await page.locator(".assertions-table th button").click(); assert.equal(await page.locator("#source-file").inputValue(), "lib.cfr");
  let release!: () => void, intercepted!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const captured = new Promise<void>(resolve => { intercepted = resolve; });
  await page.route("**/api/session/action", async route => {
    if (route.request().postDataJSON().action.kind === "check") { intercepted(); await gate; }
    await route.continue();
  });
  await page.locator("#check-all").click(); await captured;
  await page.locator('[data-slot="draft"]').click(); assert.equal(await page.locator("#check-all").isDisabled(), true);
  assert.equal(await page.locator("#check-line").inputValue(), ""); release();
  await page.locator('[data-slot="reference"]').click(); await checked(page, 2);
  assert.equal(await page.locator("#check-line").inputValue(), "3");
  assert.equal(await page.locator(".assertions-table tbody tr").count(), 2);
  assert.deepEqual(await geometry(page), before);
});

// [utest->req~assertion-dock~1]
test("temporal witnesses preserve active-trace targeting and retain check bounds after length changes", async t => {
  const page = await setup(t);
  await edit(page, "//# OPTIONS --tl=3\nMachine\n  xor mode\n    initial idle\n    active\n  [mode.idle --> mode.active]\nFlag ?\nassert [initially no Flag]\n");
  await page.locator("#backend").selectOption("z3"); await page.locator("#run").click(); await status(page, "Batch complete");
  const before = await geometry(page);
  await page.locator("#check-all").click(); await checked(page, 1);
  await page.getByRole("button", { name: /Text witness/ }).click();
  await page.locator(".solution-text").waitFor();
  assert.equal(await page.locator(".trace-fork").isDisabled(), true); assert.equal(await page.locator(".trace-active").isVisible(), true);
  await page.locator(".trace-active").click(); assert.equal(await page.locator(".solution-index").inputValue(), "1");
  assert.equal(await page.locator(".trace-fork").isDisabled(), false);
  await page.locator(".trace-length").fill("2"); await page.locator(".trace-set").click();
  await page.waitForFunction(() => document.querySelector("#effective-bounds")!.textContent!.includes("max trace length 2"));
  await page.locator('[data-view="assertions"]').click();
  assert.match(await page.locator(".assertions-summary").innerText(), /max trace length 3/);
  await page.locator('[data-view="text"]').click(); await page.locator(".trace-length").fill("1"); await page.locator(".trace-set").click();
  await page.waitForFunction(() => document.querySelector("#effective-bounds")!.textContent!.includes("max trace length 1"));
  await page.locator("#check-all").click(); await checked(page, 2);
  assert.match(await page.locator(".assertions-summary").innerText(), /vacuous/);
  assert.equal(await page.getByRole("button", { name: /witness for/ }).count(), 0);
  await page.locator(".assertion-check").selectOption("0");
  assert.match(await page.locator(".assertions-summary").innerText(), /max trace length 3/);
  assert.deepEqual(await geometry(page), before);
});

// [utest->req~assertion-dock~1]
test("assertion paging keeps a large catalogue usable without hiding source or output", async t => {
  const page = await setup(t, 1024);
  await edit(page, "A ?\n" + Array.from({ length: 106 }, () => "assert [some A || no A]\n").join(""));
  await page.locator("#backend").selectOption("choco"); await page.locator("#run").click(); await status(page, "Batch complete");
  const before = await geometry(page);
  await page.locator("#check-all").click(); await checked(page, 1);
  assert.equal(await page.locator(".assertions-table tbody tr").count(), 50);
  assert.equal(await page.locator(".assertions-page").innerText(), "1–50 of 106");
  await page.locator(".assertions-next").click(); await page.locator(".assertions-next").click();
  assert.equal(await page.locator(".assertions-table tbody tr").count(), 6);
  assert.match(await page.locator(".assertions-table").innerText(), /Device.cfr:107:9/);
  assert.deepEqual(await geometry(page), before);
});
