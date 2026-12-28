import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import type { SavedRunBundle } from "../src/results/saved-run.ts";
import { pageFor, open, edit, source, boxes, anchors, waitStatus } from "./browser-support.ts";

async function exportRun(page: Page): Promise<SavedRunBundle> {
  await page.locator(".matrix-export").click();
  const downloading = page.waitForEvent("download");
  await page.locator(".export-download-run").click();
  const stream = await (await downloading).createReadStream(), chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(chunk);
  await page.keyboard.press("Escape");
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as SavedRunBundle;
}

// [utest->req~saved-results~1]
test("saved exports use acknowledged run changes and retain original identity through repeated offline round trips", async t => {
  const { page } = await pageFor(t, { width: 1024, height: 720 });
  await page.locator('[data-tool="configure"]').click();
  await open(page, "A ?\n", "Provenance.cfr");
  const model = "A ?\n// captured revision\n";
  await edit(page, model);
  await page.locator("#backend").selectOption("choco");
  await page.locator("#scope").fill("1");
  await page.locator("#limit").fill("1");
  await page.locator("#run").click();
  await page.waitForFunction(() => !(document.querySelector("#next") as HTMLButtonElement).disabled);
  const before = await boxes(page), first = await exportRun(page);
  assert.equal(first.provenance.effectiveBounds?.defaultScope, 1);
  assert.equal(first.provenance.outcome, "instances");
  assert.ok(first.provenance.originalRevision > 0);

  await page.locator("#scope").fill("3");
  await page.locator("#set-scope").click();
  await page.waitForFunction(() => document.querySelector("#effective-bounds")?.textContent?.includes("scope 3") &&
    !(document.querySelector("#next") as HTMLButtonElement).disabled);
  await page.locator("#limit").fill("10");
  await page.locator("#next").click();
  await waitStatus(page, /Search exhausted/);
  const completed = await exportRun(page);
  assert.equal(completed.provenance.effectiveBounds?.defaultScope, 3, "export current acknowledged bounds, not panel creation bounds");
  assert.equal(completed.provenance.outcome, "exhausted");
  assert.equal(completed.provenance.originalRunId, first.provenance.originalRunId);
  assert.equal(completed.provenance.originalRevision, first.provenance.originalRevision);
  assert.ok(completed.records.length > first.records.length);
  assert.deepEqual(completed.records.slice(0, first.records.length), first.records);

  const draft = model + "// keep unsaved draft\n";
  await edit(page, draft);
  await page.locator("#replace-draft").uncheck();
  const requests: string[] = [];
  page.on("request", request => { if (request.method() === "POST" && request.url().includes("/api/")) requests.push(request.url()); });
  let bundle = completed;
  for (let cycle = 0; cycle < 2; cycle++) {
    const chooser = page.waitForEvent("filechooser");
    await page.locator("#open-saved-run").click();
    await (await chooser).setFiles({ name: "Provenance.clafer-run.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(bundle)) });
    if (cycle) { await page.locator("#confirm").waitFor({ state: "visible" }); await page.locator("#confirm-accept").click(); }
    await page.waitForURL(/configure\/reference/);
    await page.waitForFunction(() => document.querySelector("#run-state")?.textContent?.includes("Saved run"));
    bundle = await exportRun(page);
    const { exportedAt: _newTime, ...actual } = bundle.provenance;
    const { exportedAt: _oldTime, ...expected } = completed.provenance;
    assert.deepEqual(actual, expected, "restoration identity must never replace the original solver provenance");
    assert.deepEqual(bundle.records, completed.records);
    assert.deepEqual(bundle.source, completed.source);
    assert.deepEqual(bundle.closure, completed.closure);
    assert.deepEqual(await boxes(page), before);
  }
  assert.deepEqual(requests, [], "reopening and re-exporting retained data starts no native work");
  await page.locator('[data-slot="draft"]').click();
  assert.equal(await source(page), draft);
  await anchors(page);
});
