import { test } from "node:test";
import assert from "node:assert/strict";
import { pageFor, open, boxes, anchors, waitStatus } from "./browser-support.ts";

// [utest->req~objective-values~1]
// [utest->req~objective-ranges~1]
// [utest->req~bubble-chart~1]
// [utest->req~parallel-chart~1]
// [utest->req~parallel-brushing~1]
// [utest->req~spider-chart~1]
// [utest->req~analysis-selection~1]
test("coordinated Optimize analysis keeps expanded objectives, filters, selection, removals and exports synchronized across every chart view", async t => {
  const { page } = await pageFor(t, { width: 1280, height: 800 });
  await page.locator('[data-tool="optimize"]').click();
  await open(
    page,
    [
      "cost -> int",
      "[ cost >= 1 && cost <= 4 ]",
      "gain -> int = cost * 3",
      "bonus ?",
      "<< min cost >>",
      "<< max (gain - cost) >>",
      "<< max (if bonus then cost * 2 else cost) >>",
      "<< min (if bonus then 1 else 0) >>",
    ].join("\n") + "\n",
  );
  await page.locator("#backend").selectOption("z3");
  await page.locator("#scope").fill("1");
  await page.locator("#run").click();
  await waitStatus(page, /Complete Pareto front.*8 retained/);

  const before = await boxes(page);

  // 1. Objectives view evaluates expanded subtraction, multiplication and conditional expressions cleanly.
  await page.locator('[data-view="objectives"]').click();
  const objText = await page.locator(".objective-values tbody").innerText();
  assert.doesNotMatch(objText, /Unavailable/);

  // 2. Select 4 variants across Bubble and Parallel (beyond legacy 3-variant cap).
  await page.locator('[data-view="bubble"]').click();
  await page.locator(".bubble-point").nth(7).waitFor();
  assert.equal(await page.locator(".bubble-point").count(), 8);
  const bubbleIds = await page.locator(".bubble-point").evaluateAll(nodes => nodes.map(n => (n as HTMLElement).dataset.variant!));
  for (const id of bubbleIds.slice(0, 2)) {
    await page.locator(".bubble-variant").selectOption(id);
    await page.locator(".bubble-toggle").click();
  }
  await page.locator('[data-view="parallel"]').click();
  await page.locator(".parallel-line").nth(7).waitFor();
  for (const id of bubbleIds.slice(2, 4)) {
    await page.locator(".parallel-variant").selectOption(id);
    await page.locator(".parallel-toggle").click();
  }
  assert.match(await page.locator(".parallel-counts").innerText(), /4 selected/);

  // 3. Apply a parallel exact range filter via Range... + a matrix feature filter, and remove one selected variant from working.
  await page.locator(".parallel-axis-choice").selectOption("1");
  await page.locator(".parallel-range").click();
  await page.getByRole("textbox", { name: "Objective 2 minimum", exact: true }).fill("6");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".parallel-line").count(), 4);

  await page.locator('[data-view="matrix"]').click();
  await page.getByRole("combobox", { name: "Choice for bonus", exact: true }).selectOption("require");
  assert.match(await page.locator(".matrix-counts").innerText(), /2 matching \/ 8 working · 8 retained/);

  // Remove one matching variant from working set via Matrix, verify Undo restores working count.
  await page.locator(".matrix-remove").first().click();
  assert.match(await page.locator(".matrix-counts").innerText(), /1 matching \/ 7 working · 8 retained/);

  // 4. Bubble, Parallel, Spider and Compare all reflect the exact same synchronized state.
  await page.locator('[data-view="bubble"]').click();
  assert.equal(await page.locator(".bubble-point").count(), 1);
  assert.match(await page.locator(".bubble-counts").innerText(), /4 selected/);

  await page.locator('[data-view="spider"]').click();
  assert.equal(await page.locator(".spider-series").count(), 4);
  assert.equal(await page.locator("[data-spider-axis]").count(), 4);

  await page.locator('[data-view="compare"]').click();
  assert.match(await page.locator(".comparison-counts").innerText(), /4 selected/);

  // 5. Save selected exports exactly the 4 selected original records; Save working exports the 7 working records.
  const selDownload = page.waitForEvent("download");
  await page.locator(".compare-save").click();
  const selStream = await (await selDownload).createReadStream();
  const selChunks: Buffer[] = [];
  for await (const c of selStream!) selChunks.push(c);
  const selLines = Buffer.concat(selChunks).toString("utf8").trim().split("\n");
  assert.equal(selLines.length, 4);

  await page.locator('[data-view="matrix"]').click();
  const workDownload = page.waitForEvent("download");
  await page.locator(".matrix-save").click();
  const workStream = await (await workDownload).createReadStream();
  const workChunks: Buffer[] = [];
  for await (const c of workStream!) workChunks.push(c);
  const workLines = Buffer.concat(workChunks).toString("utf8").trim().split("\n");
  assert.equal(workLines.length, 7);

  // 6. Undo removal and Matrix Reset filters restores all 8 matching variants without losing selection.
  await page.locator(".matrix-undo").click();
  await page.locator(".matrix-reset").click();
  assert.match(await page.locator(".matrix-counts").innerText(), /8 matching \/ 8 working · 8 retained/);
  await page.locator('[data-view="spider"]').click();
  assert.equal(await page.locator(".spider-series").count(), 4);

  // 7. Optimize Split View mounts two coordinated views side by side with live cross-view hover and brushing.
  await page.locator('[data-view="bubble"]').click();
  await page.locator("#split-view").click();
  assert.equal(await page.locator("#split-view").getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#split-second-view").isVisible(), true);
  assert.equal(await page.locator(".split-primary .bubble-panel").count(), 1);
  assert.equal(await page.locator(".split-secondary .matrix-panel").count(), 1);
  // Live hover on a Bubble point highlights its column in the adjacent Matrix simultaneously.
  const firstPoint = page.locator(".split-primary .bubble-point").first();
  const hoveredId = (await firstPoint.getAttribute("data-variant"))!;
  await firstPoint.focus();
  assert.equal(await page.locator(".split-secondary .matrix-table .analysis-hovered").evaluateAll((els, id) => els.some(e => (e as HTMLElement).dataset.variant === id), hoveredId), true, "hovering a Bubble point highlights the matching column in Split Matrix live");
  // Switch secondary pane to Parallel and verify live hover dimming + live range brushing -> Bubble ghost points.
  await page.locator("#split-second-view").selectOption("parallel");
  await page.locator(".split-secondary .parallel-line").last().waitFor();
  await page.locator(".split-primary .bubble-point").first().focus();
  assert.equal(await page.locator(".split-secondary .parallel-foreground").evaluate(el => el.classList.contains("parallel-has-hover")), true);
  await page.locator(".split-secondary .parallel-axis-choice").selectOption("1");
  await page.locator(".split-secondary .parallel-range").click();
  await page.getByRole("textbox", { name: "Objective 2 minimum", exact: true }).fill("6");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".split-primary .bubble-point").count(), 4, "brushing Parallel updates Bubble matching points live");
  assert.equal(await page.locator(".split-primary .bubble-ghost").count(), 4, "filtered-out points become Bubble ghost circles live");
  await page.locator(".split-secondary .parallel-clear-ranges").click();
  assert.equal(await page.locator(".split-primary .bubble-point").count(), 8);
  assert.deepEqual(await boxes(page), before);
  await anchors(page);

  // 8. Capability tooltips on #backend/#format options and complete contextual Help coverage.
  await page.locator("#split-view").click();
  assert.equal(await page.locator(".split-container").count(), 0);
  assert.ok(await page.locator("#backend option[title]").count() === 4);
  assert.ok(await page.locator("#format option[title]").count() === 7);
  await page.locator("#help").click();
  const helpText = await page.locator("#overlay-body").innerText();
  for (const expected of [/Backends, formats and settings/, /Scopes…/, /Max integer/, /Reset filters/, /Undo removal/, /Matrix Find/, /Split/, /Clear…/]) {
    assert.match(helpText, expected);
  }
  await page.keyboard.press("Escape");
  assert.deepEqual(await boxes(page), before);
  await anchors(page);

  // Narrow viewport hides Split View cleanly with zero horizontal overflow.
  await page.locator("#split-view").click();
  await page.setViewportSize({ width: 640, height: 800 });
  assert.equal(await page.locator("#split-view").isVisible(), false);
  assert.equal(await page.locator(".split-secondary").isVisible(), false);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Split View collapses cleanly at narrow widths");
});
