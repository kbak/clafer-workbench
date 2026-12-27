import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import { readFile, mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { unzipSync, strFromU8 } from "fflate";
import { pageFor, source, edit, open, waitStatus, boxes, anchors, browser, service } from "./browser-support.ts";

// [utest->req~shell-layout~1]
// [utest->req~shell-console~1]
test("native compile/solve/errors and overlays retain visible stable source/output anchors", async t => {
  const { page } = await pageFor(t);
  await page.locator("#compile").click(); await waitStatus(page, /Compilation complete/);
  assert.match(await page.locator(".output-log").innerText(), /Device/);
  await page.locator("#limit").fill("4"); await page.locator("#run").click(); await waitStatus(page, /Search exhausted within these bounds/);
  assert.equal(await page.locator("#results h3").count(), 2);
  for (const size of [{ width: 1440, height: 900 }, { width: 1024, height: 720 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(size); await anchors(page);
    const before = await boxes(page);
    for (const id of ["run-details", "settings", "help", "source-help", "output-help"]) {
      await page.locator(`#${id}`).click(); assert.deepEqual(await boxes(page), before); await anchors(page);
      await page.keyboard.press("Escape"); assert.deepEqual(await boxes(page), before);
      assert.equal(await page.evaluate(() => document.activeElement?.id), id);
    }
  }
  await page.locator("#source-resizer").focus(); const initial = (await boxes(page)).editor!.width;
  await page.keyboard.press("ArrowRight"); assert.ok((await boxes(page)).editor!.width > initial);
  await page.locator("#expand-output").click(); await anchors(page);
  await page.locator("#widen-analysis").click(); await anchors(page);
  await page.locator("#restore-layout").click();
  await edit(page, "Device\n  [ missing ]\n"); await page.locator("#compile").click(); await waitStatus(page, /Compilation failed/);
  assert.match(await page.locator(".output-log").innerText(), /missing/);
  await page.locator('[data-view="solutions"]').click(); assert.equal(await page.locator("#results h3").count(), 2);
  assert.match(await page.locator("#result-origin").innerText(), /newer edits/); await anchors(page);
  if (process.env.WORKBENCH_SCREENSHOTS) {
    await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, "compact-dock.png") });
  }
});

// [utest->req~shell-editor~1]
test("independent editor histories, explicit handoff, saved source and back/forward restoration", async t => {
  const { page } = await pageFor(t);
  const draft = "Draft\n  choice ?\n", reference = "Reference\n  option ?\n";
  await open(page, draft, "Draft.cfr");
  await page.locator("#scope").fill("3"); await page.locator("#scope").press("Tab");
  await open(page, reference, "Reference.cfr", true);
  await page.locator("#editor").click(); await page.keyboard.press("Control+End"); await page.keyboard.insertText("// edit\n");
  assert.match(await source(page), /edit/);
  await page.locator('[data-slot="draft"]').click(); assert.equal(await source(page), draft);
  assert.equal(await page.locator("#scope").inputValue(), "3");
  await page.locator('[data-slot="reference"]').click(); await page.locator("#undo").click(); assert.equal(await source(page), reference);
  await page.locator("#redo").click(); assert.match(await source(page), /edit/);
  await page.locator("#copy-target").selectOption("configure"); await page.locator("#copy-source").click();
  await page.waitForURL(/configure\/draft/); assert.match(await source(page), /Reference/);
  assert.equal(await page.locator("#limit").inputValue(), "10");
  assert.match(await page.locator("#result-origin").innerText(), /No result/);
  await page.goBack(); assert.match(page.url(), /ide\/reference/); assert.match(await source(page), /edit/);
  await page.goForward(); assert.match(page.url(), /configure\/draft/);
  const download = page.waitForEvent("download"); await page.locator("#save-source").click();
  const saved = await download;
  assert.equal(await readFile((await saved.path())!, "utf8"), await source(page));
});

// [utest->req~shell-console~1]
test("selected console text survives appended native output and clear preserves retained results", async t => {
  const { page, context } = await pageFor(t);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, Array.from({ length: 8 }, (_, i) => `Option${i} ?`).join("\n"));
  await page.locator("#compile").click(); await waitStatus(page, /Compilation complete/);
  await page.locator("#limit").fill("300");
  const selected = await page.locator(".output-log").evaluate(node => {
    const first = node.querySelector(".output-origin")!.firstChild!;
    const range = document.createRange(); range.setStart(first, 0); range.setEnd(first, 7);
    getSelection()!.removeAllRanges(); getSelection()!.addRange(range); return getSelection()!.toString();
  });
  await page.waitForFunction(() => !(document.querySelector("#follow") as HTMLInputElement).checked);
  // Dispatch the real button handler without asking the browser to clear the user's selection.
  await page.locator("#run").dispatchEvent("click"); await waitStatus(page, /Search exhausted/);
  assert.equal(await page.evaluate(() => getSelection()!.toString()), selected);
  assert.equal(await page.locator("#follow").isChecked(), false);
  await page.locator("#copy-output").click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await page.locator(".output-log").textContent());
  let displayed = 0;
  while (true) {
    displayed += await page.locator("#results h3").count();
    if (await page.locator("#next-results").isDisabled()) break;
    await page.locator("#next-results").click();
  }
  assert.equal(displayed, 256);
  assert.match(await page.locator("#result-page-label").innerText(), /251–256 of 256/);
  const results = await page.locator("#results h3").count();
  await page.locator("#clear-output").click(); await page.locator('#confirm button[value="cancel"]').click();
  assert.ok((await page.locator(".output-log").innerText()).length > 0);
  await page.locator("#clear-output").click(); await page.locator("#confirm-accept").click();
  await page.waitForFunction(() => document.querySelector(".output-log")!.textContent === "");
  assert.equal((await page.locator(".output-log").innerText()).length, 0);
  await page.locator("#run-details").click(); assert.match(await page.locator("#overlay-body").innerText(), /Batch: 256 of 300 · 256 retained/);
  assert.equal(await page.locator("#results h3").count(), results);
  const raw = page.locator("#overlay-body details").filter({ has: page.locator("summary", { hasText: "Raw output for this run" }) }).first();
  await raw.locator("summary").click();
  assert.match(await raw.locator("pre").innerText(), /No more instances found/);
});

// [utest->req~shell-editor~1]
// [utest->req~shell-transport~1]
test("tabs remain independent, Stop retains the session, Kill closes it, and reload starts fresh", async t => {
  const { page, context } = await pageFor(t), other = await context.newPage();
  await other.goto(service.origin); await other.locator(".ace_text-input").waitFor({ state: "attached" });
  await open(page, Array.from({ length: 24 }, (_, i) => `Choice${i} ?`).join("\n"));
  await page.locator("#limit").fill("100000"); await page.locator("#run").click();
  await page.waitForFunction(() => !(document.querySelector("#stop") as HTMLButtonElement).disabled);
  await page.locator("#stop").click(); await waitStatus(page, /Batch stopped/);
  assert.equal(await page.locator("#next").isDisabled(), false);
  await page.locator("#next").click();
  await page.waitForFunction(() => !(document.querySelector("#kill") as HTMLButtonElement).disabled);
  await page.locator("#kill").click(); await waitStatus(page, /Session closed/);
  assert.equal(await source(other), "Device\n  wireless ?\n"); assert.equal(await other.locator(".output-log").innerText(), "");
  await edit(page, "Unsaved\n");
  let warned = false;
  page.once("dialog", async dialog => { warned = dialog.type() === "beforeunload"; await dialog.accept(); });
  await page.reload(); await page.locator(".ace_text-input").waitFor({ state: "attached" });
  assert.equal(warned, true); assert.equal(await source(page), "Device\n  wireless ?\n");
  assert.equal(await page.locator(".output-log").innerText(), "");
});

// [utest->req~shell-editor~1]
// [utest->req~shell-layout~1]
test("deep and mid-size sources fold without losing text, and narrow screens retain usable panes", async t => {
  const { page } = await pageFor(t);
  const model = "Model\n" + Array.from({ length: 500 }, (_, i) => `  Feature${i} ?`).join("\n") + "\nDeep\n" + Array.from({ length: 20 }, (_, i) => `${"  ".repeat(i + 1)}Node${i}`).join("\n") + "\n";
  await open(page, model, "Large.cfr"); await page.locator("#fold-source").click();
  assert.ok(await page.evaluate(() => (window as any).ace.edit("editor").session.getAllFolds().length) >= 2);
  await page.locator('[data-tool="configure"]').click(); await page.locator('[data-tool="ide"]').click();
  assert.equal(await source(page), model);
  assert.ok(await page.evaluate(() => (window as any).ace.edit("editor").session.getAllFolds().length) >= 2);
  await page.locator("#unfold-source").click(); assert.equal(await page.evaluate(() => (window as any).ace.edit("editor").session.getAllFolds().length), 0);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok((await page.locator("#editor").boundingBox())!.height > 200);
  assert.ok((await page.locator(".output").boundingBox())!.height >= 200);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
});

// [utest->req~shell-editor~1]
test("welcome preference persists without storing model or running session state", async t => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  t.after(() => context.close());
  const page = await context.newPage(); await page.goto(service.origin);
  await page.locator("#welcome-preference").waitFor({ state: "visible" });
  await page.locator("#welcome-preference").uncheck(); await page.locator("#close-overlay").click();
  await page.reload(); await page.locator(".ace_text-input").waitFor({ state: "attached" });
  assert.equal(await page.locator("#overlay").isVisible(), false);
  await page.locator("#help").click(); assert.equal(await page.locator("#welcome-preference").isChecked(), false);
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), ["clafer.welcome"]);
});
