import { startService } from "../server/http.ts";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import { readFile, mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { unzipSync, strFromU8 } from "fflate";
import { pageFor, source, edit, open, waitStatus, boxes, anchors, browser, service } from "./browser-support.ts";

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
