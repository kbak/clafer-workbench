import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { readFile, mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { unzipSync, strFromU8 } from "fflate";
import { startService } from "../server/http.ts";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";

const rawPages = new WeakSet<Page>();
let browser: Browser, service: Awaited<ReturnType<typeof startService>>;
before(async () => { browser = await chromium.launch({ headless: true }); });
// Disconnected tabs retain leases intentionally; independent cases must not share their session capacity.
beforeEach(async () => {
  const root = process.env.CLAFER_TOOLCHAIN_ROOT;
  if (!root) throw new Error("Browser checks require the pinned native toolchain");
  service = await startService({ client: new ClaferToolchain(installationFromRoot(root)), assets: path.resolve("dist") });
});
afterEach(async () => { await service?.close(); });
after(async () => { await browser?.close(); });
async function pageFor(t: { after: (fn: () => Promise<void>) => void }, viewport = { width: 1440, height: 900 }, nativeViews = false): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ viewport });
  const errors: string[] = [];
  await context.addInitScript(() => { if (window === window.top) localStorage.setItem("clafer.welcome", "off"); });
  const page = await context.newPage(); page.on("pageerror", error => errors.push(error.message));
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  await page.goto(service.origin); await page.locator(".ace_text-input").waitFor({ state: "attached" });
  if (!nativeViews) { rawPages.add(page); await page.locator('[data-view="solutions"]').click(); }
  return { page, context };
}
async function source(page: Page): Promise<string> { return page.evaluate(() => (window as any).ace.edit("editor").getValue()); }
async function edit(page: Page, text: string): Promise<void> {
  await page.locator("#editor").click();
  await page.waitForFunction(() => document.activeElement === document.querySelector("#editor .ace_text-input"), undefined, { timeout: 5000 });
  await page.keyboard.press("Control+a"); await page.keyboard.insertText(text);
  await page.waitForFunction(expected => (window as any).ace.edit("editor").getValue() === expected, text, { timeout: 5000 });
}
async function open(page: Page, text: string, name = "Test.cfr", reference = false): Promise<void> {
  await page.locator("#replace-draft").setChecked(!reference);
  const chooser = page.waitForEvent("filechooser"); await page.locator("#open-source").click();
  await (await chooser).setFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  await page.waitForFunction(expected => (document.querySelector("#confirm") as HTMLDialogElement).open || (window as any).ace.edit("editor").getValue() === expected, text);
  if (await page.locator("#confirm").isVisible()) await page.locator("#confirm-accept").click();
  await page.waitForFunction(expected => (window as any).ace.edit("editor").getValue() === expected, text);
  if (rawPages.has(page) && await page.locator('[data-tool="ide"]').getAttribute("aria-pressed") === "true") await page.locator('[data-view="solutions"]').click();
}
async function waitStatus(page: Page, pattern: RegExp): Promise<void> {
  try { await page.waitForFunction(({ source, flags }) => new RegExp(source, flags).test(document.querySelector("#run-state")!.textContent!), { source: pattern.source, flags: pattern.flags }, { timeout: 30_000 }); }
  catch (error) { throw new Error(`Expected ${pattern}; displayed: ${await page.locator("#run-state").innerText()}\n${(await page.locator(".output-log").innerText()).slice(-2000)}`, { cause: error }); }
}
async function boxes(page: Page) {
  return { editor: await page.locator("#editor").boundingBox(), output: await page.locator(".output").boundingBox(), results: await page.locator("#results").boundingBox() };
}
async function anchors(page: Page): Promise<void> {
  const size = page.viewportSize()!, b = await boxes(page);
  for (const box of [b.editor, b.output]) {
    assert.ok(box && box.width >= 250 && box.height >= 80);
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width + 1 && box.y + box.height <= size.height + 1);
  }
}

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
  await page.locator("#run-details").click(); assert.match(await page.locator("#overlay-body").innerText(), /256 results/);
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

// [utest->req~compiler-workflow~1]
// [utest->req~compiler-artifacts~1]
test("one Compile prepares native representations and metadata without extra requests when switching views", async t => {
  const { page } = await pageFor(t);
  let compilations = 0; page.on("request", request => { if (request.url().endsWith("/api/compile-all")) compilations++; });
  const model = "// visible comment <script>window.compromised = true</script>\nMachine\n  xor mode\n    initial idle\n    active\n  [ mode.idle --> mode.active ]\n";
  await open(page, model);
  await page.locator("#format").selectOption("core"); await page.locator("#compile").click(); await waitStatus(page, /Compilation complete/);
  assert.match(await page.locator(".artifact-content pre").innerText(), /--core/);
  assert.match(await page.locator(".artifact-content pre").innerText(), /Test.cfr/);
  await page.locator("#artifact").selectOption({ label: "Core model scopes" });
  const metadata = await page.locator(".artifact-content pre").innerText();
  const downloading = page.waitForEvent("download"); await page.locator("#download-artifact").click();
  const downloaded = await downloading; assert.equal(downloaded.suggestedFilename(), "Test.core.cfr-scope");
  assert.equal(await readFile((await downloaded.path())!, "utf8"), metadata);
  await page.locator("#format").selectOption("clafer");
  assert.match(await page.locator(".artifact-content pre").innerText(), /initial/);
  await page.locator("#format").selectOption("core");
  assert.match(await page.locator(".artifact-content pre").innerText(), /--core/);
  await page.locator("#format").selectOption("html");
  await page.frameLocator(".artifact-preview").locator("body").waitFor();
  assert.match(await page.frameLocator(".artifact-preview").locator("body").innerText(), /visible comment/);
  assert.equal(await page.locator(".artifact-preview").getAttribute("sandbox"), "");
  assert.equal(await page.evaluate(() => (window as any).compromised), undefined);
  await anchors(page);
  await page.locator("#artifact-view").click(); assert.match(await page.locator(".artifact-content pre").innerText(), /<!DOCTYPE html>/);
  await page.locator("#format").selectOption("graph");
  await page.frameLocator(".artifact-preview").locator("svg").waitFor();
  assert.match(await page.frameLocator(".artifact-preview").locator("svg").textContent() ?? "", /Machine/);
  const dotDownload = page.waitForEvent("download"); await page.locator("#download-artifact").click();
  const dot = await dotDownload; assert.equal(dot.suggestedFilename(), "Test.dot");
  assert.match(await readFile((await dot.path())!, "utf8"), /digraph/);
  assert.equal(await source(page), model); assert.equal(compilations, 1); await anchors(page);
});

// [utest->req~compiler-diagnostics~1]
// [utest->req~compiler-artifacts~1]
test("diagnostics navigate only their captured revision while valid artifacts remain inspectable", async t => {
  const { page } = await pageFor(t);
  await page.locator("#compile").click(); await waitStatus(page, /Compilation complete/);
  const good = await page.locator(".artifact-content pre").innerText();
  await edit(page, "Device\n  [ missing ]\n");
  await page.locator("#compile").click(); await waitStatus(page, /Compilation failed/);
  assert.equal(await page.locator(".artifact-content pre").innerText(), good);
  assert.match(await page.locator("#result-origin").innerText(), /Previous successful/);
  await page.locator("#format").selectOption("html");
  await page.frameLocator(".artifact-preview").locator("body").waitFor();
  assert.match(await page.frameLocator(".artifact-preview").locator("body").innerText(), /missing/);
  assert.match(await page.locator(".artifact-toolbar").innerText(), /diagnostic/i);
  const before = await boxes(page);
  await page.locator("#problems").click(); assert.deepEqual(await boxes(page), before);
  await page.getByRole("button", { name: "Device.cfr:2:5", exact: true }).click();
  assert.equal(await page.evaluate(() => (window as any).ace.edit("editor").getCursorPosition().row), 1);
  assert.equal(await page.evaluate(() => (window as any).ace.edit("editor").getCursorPosition().column), 4);
  await edit(page, "Device\n  fixed ?\n"); await page.locator("#problems").click();
  await page.getByRole("button", { name: "Device.cfr:2:5", exact: true }).click();
  assert.match(await page.locator("#overlay-title").innerText(), /Captured source/);
  assert.match(await page.locator(".diagnostic-line").innerText(), /missing/);
  assert.equal(await source(page), "Device\n  fixed ?\n");
  assert.equal(await page.evaluate(() => (window as any).ace.edit("editor").session.getAnnotations().length), 0);
  await anchors(page);
  await page.keyboard.press("Escape"); assert.equal(await page.evaluate(() => document.activeElement?.id), "problems");
});

// [utest->req~source-imports~1]
// [utest->req~shell-editor~1]
test("folder authoring, independent companion edits and bundle downloads preserve entry, contents and Draft", async t => {
  const { page } = await pageFor(t), draft = "KeepDraft\n";
  await edit(page, draft);
  const directory = await mkdtemp(path.join(tmpdir(), "workbench-browser-bundle-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(path.join(directory, "nested")); await mkdir(path.join(directory, "parts"));
  const entry = '//# OPTIONS --import="../parts/base.cfr"\nDevice : Base\n';
  await writeFile(path.join(directory, "nested/root.cfr"), entry);
  await writeFile(path.join(directory, "parts/base.cfr"), "abstract Base\n  value -> integer = 3\n");
  await page.locator("#replace-draft").uncheck();
  const before = await boxes(page); await page.locator("#source-files").click(); assert.deepEqual(await boxes(page), before);
  const chooser = page.waitForEvent("filechooser"); await page.locator("#open-folder").click(); await (await chooser).setFiles(directory);
  await page.locator("#bundle-entry").selectOption("nested/root.cfr"); await page.locator("#accept-bundle").click();
  await page.waitForURL(/ide\/reference/); assert.equal(await source(page), entry);
  assert.match(await page.locator("#entry-file-label").innerText(), /nested\/root.cfr/);
  await page.locator("#source-file").selectOption("parts/base.cfr");
  const companion = "abstract Base\n  value -> integer = 4\n"; await edit(page, companion);
  await page.locator("#source-file").selectOption("nested/root.cfr"); assert.equal(await source(page), entry);
  const editedEntry = entry + "// unsaved entry\n"; await edit(page, editedEntry);
  await page.locator("#source-file").selectOption("parts/base.cfr"); await page.locator("#undo").click(); assert.match(await source(page), /= 3/);
  await page.locator("#redo").click(); assert.equal(await source(page), companion);
  const saving = page.waitForEvent("download"); await page.locator("#save-source").click();
  assert.equal(await readFile((await (await saving).path())!, "utf8"), companion);
  assert.match(await page.locator("#source-state").innerText(), /modified/i);
  await page.locator("#compile").click(); await waitStatus(page, /Compilation complete/);
  await page.locator("#limit").fill("2"); await page.locator("#run").click(); await waitStatus(page, /Search exhausted/);
  await page.locator('[data-view="solutions"]').click(); assert.match(await page.locator("#results").innerText(), /"value":4/);
  await page.locator("#source-files").click(); await page.locator("#captured-imports summary", { hasText: "parts/base.cfr" }).click();
  await page.locator("#captured-imports pre").waitFor({ state: "visible" });
  assert.match(await page.locator("#captured-imports").innerText(), /= 4/);
  const bundleDownload = page.waitForEvent("download"); await page.locator("#save-bundle").click();
  const bundle = unzipSync(await readFile((await (await bundleDownload).path())!));
  assert.equal(strFromU8(bundle["nested/root.cfr"]!), editedEntry); assert.equal(strFromU8(bundle["parts/base.cfr"]!), companion);
  assert.equal(JSON.parse(strFromU8(bundle["clafer-workbench.json"]!)).entry, "nested/root.cfr");
  await page.keyboard.press("Escape"); assert.doesNotMatch(await page.locator("#source-state").innerText(), /modified/i);
  await page.locator('[data-slot="draft"]').click(); assert.equal(await source(page), draft);
  await page.locator('[data-slot="reference"]').click(); assert.equal(await source(page), companion);
  const invalid = "abstract Base\n  [ missing ]\n"; await edit(page, invalid); assert.equal(await source(page), invalid);
  await page.locator("#source-file").selectOption("nested/root.cfr");
  const submitting = page.waitForRequest(request => request.url().endsWith("/api/compile-all"));
  await page.locator("#compile").click(); const request = await submitting;
  assert.equal(request.postDataJSON().source.files["parts/base.cfr"], invalid);
  await waitStatus(page, /Compilation failed/);
  assert.equal(await page.locator("#next").isDisabled(), false);
  const continuing = page.waitForResponse(response => response.url().endsWith("/api/session/action"));
  await page.locator("#next").click(); assert.equal((await continuing).status(), 202);
  await page.locator("#problems").click(); await page.getByRole("button", { name: "parts/base.cfr:2:5", exact: true }).click();
  assert.equal(await page.locator("#source-file").inputValue(), "parts/base.cfr");
  assert.equal(await page.evaluate(() => (window as any).ace.edit("editor").getCursorPosition().row), 1);
  await page.locator("#run-details").click();
  const solved = page.locator("#overlay-body section").filter({ has: page.locator("h3", { hasText: "Solve · reference" }) });
  const imports = solved.locator("details").filter({ has: page.locator("summary", { hasText: "Captured source bundle and imports" }) });
  await imports.locator(":scope > summary").click(); await imports.getByText("parts/base.cfr", { exact: true }).click();
  await imports.locator("pre").waitFor({ state: "visible" });
  assert.match(await imports.innerText(), /= 4/); assert.doesNotMatch(await imports.innerText(), /missing/);
  await anchors(page);
});

// [utest->req~source-imports~1]
// [utest->req~workspace-handoff~1]
test("late URL loads retain their chosen target and reject edits to that target during loading", async t => {
  const { page } = await pageFor(t);
  let release!: () => void;
  let arrived!: () => void;
  let waiting = new Promise<void>(resolve => { arrived = resolve; });
  await page.route("**/api/load-url", async route => {
    const request = route.request().postDataJSON();
    const gate = new Promise<void>(resolve => { release = resolve; }); arrived(); await gate;
    await route.fulfill({ contentType: "application/x-ndjson", body: JSON.stringify({ type: "started", requestId: request.requestId }) + "\n" +
      JSON.stringify({ type: "result", kind: "load-url", value: { title: "Remote.cfr", entry: "Remote.cfr", files: { "Remote.cfr": "Remote\n" }, importBase: request.url } }) + "\n" });
  });
  await edit(page, "Draft\n"); await page.locator("#replace-draft").uncheck(); await page.locator("#source-files").click();
  await page.locator("#source-url").fill("https://example.org/Remote.cfr"); await page.locator("#load-url").click(); await waiting;
  await page.keyboard.press("Escape"); await edit(page, "Draft with later changes\n"); release();
  await page.waitForURL(/ide\/reference/); assert.equal(await source(page), "Remote\n");
  await page.locator("#source-files").click(); assert.equal(await page.locator("#import-base").inputValue(), "https://example.org/Remote.cfr");
  await page.keyboard.press("Escape"); await page.locator('[data-slot="draft"]').click(); assert.equal(await source(page), "Draft with later changes\n");
  waiting = new Promise<void>(resolve => { arrived = resolve; });
  await page.locator("#replace-draft").check(); await page.locator("#source-files").click();
  await page.locator("#source-url").fill("https://example.org/Another.cfr"); await page.locator("#load-url").click(); await waiting;
  await page.keyboard.press("Escape"); await edit(page, "Keep this edit\n"); release();
  await page.waitForFunction(() => document.querySelector("#notice")?.textContent?.includes("destination changed"));
  assert.equal(await source(page), "Keep this edit\n"); assert.equal(await page.locator("#confirm").isVisible(), false); await anchors(page);
});

// [utest->req~session-dock~1]
// [utest->req~session-controls~1]
// [utest->req~session-recovery~1]
test("Compact Dock retains bounds and source identity across scope edits, disconnection and Quit", async t => {
  const { page } = await pageFor(t);
  await open(page, "A ?\nB ?\n"); await page.locator("#backend").selectOption("alloy");
  await page.locator("#run").click(); await waitStatus(page, /Batch complete/);
  assert.equal(await page.locator("#backend").isDisabled(), true);
  assert.equal(await page.locator("#results h3").count(), 1);
  const before = await boxes(page);
  await page.locator("#scope").fill(""); await page.locator("#set-scope").click();
  await page.waitForFunction(() => document.querySelector("#notice")!.textContent!.includes("must be an integer"));
  assert.match(await page.locator("#effective-bounds").innerText(), /scope 1.*bounds 0/);
  await page.locator("#maxint").fill("8"); await page.locator("#set-maxint").click();
  await page.waitForFunction(() => document.querySelector("#effective-bounds")!.textContent!.includes("integer -16…15"));
  assert.match(await page.locator("#effective-bounds").innerText(), /requested max-int: 8/);
  assert.match(await page.locator("#results h3").innerText(), /bounds 0/);
  await page.locator("#bounds").click(); assert.deepEqual(await boxes(page), before);
  await page.locator("#scope-search").fill("A");
  await page.getByRole("spinbutton", { name: "Requested scope for A", exact: true }).fill("0");
  await page.getByRole("button", { name: "Set scope for A", exact: true }).click();
  await page.waitForFunction(() => [...document.querySelectorAll("#scope-rows tr")].some(r => r.querySelector("th small")?.textContent === "A" && r.querySelector("td")?.textContent === "0"));
  await page.keyboard.press("Escape");
  await edit(page, "Changed ?\n");
  await page.locator("#next").click();
  await page.waitForFunction(() => document.querySelectorAll("#results h3").length === 2);
  assert.match(await page.locator("#session-state").innerText(), /editor has newer edits/);
  assert.doesNotMatch(await page.locator("#results").innerText(), /Changed/);
  let dropped = false;
  await page.route("**/api/session/action", async route => {
    const data = route.request().postDataJSON();
    if (!dropped && data.action.kind === "next") { dropped = true; await route.fetch(); await route.abort("failed"); }
    else await route.continue();
  });
  await page.locator("#next").click();
  await page.locator("#reconnect").waitFor({ state: "visible" });
  assert.equal(await page.locator("#results h3").count(), 2);
  await page.locator("#reconnect").click();
  await page.waitForFunction(() => document.querySelectorAll("#results h3").length === 3);
  await page.waitForFunction(() => !(document.querySelector("#next") as HTMLButtonElement).disabled);
  assert.equal(await page.locator("#results h3").count(), 3);
  await page.locator("#quit").click(); await waitStatus(page, /Session closed/);
  assert.equal(await page.locator("#next").isDisabled(), true); assert.equal(await page.locator("#run").isDisabled(), false);
  assert.equal(await page.locator("#results h3").count(), 3); await anchors(page);
});

// [utest->req~session-dock~1]
// [utest->req~session-declarations~1]
test("scope editing stays bounded for hundreds of declarations and deep repeated names", async t => {
  const { page } = await pageFor(t);
  const model = Array.from({ length: 40 }, (_, branch) =>
    `Root${branch}\n` + Array.from({ length: 12 }, (_, depth) => `${"  ".repeat(depth + 1)}longDeclarationAtDepth${depth}\n`).join("")).join("");
  await open(page, model); await page.locator("#backend").selectOption("choco");
  await page.locator("#run").click(); await waitStatus(page, /Batch complete/);
  await page.setViewportSize({ width: 1024, height: 720 });
  await page.locator("#bounds").click();
  const panel = await page.locator("#overlay-body").boundingBox(), firstAction = await page.locator("#scope-rows button").first().boundingBox();
  assert.ok(panel && firstAction && firstAction.y >= panel.y && firstAction.y + firstAction.height <= panel.y + panel.height, "scope editing must be visible without scrolling through introductory text");
  assert.equal(await page.locator("#scope-rows tr").count(), 50);
  assert.match(await page.locator("#scope-page").innerText(), /1–50 of 52[01]/);
  await page.locator("#scope-next").click(); assert.match(await page.locator("#scope-page").innerText(), /51–100/);
  await page.locator("#scope-search").fill("longDeclarationAtDepth11");
  assert.equal(await page.locator("#scope-rows tr").count(), 40);
  assert.equal(await page.locator("#scope-next").isDisabled(), true);
  const fullPath = "Root12 :: " + Array.from({ length: 12 }, (_, i) => `longDeclarationAtDepth${i}`).join(" :: ");
  await page.locator("#scope-search").fill(fullPath);
  assert.equal(await page.locator("#scope-rows tr").count(), 1);
  assert.ok((await page.locator("#scope-rows th").innerText()).includes(fullPath));
  const nativeUid = await page.locator("#scope-rows th small").innerText();
  await page.getByRole("spinbutton", { name: `Requested scope for ${nativeUid}`, exact: true }).fill("2");
  await page.getByRole("button", { name: `Set scope for ${nativeUid}`, exact: true }).click();
  await page.waitForFunction(() => document.querySelector("#scope-rows tr td")?.textContent === "2");
  assert.equal(await page.locator(".scope-table").evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
  await anchors(page); await page.keyboard.press("Escape");
  await page.locator("#quit").click(); await waitStatus(page, /Session closed/);
});

// [utest->req~session-reload~1]
// [utest->req~shell-layout~1]
test("Compile reloads its captured Reference in the background, preserves visible results during preparation, and survives optional export failure", async t => {
  const native = new ClaferToolchain(installationFromRoot(process.env.CLAFER_TOOLCHAIN_ROOT!));
  let release!: () => void, markEntered!: () => void;
  const entered = new Promise<void>(resolve => { markEntered = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; }); t.after(() => release());
  const local = await startService({ assets: path.resolve("dist"), client: {
    compile: native.compile.bind(native), solve: native.solve.bind(native),
    async compileAll(...args) {
      const compiled = await native.compileAll(...args);
      return { ...compiled, status: "partial" as const, outputs: compiled.outputs.map(output => output.format === "alloy" ?
        { ...output, artifact: null, artifacts: [], process: { ...output.process, code: 1, stderr: "Optional Alloy export failed" } } : output) };
    },
    async openSession(...args) {
      if (args[0].files[args[0].entry]!.includes("C ?")) { markEntered(); await held; }
      return native.openSession(...args);
    },
  } }); t.after(() => local.close());
  const { page } = await pageFor(t); await page.goto(local.origin); await page.locator('[data-view="solutions"]').click();
  const draft = await source(page); await open(page, "A ?\nB ?\n", "Reload.cfr", true);
  await page.locator("#backend").selectOption("choco"); await page.locator("#run").click(); await waitStatus(page, /Batch complete/);
  await page.locator("#scope").fill("3"); await page.locator("#set-scope").click();
  await page.waitForFunction(() => document.querySelector("#effective-bounds")!.textContent!.includes("scope 3"));
  await page.locator("#maxint").fill("8"); await page.locator("#set-maxint").click();
  await page.waitForFunction(() => document.querySelector("#effective-bounds")!.textContent!.includes("max 8"));
  const before = await boxes(page), oldResults = await page.locator("#results section").allTextContents();
  await edit(page, "A ?\nB ?\nC ?\n"); await page.locator("#compile").click();
  await page.waitForFunction(() => document.querySelector("#session-state")!.textContent!.includes("Reload revision"));
  await entered; assert.deepEqual(await page.locator("#results section").allTextContents(), oldResults);
  assert.equal(await page.locator("#compile").isDisabled(), true); assert.equal(await page.locator("#next").isDisabled(), true);
  assert.equal(await page.locator("#stop").innerText(), "Cancel reload");
  assert.deepEqual(await boxes(page), before, "preparation must not move source/output/results panes");
  await edit(page, "A ?\nB ?\nC ?\nLaterEdit ?\n");
  await page.locator('[data-slot="draft"]').click(); assert.equal(await source(page), draft);
  await page.locator('[data-tool="configure"]').click(); assert.equal(await page.locator("#session-state").innerText(), "No solver session loaded");
  release();
  await page.locator('[data-tool="ide"]').click(); await page.locator('[data-slot="reference"]').click();
  await page.waitForFunction(() => document.querySelector("#stop")!.textContent === "Stop batch" && !document.querySelector<HTMLButtonElement>("#next")!.disabled);
  assert.match(await page.locator("#session-state").innerText(), /editor has newer edits/);
  assert.match(await source(page), /LaterEdit/); assert.doesNotMatch(await page.locator("#results").innerText(), /LaterEdit/);
  assert.match(await page.locator("#effective-bounds").innerText(), /scope 3.*max 8/);
  assert.match(await page.locator(".output-log").innerText(), /Reload \(includes provisional startup output\)/);
  await page.locator("#run-details").click(); const detailBox = await boxes(page); assert.deepEqual(detailBox, before);
  const reload = page.locator("#overlay-body section").filter({ has: page.locator("h3", { hasText: "Reload · reference" }) });
  assert.match(await reload.innerText(), /Reload: committed/); assert.match(await reload.innerText(), /Actual launch: choco, scope 3/);
  await reload.getByText("Scope and integer transfer", { exact: true }).click(); assert.match(await reload.innerText(), /New scope: C/);
  await anchors(page);
});

// [utest->req~session-reload~1]
test("Cancel reload returns to the old usable session and never replaces its results", async t => {
  const native = new ClaferToolchain(installationFromRoot(process.env.CLAFER_TOOLCHAIN_ROOT!));
  let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; }); t.after(() => release());
  const local = await startService({ assets: path.resolve("dist"), client: { compile: native.compile.bind(native), compileAll: native.compileAll.bind(native), solve: native.solve.bind(native),
    async openSession(...args) { if (args[0].files[args[0].entry]!.includes("Replacement")) await held; return native.openSession(...args); },
  } }); t.after(() => local.close());
  const { page } = await pageFor(t); await page.goto(local.origin); await page.locator('[data-view="solutions"]').click();
  await edit(page, "A ?\nB ?\n"); await page.locator("#run").click(); await waitStatus(page, /Batch complete/);
  const oldOrigin = await page.locator("#result-origin").innerText();
  await edit(page, "A ?\nB ?\nReplacement ?\n"); await page.locator("#compile").click();
  await page.waitForFunction(() => document.querySelector("#stop")!.textContent === "Cancel reload" && !document.querySelector<HTMLButtonElement>("#stop")!.disabled);
  await page.locator("#stop").click(); release();
  await page.waitForFunction(() => document.querySelector("#stop")!.textContent === "Stop batch" && !document.querySelector<HTMLButtonElement>("#next")!.disabled);
  assert.ok((await page.locator("#result-origin").innerText()).startsWith(oldOrigin));
  assert.doesNotMatch(await page.locator("#results").innerText(), /Replacement/);
  await page.locator("#next").click(); await page.waitForFunction(() => document.querySelectorAll("#results section").length === 2);
  assert.match(await page.locator("#session-state").innerText(), /editor has newer edits/); await anchors(page);
});

async function matrixReady(page: Page, count: number): Promise<void> {
  try { await page.waitForFunction(n => document.querySelector('.matrix-counts')?.textContent?.includes(`${n} matching / ${n} working`), count, { timeout: 30_000 }); }
  catch (error) { throw new Error(`Matrix expected ${count}: ${await page.locator('#results').innerText()}\n${await page.locator('.output-log').innerText()}`, { cause: error }); }
}
async function workingDownload(page: Page): Promise<string[]> {
  const pending = page.waitForEvent('download'); await page.locator('.matrix-save').click();
  const download = await pending; assert.match(download.suggestedFilename(), /\.working\.data$/);
  return (await readFile((await download.path())!, 'utf8')).trimEnd().split('\n');
}

// [utest->req~matrix-dock~1]
// [utest->req~matrix-filters~1]
test('Configure matrix filters, exact inspection, removal/undo and working export preserve source/output and raw results', async t => {
  const { page } = await pageFor(t);
  await page.locator('[data-tool="configure"]').click();
  const model = 'Device\n  feature ?\n  cost -> int\n  [ cost >= 1 && cost <= 3 ]\n';
  await open(page, model); await page.locator('#limit').fill('10'); await page.locator('#run').click(); await matrixReady(page, 6);
  assert.equal(await page.locator('[data-view="matrix"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.matrix-state').isVisible(), false); await anchors(page);
  const original = await workingDownload(page), initial = await boxes(page); assert.equal(original.length, 6);
  const requests: string[] = []; page.on('request', req => { if (/\/api\//.test(req.url()) && req.method() === 'POST') requests.push(req.url()); });
  await page.getByRole('combobox', { name: 'Choice for Device/feature', exact: true }).selectOption('require');
  assert.match(await page.locator('.matrix-counts').innerText(), /3 matching \/ 6 working/);
  await page.getByRole('button', { name: 'Value filter for Device/cost', exact: true }).click();
  await page.locator('[name="min"]').fill('2'); await page.locator('[name="max"]').fill('2'); await page.getByRole('button', { name: 'Apply filter', exact: true }).click();
  assert.match(await page.locator('.matrix-counts').innerText(), /1 matching \/ 6 working/);
  await page.locator('[name="pattern"]').fill('['); await page.getByRole('button', { name: 'Apply filter', exact: true }).click();
  assert.match(await page.locator('.matrix-filter-error').innerText(), /Previous filter retained/);
  assert.match(await page.locator('.matrix-counts').innerText(), /1 matching \/ 6 working/);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Value filter for Device/cost');
  assert.deepEqual(await boxes(page), initial);
  const removed = Number((await page.locator('.matrix-remove').getAttribute('aria-label'))!.match(/\d+/)![0]);
  await page.getByRole('button', { name: /^Inspect Device\/cost, variant/ }).click();
  assert.match(await page.locator('#overlay-body').innerText(), /Concrete path: Device\$.*cost\$/);
  assert.match(await page.locator('#overlay-body').innerText(), /Exact mathematical value: 2/);
  assert.deepEqual(await boxes(page), initial); await page.keyboard.press('Escape');
  await page.locator('.matrix-remove').click();
  assert.match(await page.locator('.matrix-counts').innerText(), /0 matching \/ 5 working · 6 retained/);
  assert.deepEqual(await workingDownload(page), original.filter((_, i) => i !== removed - 1));
  await page.locator('.matrix-undo').click(); assert.match(await page.locator('.matrix-counts').innerText(), /1 matching \/ 6 working/);
  await page.locator('.matrix-search').fill('cost'); await page.locator('.matrix-reset').click(); await matrixReady(page, 6);
  assert.equal(await page.locator('.matrix-search').inputValue(), 'cost'); assert.deepEqual(await workingDownload(page), original);
  assert.equal(await source(page), model); assert.deepEqual(requests, []);
  await page.locator('[data-view="solutions"]').click(); assert.equal(await page.locator('#results h3').count(), 6);
  await page.locator('[data-view="matrix"]').click(); assert.equal(await page.locator('.matrix-search').inputValue(), 'cost');
  await open(page, 'Reference ?\n', 'Reference.cfr', true); await page.locator('#run').click(); await matrixReady(page, 2);
  await page.getByRole('combobox', { name: 'Choice for Reference', exact: true }).selectOption('exclude');
  await page.locator('[data-slot="draft"]').click(); assert.equal(await page.locator('.matrix-search').inputValue(), 'cost'); await matrixReady(page, 6);
  await page.locator('[data-slot="reference"]').click(); assert.match(await page.locator('.matrix-counts').innerText(), /1 matching \/ 2 working/); await anchors(page);
});

// [utest->req~matrix-dock~1]
// [utest->req~matrix-filters~1]
test('matrix appends and pages native variants, retaining filters, focus and scroll with Distinct across pages', async t => {
  const { page } = await pageFor(t);
  await page.locator('[data-tool="configure"]').click();
  await open(page, 'Root\n' + Array.from({ length: 8 }, (_, i) => `  bit${i} ?\n`).join('') + '  score -> int = 1\n');
  await page.locator('#limit').fill('100'); await page.locator('#run').click(); await matrixReady(page, 100); await waitStatus(page, /Batch complete/);
  await page.getByRole('button', { name: 'Value filter for Root/score', exact: true }).click();
  await page.locator('[name="min"]').fill('1'); await page.getByRole('button', { name: 'Apply filter', exact: true }).click(); await page.keyboard.press('Escape');
  await page.locator('.matrix-search').fill('Root/score');
  await page.locator('.matrix-scroll').evaluate(el => { el.scrollLeft = 500; });
  await page.locator('#limit').fill('200'); await page.locator('#next').click(); await page.locator('.matrix-search').focus();
  await matrixReady(page, 256); await waitStatus(page, /Search exhausted/);
  assert.equal(await page.locator('.matrix-search').inputValue(), 'Root/score');
  assert.equal(await page.evaluate(() => document.activeElement?.className), 'matrix-search');
  assert.equal(await page.locator('.matrix-scroll').evaluate(el => el.scrollLeft), 500);
  assert.match(await page.locator('.matrix-filters').innerText(), /1…∞/);
  await page.locator('.matrix-search').fill(''); await page.locator('.matrix-distinct').click();
  const score = page.locator('tr').filter({ has: page.getByRole('combobox', { name: 'Choice for Root/score', exact: true }) });
  assert.match((await score.getAttribute('class'))!, /matrix-uniform/);
  for (let i = 0; i < 8; i++) {
    const bit = page.locator('tr').filter({ has: page.getByRole('combobox', { name: `Choice for Root/bit${i}`, exact: true }) });
    assert.equal(await bit.getAttribute('class'), null);
  }
  await page.locator('.matrix-next').click(); await page.locator('.matrix-next').click();
  assert.match(await page.locator('.matrix-counts').innerText(), /56 on this page/);
  assert.equal(await page.getByRole('button', { name: 'Inspect variant 256', exact: true }).count(), 1);
  assert.equal(await page.locator('.matrix-next').isDisabled(), true); assert.equal((await workingDownload(page)).length, 256);
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 720 }]) {
    await page.setViewportSize(viewport); await anchors(page); assert.ok((await page.locator('.matrix-scroll').boundingBox())!.height >= 80);
    if (process.env.WORKBENCH_SCREENSHOTS) { await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, `matrix-${viewport.width}.png`) }); }
  }
  if (process.env.WORKBENCH_SCREENSHOTS) { await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, 'compact-matrix.png') }); }
});

// [utest->req~matrix-rows~1]
// [utest->req~matrix-dock~1]
test('matrix handles hundreds of native declarations and deep paths, inherited repeated values and reference targets', async t => {
  const { page } = await pageFor(t); await page.locator('[data-tool="configure"]').click();
  const model = 'Root\n' + Array.from({ length: 487 }, (_, i) => `  f${i}\n`).join('') + Array.from({ length: 12 }, (_, i) => `${'  '.repeat(i + 1)}d${i}\n`).join('');
  await open(page, model); await page.locator('#limit').fill('1'); await page.locator('#run').click(); await matrixReady(page, 1);
  assert.equal(await page.locator('.matrix-row-page').innerText(), '1–80 / 500');
  for (let i = 0; i < 6; i++) await page.locator('.matrix-row-next').click();
  assert.equal(await page.locator('.matrix-row-page').innerText(), '481–500 / 500');
  const fullPath = 'Root/' + Array.from({ length: 12 }, (_, i) => `d${i}`).join('/');
  const initial = await boxes(page); await page.locator('.matrix-name').filter({ hasText: /^d11$/ }).click();
  assert.ok((await page.locator('#overlay-body').innerText()).includes(fullPath)); assert.deepEqual(await boxes(page), initial); await page.keyboard.press('Escape');
  await page.locator('.matrix-search').fill(`${fullPath}, Root/f486`); assert.equal(await page.locator('.matrix-table tbody tr').count(), 2); await anchors(page);
  await open(page, 'abstract Base\n  value -> int = 2\nItem : Base 2\nref -> Base\n');
  await page.locator('#scope').fill('3'); await page.locator('#run').click(); await matrixReady(page, 1);
  await page.getByRole('button', { name: /^Inspect Item\/value, variant/ }).click();
  assert.equal(await page.locator('#overlay-body section').count(), 2); assert.match(await page.locator('#overlay-body').innerText(), /Declaration: Base\/value/);
  await page.keyboard.press('Escape'); await page.getByRole('button', { name: /^Inspect ref, variant/ }).click();
  await page.getByRole('button', { name: /^Inspect target Item/ }).click();
  assert.match(await page.locator('#overlay-title').innerText(), /Reference target · Item/); await anchors(page);
});

// [utest->req~matrix-dock~1]
// [utest->req~matrix-rows~1]
// [utest->req~matrix-filters~1]
test('matrix exposes exact Z3 values and optimization quality controls with independent tool state', async t => {
  const { page } = await pageFor(t); await page.locator('[data-tool="configure"]').click();
  await open(page, 'n -> int\n[ n = 9007199254740992 || n = 9007199254740993 ]\ns -> string = "<b>Alpha</b>"\n');
  await page.locator('#backend').selectOption('z3'); await page.locator('#limit').fill('3'); await page.locator('#run').click(); await matrixReady(page, 2);
  assert.equal(await page.locator('.matrix-table b').count(), 0);
  await page.getByRole('button', { name: 'Sort variants by n: ascending', exact: true }).click();
  const nrow = page.locator('tr').filter({ has: page.getByRole('combobox', { name: 'Choice for n', exact: true }) });
  assert.deepEqual(await nrow.locator('td button').allTextContents(), ['9007199254740992', '9007199254740993']);
  await page.getByRole('button', { name: 'Value filter for n', exact: true }).click(); await page.locator('[name="min"]').fill('9007199254740993');
  await page.getByRole('button', { name: 'Apply filter', exact: true }).click(); await page.keyboard.press('Escape');
  assert.match(await page.locator('.matrix-counts').innerText(), /1 matching \/ 2 working/);
  await page.getByRole('button', { name: /^Inspect n, variant/ }).click(); assert.match(await page.locator('#overlay-body').innerText(), /Exact mathematical value: 9007199254740993/); await page.keyboard.press('Escape');
  await page.locator('[data-tool="optimize"]').click();
  await open(page, 'abstract Item\n  cost -> int = 1\npart : Item\nprice -> int = 2\ntotal_cost -> int = 3\n<< min total_cost >>\n');
  await page.locator('#scope').fill('1'); await page.locator('#run').click(); await matrixReady(page, 1);
  assert.equal(await page.locator('.matrix-remove').count(), 0); assert.equal(await page.locator('.matrix-qualities').isVisible(), true);
  await page.locator('.matrix-qualities input').uncheck();
  assert.equal(await page.getByRole('combobox', { name: 'Choice for part/cost', exact: true }).count(), 0);
  assert.equal(await page.getByRole('combobox', { name: 'Choice for price', exact: true }).count(), 0);
  assert.equal(await page.getByRole('combobox', { name: 'Choice for total_cost', exact: true }).count(), 1);
  await page.locator('[data-tool="configure"]').click(); assert.match(await page.locator('.matrix-counts').innerText(), /1 matching \/ 2 working/); await anchors(page);
});

// [utest->req~matrix-dock~1]
test('matrix keeps native trace states inside one variant and limits state controls to temporal results', async t => {
  const { page } = await pageFor(t);
  await open(page, '//# OPTIONS --tl=3\nMachine\n  xor mode\n    initial idle\n    active\n  [ mode.idle --> mode.active ]\n');
  await page.locator('#run').click(); await waitStatus(page, /Batch complete/); await page.locator('[data-view="matrix"]').click(); await matrixReady(page, 1);
  assert.equal(await page.locator('.matrix-state').isVisible(), true);
  const count = await page.locator('.matrix-state select option').count(); assert.ok(count > 1);
  const original = await workingDownload(page); assert.equal(original.length, 1);
  await page.locator('.matrix-state select').selectOption(String(count - 1)); await matrixReady(page, 1);
  assert.deepEqual(await workingDownload(page), original);
  await page.getByRole('button', { name: 'Inspect trace 1', exact: true }).click();
  assert.match(await page.locator('#overlay-body').innerText(), /loop to state/); await page.keyboard.press('Escape');
  await anchors(page);
});

async function solutionReady(page: Page, ordinal: number): Promise<void> {
  await page.waitForFunction(n => document.querySelector<HTMLInputElement>('.solution-index')?.value === String(n) && !document.querySelector<HTMLButtonElement>('.solution-text-download')?.disabled, ordinal);
}
async function solutionDownload(page: Page, type: 'text' | 'dot' | 'svg'): Promise<{ name: string; text: string }> {
  const pending = page.waitForEvent('download'); await page.locator(`.solution-${type}-download`).click(); const file = await pending;
  return { name: file.suggestedFilename(), text: await readFile((await file.path())!, 'utf8') };
}

// [utest->req~ide-views~1]
// [utest->req~solution-render~1]
test('IDE native views preserve Diff choice, exact downloads, retained selection and stable dock', async t => {
  const { page } = await pageFor(t, { width: 1440, height: 900 }, true);
  assert.equal(await page.locator('[data-view="text"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#solution-diff').isChecked(), true);
  await open(page, 'abstract Base\n  value -> int = 2\nItem : Base 2\nref -> Base\nA ?\nB ?\n', 'Views.cfr');
  await page.locator('#scope').fill('3'); await page.locator('#backend').selectOption('choco');
  await page.locator('#solution-diff').uncheck();
  let searches = 0, renderings = 0;
  page.on('request', request => { if (/\/api\/(?:session\/(?:start|action)|solve)$/.test(request.url())) searches++; if (request.url().endsWith('/api/solution-views')) renderings++; });
  const response = page.waitForResponse(r => r.url().endsWith('/api/solution-views'));
  await page.locator('#run').click(); await waitStatus(page, /Batch complete/); await solutionReady(page, 1);
  const events = (await (await response).text()).trim().split('\n').map(line => JSON.parse(line)), views = events.at(-1).value;
  assert.equal(await page.locator('.solution-text').textContent(), views.full.text);
  assert.match(views.full.text, /Item\$[0-9]/); assert.match(await page.locator('.output-log').innerText(), /"elements"/);
  assert.deepEqual(await solutionDownload(page, 'text'), { name: 'Views.instance.1.full.txt', text: views.full.text });
  const beforeSearches = searches, beforeRenderings = renderings;
  await page.locator('#solution-diff').check(); assert.equal(await page.locator('.solution-text').textContent(), views.diff.text);
  assert.deepEqual(await solutionDownload(page, 'dot'), { name: 'Views.instance.1.diff.dot', text: views.diff.dot });
  for (const size of [{ width: 1440, height: 900 }, { width: 1024, height: 720 }]) {
    await page.setViewportSize(size); const before = await boxes(page);
    await page.locator('[data-view="graph"]').click(); await page.locator('.solution-graph').waitFor();
    assert.equal(await page.locator('.solution-graph').getAttribute('sandbox'), '');
    assert.ok(await page.frameLocator('.solution-graph').locator('svg').count()); await anchors(page);
    assert.deepEqual((await boxes(page)).editor, before.editor); assert.deepEqual((await boxes(page)).output, before.output);
    if (process.env.WORKBENCH_SCREENSHOTS) { await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, `ide-graph-${size.width}.png`) }); }
    await page.locator('[data-view="text"]').click(); assert.equal(await page.locator('.solution-text').textContent(), views.diff.text);
  }
  assert.deepEqual(await solutionDownload(page, 'svg'), { name: 'Views.instance.1.diff.svg', text: views.diff.svg });
  assert.equal(searches, beforeSearches); assert.equal(renderings, beforeRenderings);
  await page.locator('#next').click(); await solutionReady(page, 2);
  await page.locator('.solution-previous').click(); await solutionReady(page, 1);
  assert.equal(await page.locator('.solution-follow').isChecked(), false);
  await page.locator('#next').click(); await page.waitForFunction(() => document.querySelector('.solution-total')?.textContent === '/ 3');
  assert.equal(await page.locator('.solution-index').inputValue(), '1'); assert.equal(await page.locator('.solution-text').textContent(), views.diff.text);
  await page.locator('.solution-follow').check(); await solutionReady(page, 3);
  await page.locator('.solution-index').fill('999'); await page.locator('.solution-index').press('Tab');
  assert.equal(await page.locator('.solution-index').inputValue(), '3'); assert.equal(await page.locator('.solution-next').isDisabled(), true);
  await page.locator('#quit').click(); await waitStatus(page, /closed/i); await solutionReady(page, 3);
  await page.locator('[data-view="solutions"]').click(); assert.equal(await page.locator('#results h3').count(), 3);
  assert.equal(await page.locator('.matrix-state').count(), 0);
});

// [utest->req~ide-views~1]
test('native temporal views and Draft/Reference preferences retain the captured source across edits and tools', async t => {
  const { page } = await pageFor(t, { width: 1440, height: 900 }, true);
  await open(page, '//# OPTIONS --tl=3\nMachine\n  xor mode\n    initial idle\n    active\n  [ mode.idle --> mode.active ]\n');
  await page.locator('#run').click(); await waitStatus(page, /Batch complete/); await solutionReady(page, 1);
  assert.match(await page.locator('.solution-text').innerText(), /State 1/);
  await page.locator('#solution-diff').uncheck(); const full = await page.locator('.solution-text').textContent();
  assert.match(full!, /Loop back to state/);
  const dot = await solutionDownload(page, 'dot'); assert.match(dot.text, /style=dashed, label="loop"/);
  await page.locator('[data-view="graph"]').click();
  await open(page, 'Reference\n', 'Reference.cfr', true);
  assert.equal(await page.locator('[data-view="text"]').getAttribute('aria-pressed'), 'true'); assert.equal(await page.locator('#solution-diff').isChecked(), true);
  await page.locator('#run').click(); await solutionReady(page, 1); assert.match(await page.locator('.solution-text').innerText(), /Reference/);
  await page.locator('[data-tool="configure"]').click();
  assert.equal(await page.locator('[data-view="text"]').isVisible(), false); assert.equal(await page.locator('#solution-diff').isVisible(), false);
  await page.locator('[data-tool="ide"]').click(); await page.locator('[data-slot="draft"]').click();
  assert.equal(await page.locator('[data-view="graph"]').getAttribute('aria-pressed'), 'true'); assert.equal(await page.locator('#solution-diff').isChecked(), false);
  await edit(page, 'Edited\n'); await page.waitForFunction(() => document.querySelector('#result-origin')?.textContent?.includes('newer edits'));
  await page.locator('[data-view="text"]').click(); assert.equal(await page.locator('.solution-text').textContent(), full);
  await anchors(page);
});

// [utest->req~ide-views~1]
test('cancelled or mismatched rendering cannot replace a captured solution and preview failure retains text/DOT', async t => {
  const { page } = await pageFor(t, { width: 1440, height: 900 }, true);
  await open(page, 'A ?\nB ?\n');
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let mode: 'hold' | 'mismatch' | 'preview-failure' | 'normal' = 'hold';
  await page.route('**/api/solution-views', async route => {
    const response = await route.fetch(), events = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
    if (events.at(-1).type !== 'result') { await route.fulfill({ response }); return; }
    const value = events.at(-1).value;
    if (mode === 'hold') await gate;
    else if (mode === 'mismatch') value.association.identity.revision++;
    else if (mode === 'preview-failure') { value.diff.svg = null; value.diff.previewError = 'Graph preview unavailable. DOT and text remain available.'; }
    await route.fulfill({ response, body: events.map(event => JSON.stringify(event)).join('\n') + '\n' });
  });
  await page.locator('#run').click(); await waitStatus(page, /Batch complete/);
  await page.locator('.solution-cancel').click(); release();
  assert.match(await page.locator('.solution-content').innerText(), /Rendering cancelled/);
  assert.equal(await page.locator('#next').isDisabled(), false);
  mode = 'mismatch'; await page.locator('.solution-retry').click();
  await page.waitForFunction(() => document.querySelector('.solution-content')?.textContent?.includes('does not match this captured solution'));
  assert.equal(await page.locator('.solution-text-download').isDisabled(), true);
  mode = 'preview-failure'; await page.locator('.solution-retry').click(); await solutionReady(page, 1);
  await page.locator('[data-view="graph"]').click();
  assert.match(await page.locator('.solution-content').innerText(), /Graph preview unavailable/);
  assert.match(await page.locator('.solution-text').innerText(), /digraph/);
  assert.equal(await page.locator('.solution-svg-download').isDisabled(), true);
  assert.match((await solutionDownload(page, 'dot')).text, /digraph/);
  await page.locator('[data-view="text"]').click(); assert.equal(await page.locator('.solution-text-download').isDisabled(), false);
  mode = 'normal'; await page.locator('#next').click(); await solutionReady(page, 2); await anchors(page);
});

// [utest->req~temporal-dock~1]
// [utest->req~temporal-controls~1]
test('temporal dock targets the active trace, preserves retained bounds and keeps source/output stationary', async t => {
  const { page } = await pageFor(t, { width: 1440, height: 900 }, true);
  const text = '//# OPTIONS --tl=3\nfinal Feature ?\nMachine\n  xor mode\n    initial idle\n    active\n  [ mode.idle --> mode.active ]\nFlag ?\n';
  await open(page, text); await page.locator('#backend').selectOption('alloy');
  const before = await boxes(page);
  await page.locator('#run').click(); await waitStatus(page, /Batch complete/); await solutionReady(page, 1);
  assert.equal(await page.locator('.trace-length').inputValue(), '3'); assert.match(await page.locator('.trace-status').innerText(), /Active trace 1 · states 0–/);
  assert.match(await page.locator('.solution-context').innerText(), /max trace length 3/); assert.deepEqual(await boxes(page), before);
  await page.locator('.trace-state').fill('1'); await page.locator('.trace-fork').click(); await solutionReady(page, 2);
  await page.locator('.solution-previous').click(); await solutionReady(page, 1);
  assert.equal(await page.locator('.trace-fork').isDisabled(), true); assert.equal(await page.locator('.trace-config').isDisabled(), true);
  assert.match(await page.locator('.trace-status').innerText(), /active trace 2/);
  await page.locator('.trace-active').click(); await solutionReady(page, 2);
  assert.equal(await page.locator('.solution-follow').isChecked(), false);
  await page.locator('.trace-config').click(); await solutionReady(page, 3);
  assert.equal(await page.locator('.solution-follow').isChecked(), true);
  const retained = await page.locator('.solution-text').textContent();
  await page.locator('.trace-length').fill('0'); assert.equal(await page.locator('.trace-set').isDisabled(), true);
  await page.locator('.trace-length').fill('2'); await page.locator('.trace-set').click();
  await page.waitForFunction(() => document.querySelector('.trace-status')?.textContent?.includes('current maximum 2'));
  assert.equal(await page.locator('.trace-fork').isDisabled(), true); assert.equal(await page.locator('.trace-config').isDisabled(), true);
  assert.match(await page.locator('.trace-status').innerText(), /Use Next/);
  assert.match(await page.locator('.solution-context').innerText(), /max trace length 3/); assert.equal(await page.locator('.solution-text').textContent(), retained);
  await page.locator('#next').click(); await solutionReady(page, 4);
  assert.match(await page.locator('.solution-context').innerText(), /bounds 1 · max trace length 2/);
  await page.locator('.solution-previous').click(); await solutionReady(page, 3);
  assert.equal(await page.locator('.trace-config').isDisabled(), true); assert.match(await page.locator('.solution-context').innerText(), /max trace length 3/);
  assert.deepEqual(await boxes(page), before); await anchors(page);
  await open(page, '//# OPTIONS --tl=1\nfinal Reference\n[ G some Reference ]\n', 'Reference.cfr', true); await page.locator('#run').click(); await solutionReady(page, 1);
  assert.equal(await page.locator('.solution-temporal').isVisible(), false);
  await page.locator('[data-slot="draft"]').click(); await solutionReady(page, 3);
  assert.equal(await page.locator('.trace-length').inputValue(), '2'); assert.equal(await page.locator('.trace-config').isDisabled(), true);
  await page.locator('.trace-active').click(); await solutionReady(page, 4);
  await edit(page, text + '// edited\n');
  const revision = /revision ([0-9]+)/.exec(await page.locator('#source-state').innerText())![1];
  await page.locator('#compile').click();
  await page.waitForFunction(revision => (document.querySelector('#session-state')?.textContent ?? '').includes(`Loaded revision ${revision}`) && /Batch complete/.test(document.querySelector('#session-state')?.textContent ?? ''), revision, { timeout: 30_000 });
  await solutionReady(page, 1); assert.equal(await page.locator('.trace-length').inputValue(), '2');
  assert.match(await page.locator('.solution-context').innerText(), /max trace length 2/); assert.deepEqual(await boxes(page), before);
  if (process.env.WORKBENCH_SCREENSHOTS) { await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, 'temporal-dock.png') }); }
});

// [utest->req~temporal-dock~1]
test('startup trace bounds can recover an empty temporal search and no-alternative messages keep their meaning', async t => {
  const { page } = await pageFor(t, { width: 1024, height: 720 }, true);
  await open(page, '//# OPTIONS --tl=3\nMachine\n  xor mode\n    initial idle\n    active\n  [ mode.idle --> mode.active ]\n');
  await page.locator('#backend').selectOption('z3'); const before = await boxes(page);
  await page.locator('#settings').click(); await page.locator('#startup-trace-length').fill('1'); await page.locator('#apply-settings').click();
  await page.locator('#run').click(); await waitStatus(page, /No feasible instance within these bounds/);
  assert.equal(await page.locator('.trace-length').inputValue(), '1'); assert.equal(await page.locator('.trace-fork').isVisible(), false);
  await page.locator('.trace-length').fill('2'); await page.locator('.trace-set').click();
  await page.waitForFunction(() => document.querySelector('.trace-status')?.textContent?.includes('current maximum 2'));
  await page.locator('#next').click(); await solutionReady(page, 1); assert.match(await page.locator('.trace-status').innerText(), /states 0–1/);
  assert.deepEqual(await boxes(page), before); await anchors(page);
  await page.locator('#quit').click(); await waitStatus(page, /closed/i);
  await open(page, '//# OPTIONS --tl=1\nA\n[ G some A ]\n'); await page.locator('#backend').selectOption('z3');
  await page.locator('#settings').click(); await page.locator('#startup-trace-length').fill(''); await page.locator('#apply-settings').click();
  await page.locator('#run').click(); await solutionReady(page, 1); await page.locator('.trace-fork').click();
  await waitStatus(page, /No alternative trace for this fork/);
  await page.locator('.trace-config').click(); await waitStatus(page, /No other configuration within these bounds/);
  await page.locator('#next').click(); await waitStatus(page, /Search exhausted within these bounds/);
  assert.equal(await page.locator('.solution-total').innerText(), '/ 1'); await anchors(page);
});
