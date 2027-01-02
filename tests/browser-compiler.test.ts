import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import { readFile, mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { unzipSync, strFromU8 } from "fflate";
import { pageFor, source, edit, open, waitStatus, boxes, anchors, browser, service } from "./browser-support.ts";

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
  assert.equal(await page.locator("#format").inputValue(), "html");
  await page.frameLocator(".artifact-preview").locator("body").waitFor();
  await page.locator("#format").selectOption("json");
  const good = await page.locator(".artifact-content pre").innerText();
  await page.locator("#format").selectOption("html");
  await edit(page, "Device\n  [ missing ]\n");
  await page.locator("#compile").click(); await waitStatus(page, /Compilation failed/);
  await page.frameLocator(".artifact-preview").locator("body").waitFor();
  assert.match(await page.frameLocator(".artifact-preview").locator("body").innerText(), /missing/);
  assert.match(await page.locator(".artifact-toolbar").innerText(), /diagnostic/i);
  await page.locator("#format").selectOption("json");
  assert.equal(await page.locator(".artifact-content pre").innerText(), good);
  assert.match(await page.locator("#result-origin").innerText(), /Previous successful/);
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
  const before = await boxes(page); await page.locator("#source-files").click(); assert.deepEqual(await boxes(page), before);
  const chooser = page.waitForEvent("filechooser"); await page.locator("#open-folder").click(); await (await chooser).setFiles(directory);
  await page.locator("#bundle-entry").selectOption("nested/root.cfr"); await page.locator("#accept-bundle").click();
  await page.locator("#confirm").waitFor({ state: "visible" }); await page.locator("#confirm-alternate").click();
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
  await edit(page, "Draft\n"); await open(page, "InitialRef\n", "InitialRef.cfr", true);
  await page.locator("#source-files").click();
  await page.locator("#source-url").fill("https://example.org/Remote.cfr"); await page.locator("#load-url").click(); await waiting;
  await page.keyboard.press("Escape"); await page.locator('[data-slot="draft"]').click(); await edit(page, "Draft with later changes\n"); release();
  await page.locator("#confirm").waitFor({ state: "visible" }); await page.locator("#confirm-accept").click();
  await page.waitForURL(/ide\/reference/); assert.equal(await source(page), "Remote\n");
  await page.locator("#source-files").click(); assert.equal(await page.locator("#import-base").inputValue(), "https://example.org/Remote.cfr");
  await page.keyboard.press("Escape"); await page.locator('[data-slot="draft"]').click(); assert.equal(await source(page), "Draft with later changes\n");
  waiting = new Promise<void>(resolve => { arrived = resolve; });
  await page.locator("#source-files").click();
  await page.locator("#source-url").fill("https://example.org/Another.cfr"); await page.locator("#load-url").click(); await waiting;
  await page.keyboard.press("Escape"); await edit(page, "Keep this edit\n"); release();
  await page.waitForFunction(() => document.querySelector("#notice")?.textContent?.includes("destination changed"));
  assert.equal(await source(page), "Keep this edit\n"); assert.equal(await page.locator("#confirm").isVisible(), false); await anchors(page);
});
