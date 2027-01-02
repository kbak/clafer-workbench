import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import { pageFor, open, edit, source, waitStatus, boxes, anchors } from "./browser-support.ts";

const tradeoffModel = [
  "Option",
  "  cost -> int",
  "  perf -> int",
  "  [ (cost = 1 && perf = 2) || (cost = 2 && perf = 5) ]",
  "  extra ?",
  "<< min Option.cost >>",
  "<< max Option.perf >>",
  "",
].join("\n");

const ptModel = `//# OPTIONS --minint=-100 --maxint=100
abstract Feature
    cost -> integer
        [ this >= 0 ]

abstract Entity
    f1 : Feature ?
        [cost = 1]
    f2 : Feature ?
        [cost = 2]
    totalCost : integer = sum Feature.cost

myEntity : Entity

<<min myEntity.totalCost >>
`;

const ptLegacyData = `=== Instance 1 Begin ===

c0_myEntity$0 : c0_Entity 
\tc0_f1$0 : c0_Feature 
\t\tc0_cost$0 : clafer  =  1 
\tc0_totalCost$0 : clafer  =  1 
--- Instance 1 End ---

=== Instance 2 Begin ===

c0_myEntity$0 : c0_Entity 
\tc0_f1$0 : c0_Feature 
\t\tc0_cost$0 : clafer  =  1 
\tc0_f2$0 : c0_Feature 
\t\tc0_cost$1 : clafer  =  2 
\tc0_totalCost$0 : clafer  =  3 
--- Instance 2 End ---
`;

async function readDownload(page: Page, trigger: () => Promise<void>): Promise<{ filename: string; text: string }> {
  const pending = page.waitForEvent("download");
  await trigger();
  const dl = await pending;
  const stream = await dl.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(chunk);
  return { filename: dl.suggestedFilename(), text: Buffer.concat(chunks).toString("utf8") };
}

async function openSavedRunFile(page: Page, name: string, text: string): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#open-saved-run").click();
  await (await chooser).setFiles({ name, mimeType: "application/json", buffer: Buffer.from(text, "utf8") });
}

async function appendFile(page: Page, name: string, text: string): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#add-instances").click();
  await (await chooser).setFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text, "utf8") });
}

// [utest->req~saved-results~1]
test("browser exports explicit all, working, matching and selected sets and reopens paired .clafer-run.json into Reference without losing Draft", async t => {
  const { page } = await pageFor(t, { width: 1280, height: 780 });
  const apiPaths: string[] = [];
  page.on("request", req => { if (req.url().includes("/api/")) apiPaths.push(new URL(req.url()).pathname); });

  await page.locator('[data-tool="optimize"]').click();
  await open(page, tradeoffModel, "Tradeoff.cfr");
  await page.locator("#run").click();
  await waitStatus(page, /Complete Pareto front.*4 retained/);
  const before = await boxes(page);

  // Select variants 1, 2, 4, then remove variant 1 and filter extra=require (keeping 2 of 3 working variants).
  const checkboxes = page.locator(".matrix-table thead .variant-selection");
  assert.equal(await checkboxes.count(), 4);
  await checkboxes.nth(0).check();
  await checkboxes.nth(1).check();
  await checkboxes.nth(3).check();
  await page.locator(".matrix-table thead .matrix-remove").first().click();
  await page.getByRole("combobox", { name: "Choice for Option/extra", exact: true }).selectOption("require");
  await page.waitForFunction(() => document.querySelector(".matrix-counts")?.textContent?.includes("3 working · 4 retained"));

  const matchingCountText = await page.locator(".matrix-counts").innerText();
  const matchingCount = Number(/^(\d+) matching/.exec(matchingCountText)![1]);
  assert.ok(matchingCount === 1 || matchingCount === 2, matchingCountText);

  // Open Export overlay and verify all 4 explicit memberships and definitions.
  await page.locator(".matrix-export").click();
  const overlayText = await page.locator("#overlay-body").innerText();
  assert.match(overlayText, /All retained \(4\)/);
  assert.match(overlayText, /Working \(3\)/);
  assert.match(overlayText, new RegExp(`Matching \\(${matchingCount}\\)`));
  assert.match(overlayText, /Selected \(3\)/);

  const exportCounts: Record<string, number> = {};
  for (const membership of ["all", "working", "matching", "selected"] as const) {
    await page.locator(`input[name="export-membership"][value="${membership}"]`).check();
    const dl = await readDownload(page, () => page.locator(".export-download-data").click());
    assert.equal(dl.filename, `Tradeoff.${membership}.data`);
    exportCounts[membership] = dl.text.trim().split("\n").filter(Boolean).length;
  }
  assert.deepEqual(exportCounts, { all: 4, working: 3, matching: matchingCount, selected: 3 });

  // Download paired saved run for the selected set (3 variants including removed & filtered-out ones).
  await page.locator('input[name="export-membership"][value="selected"]').check();
  const savedRunDl = await readDownload(page, () => page.locator(".export-download-run").click());
  assert.equal(savedRunDl.filename, "Tradeoff.selected.clafer-run.json");
  await page.keyboard.press("Escape");

  // Mutate Draft unsaved and reject corrupt saved run atomically without changing Draft.
  await edit(page, tradeoffModel + "// unsaved draft edit\n");
  const requestsBeforeReopen = apiPaths.length;
  await openSavedRunFile(page, "corrupt.clafer-run.json", savedRunDl.text.slice(0, -15));
  await page.waitForFunction(() => document.querySelector("#notice")?.textContent?.includes("Invalid result JSON"));
  assert.equal(await source(page), tradeoffModel + "// unsaved draft edit\n");
  assert.equal(await page.locator('[data-slot="draft"]').getAttribute("aria-pressed"), "true");

  // Open valid paired saved run into Reference via confirmation dialog: restores 3 selected variants without invoking any solver API.
  await openSavedRunFile(page, savedRunDl.filename, savedRunDl.text);
  await page.locator("#confirm").waitFor({ state: "visible" });
  await page.locator("#confirm-alternate").click();
  await page.waitForFunction(() => document.querySelector('[data-slot="reference"]')?.getAttribute("aria-pressed") === "true");
  await page.waitForFunction(() => document.querySelector(".matrix-counts")?.textContent?.includes("3 matching / 3 working · 3 retained"));
  assert.equal(apiPaths.length, requestsBeforeReopen, "Reopening a paired saved run must not call the server or start a solver");
  assert.match(await page.locator("#session-state").innerText(), /Saved run \(selected .* 3 restored · not re-verified by a solver/);

  // A schema mismatch hidden by absent optional nodes must not append any records.
  const incompatible = JSON.parse(savedRunDl.text);
  incompatible.declarations.declarations.push({ uid: "foreignOptional", path: ["foreignOptional"], abstract: false,
    shape: { parent: null, super: null, cardinality: { min: 0, max: 1 },
      groupCardinality: { min: 0, max: -1, keyword: false }, reference: null, wireReference: null } });
  await appendFile(page, "foreign.clafer-run.json", JSON.stringify(incompatible));
  await page.waitForFunction(() => document.querySelector("#notice")?.textContent?.includes("different captured declaration schema"));
  assert.match(await page.locator(".matrix-counts").innerText(), /3 matching \/ 3 working · 3 retained/);
  assert.deepEqual(await boxes(page), before);

  // Verify Objectives, Spider and Run details all work on the reopened saved run.
  await page.locator('[data-view="objectives"]').click();
  assert.match(await page.locator("#results").innerText(), /Minimize/);
  assert.match(await page.locator("#results").innerText(), /Maximize/);
  await page.locator('[data-view="matrix"]').click();
  await page.locator(".matrix-select-matching").click();
  await page.locator('[data-view="spider"]').click();
  await page.waitForFunction(() => document.querySelectorAll(".spider-legend-item").length === 3);

  await page.locator("#run-details").click();
  const detailsText = await page.locator("#overlay-body").innerText();
  assert.match(detailsText, /Saved run · reference/);
  assert.match(detailsText, /Restored from saved run \(no solver started\)/);
  assert.match(detailsText, /Membership: selected/);
  await page.keyboard.press("Escape");

  // Draft remains untouched with its unsaved edit.
  await page.locator('[data-slot="draft"]').click();
  assert.equal(await source(page), tradeoffModel + "// unsaved draft edit\n");
  assert.deepEqual(await boxes(page), before);
  await anchors(page);
});

// [utest->req~saved-results~1]
test("browser imports legacy c0_ text .data against a loaded model and atomically rejects truncated legacy data", async t => {
  const { page } = await pageFor(t, { width: 1280, height: 780 });
  await page.locator('[data-tool="optimize"]').click();
  await open(page, ptModel, "pt.cfr");
  await page.locator("#run-optimization").uncheck();
  await page.locator("#run").click();
  await waitStatus(page, /Model loaded · no solver run/);

  await appendFile(page, "pt-legacy.data", ptLegacyData);
  await page.waitForFunction(() => document.querySelector(".matrix-counts")?.textContent?.includes("2 matching / 2 working · 2 retained"));
  await page.locator('[data-view="objectives"]').click();
  assert.match(await page.locator("#results").innerText(), /myEntity\.totalCost/);

  // Truncated legacy text .data rejects atomically while retaining the 2 valid instances.
  await appendFile(page, "pt-truncated.data", ptLegacyData + "\n=== Instance 3 Begin ===\nc0_myEntity$0 : c0_Entity\n");
  await page.waitForFunction(() => document.querySelector("#notice")?.textContent?.includes("Truncated legacy instance 3"));
  await page.locator('[data-view="matrix"]').click();
  assert.match(await page.locator(".matrix-counts").innerText(), /2 matching \/ 2 working · 2 retained/);
  await anchors(page);
});

// [utest->req~saved-results~1]
test("unsafe legacy data rejects promptly without changing source, retained results or dock geometry", async t => {
  const { page } = await pageFor(t, { width: 1280, height: 780 });
  await page.locator('[data-tool="optimize"]').click();
  const model = 'r -> real = 1\ns -> string = "first\\nt$0 -> invented"\nt -> string 0\n';
  await open(page, model, "Strings.cfr");
  await page.locator("#run-optimization").uncheck();
  await page.locator("#run").click();
  await waitStatus(page, /Model loaded · no solver run/);
  const valid = '=== Instance 1 Begin ===\nr$0 -> 1\ns$0 = "first\\nt$0 -> invented"\n--- Instance 1 End ---\n';
  await appendFile(page, "valid.data", valid);
  await page.waitForFunction(() => document.querySelector(".matrix-counts")?.textContent?.includes("1 matching / 1 working · 1 retained"));
  const before = await boxes(page);
  for (const [bad, message] of [
    ['=== Instance 2 Begin ===\nr$1 -> 1e100000000\n--- Instance 2 End ---\n', 'supported decimal expansion'],
    ['=== Instance 2 Begin ===\ns$1 -> first\nt$0 -> invented\n--- Instance 2 End ---\n', 'Ambiguous string'],
  ] as const) {
    await appendFile(page, "bad.data", valid + bad);
    await page.waitForFunction(text => document.querySelector("#notice")?.textContent?.includes(text), message);
    assert.match(await page.locator(".matrix-counts").innerText(), /1 matching \/ 1 working · 1 retained/);
    assert.equal(await source(page), model);
    assert.deepEqual(await boxes(page), before);
  }
  await page.locator(".matrix-export").click();
  const exported = await readDownload(page, () => page.locator(".export-download-data").click());
  const record = JSON.parse(exported.text);
  assert.equal(record.elements.length, 2);
  assert.equal(record.elements.find((n: { ident: string }) => n.ident === "s").value, "first\nt$0 -> invented");
  await page.keyboard.press("Escape");
  await anchors(page);
});
