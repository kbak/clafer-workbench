import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pageFor, source, edit, open, waitStatus, boxes, anchors } from "./browser-support.ts";

// [utest->req~scale-accessibility~1]
test("500-declaration 12-level deep inheritance and nesting model stays navigable without clipping or layout shift", async t => {
  const { page } = await pageFor(t, { width: 1024, height: 720 });
  await page.locator('[data-tool="configure"]').click();

  // Construct a real native 500+ declaration model with 12-level inheritance, 12-level nesting,
  // repeated leaf names ("item", "value"), and a long reference declaration.
  const lines: string[] = [];
  lines.push("abstract Level0");
  lines.push("  item ?");
  for (let i = 1; i < 12; i++) {
    lines.push(`abstract Level${i} : Level${i - 1}`);
    lines.push(`  tier${i}`);
  }
  lines.push("DeepInherited : Level11");
  lines.push("  value -> int = 7");
  lines.push("veryLongReferencedTargetDeclarationLink -> DeepInherited");
  lines.push("DeepNest");
  for (let i = 0; i < 12; i++) {
    const pad = "  ".repeat(i + 1);
    lines.push(`${pad}depth${i}`);
    if (i === 5 || i === 11) lines.push(`${pad}  item ?`);
  }
  lines.push("Catalog");
  for (let i = 0; i < 470; i++) lines.push(`  entry${i} ?`);
  const model = lines.join("\n") + "\n";

  await open(page, model, "Deep500.cfr");
  await page.locator("#fold-source").click();
  assert.ok(await page.evaluate(() => (window as any).ace.edit("editor").session.getAllFolds().length) >= 2);
  await page.locator("#unfold-source").click();
  assert.equal(await page.evaluate(() => (window as any).ace.edit("editor").session.getAllFolds().length), 0);
  assert.equal(await source(page), model);

  await page.locator("#limit").fill("1");
  await page.locator("#run").click();
  await page.waitForFunction(() => document.querySelector(".matrix-counts")?.textContent?.includes("1 matching / 1 working"), undefined, { timeout: 60_000 });
  const initial = await boxes(page);
  await anchors(page);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "no horizontal page overflow at 1024px");

  // Scopes overlay: ARIA dialog, pagination across 500+ declarations, repeated-name search, wrapped long paths, live scope update
  await page.locator("#bounds").click();
  assert.equal(await page.locator("#overlay").getAttribute("role"), "dialog");
  assert.equal(await page.locator("#overlay").getAttribute("aria-modal"), "true");
  assert.equal(await page.locator("#overlay").getAttribute("aria-labelledby"), "overlay-title");
  assert.match(await page.locator("#scope-page").innerText(), /1–50 of 5\d\d/);
  await page.locator("#scope-next").click();
  assert.match(await page.locator("#scope-page").innerText(), /51–100 of 5\d\d/);
  await page.locator("#scope-search").fill("depth11");
  await page.waitForFunction(() => document.querySelectorAll("#scope-rows tr").length >= 1);
  assert.match(await page.locator("#scope-rows").innerText(), /DeepNest :: depth0 :: .*depth11/);
  const scopeOverflow = await page.locator("#overlay-body").evaluate(el => el.scrollWidth - el.clientWidth);
  assert.ok(scopeOverflow <= 2, `long nested scope path wraps cleanly without overflow (diff=${scopeOverflow})`);
  await page.locator("#scope-rows input").first().fill("2");
  await page.locator("#scope-rows button", { hasText: "Set" }).first().click();
  await page.waitForFunction(() => document.querySelector("#scope-rows td")?.textContent?.trim() === "2", undefined, { timeout: 30_000 });
  assert.deepEqual(await boxes(page), initial);
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "bounds");

  // Matrix: row pagination across 500+ rows, bounded indentation on depth 12, repeated-name search with full paths, reference inspection
  assert.match(await page.locator(".matrix-row-page").innerText(), /^1–80 \/ 5\d\d$/);
  while (!(await page.locator(".matrix-row-next").isDisabled())) await page.locator(".matrix-row-next").click();
  assert.match(await page.locator(".matrix-row-page").innerText(), /\/ 5\d\d$/);

  await page.locator(".matrix-search").fill("depth11/item, DeepInherited/item");
  await page.waitForFunction(() => document.querySelectorAll(".matrix-table tbody tr").length === 2);
  const fullDeepPath = "DeepNest/" + Array.from({ length: 12 }, (_, i) => `depth${i}`).join("/") + "/item";
  const rowsText = await page.locator(".matrix-table tbody").innerText();
  assert.ok(rowsText.includes(fullDeepPath), "repeated deep leaf displays its full projected path");
  assert.ok(rowsText.includes("DeepInherited/item"), "inherited repeated leaf displays its full projected path");
  const deepIndent = await page.locator(".matrix-row-label").first().evaluate(el => parseFloat(getComputedStyle(el).paddingInlineStart));
  assert.ok(deepIndent <= 50, `indentation stays bounded at depth 13 (got ${deepIndent}px)`);

  // Inspect long reference and jump to resolved target without moving workspace anchors
  await page.locator(".matrix-search").fill("veryLongReferencedTargetDeclarationLink");
  await page.getByRole("button", { name: /^Inspect veryLongReferencedTargetDeclarationLink, variant 1/ }).click();
  await page.getByRole("button", { name: /^Inspect target DeepInherited/ }).click();
  assert.match(await page.locator("#overlay-title").innerText(), /Reference target · DeepInherited/);
  assert.deepEqual(await boxes(page), initial);
  await page.keyboard.press("Escape");
  await anchors(page);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
});

// [utest->req~scale-accessibility~1]
test("10,000-variant PT1 dataset remains responsive across Matrix, Objectives, Bubble, Parallel, Compare, Spider and Export without silent caps", async t => {
  const { page } = await pageFor(t, { width: 1024, height: 720 });
  await page.locator('[data-tool="optimize"]').click();
  await page.locator("#example-select").selectOption("pt10000.data");
  await page.locator("#load-example").click();

  await page.waitForFunction(
    () => document.querySelector(".matrix-counts")?.textContent?.includes("10000 matching / 10000 working · 10000 retained · 100 on this page"),
    undefined,
    { timeout: 60_000 },
  );
  const before = await boxes(page);
  await anchors(page);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));

  // Page beyond legacy 100-column cap to page 100 (variants 9901..10000) and select variants across pages
  await page.locator(".matrix-page").fill("100");
  await page.locator(".matrix-page").press("Enter");
  await page.getByRole("button", { name: "Inspect variant 10000", exact: true }).waitFor();
  await page.getByRole("checkbox", { name: "Select variant 10000", exact: true }).check();
  await page.getByRole("checkbox", { name: "Select variant 9999", exact: true }).check();
  await page.locator(".matrix-page").fill("1");
  await page.locator(".matrix-page").press("Enter");
  await page.getByRole("checkbox", { name: "Select variant 1", exact: true }).check();
  await page.getByRole("checkbox", { name: "Select variant 2", exact: true }).check();
  assert.match(await page.locator(".matrix-selected-count").innerText(), /4 selected for Compare/);

  // Filter across all 10,000 records, then reset
  await page.getByRole("combobox", { name: "Choice for myEntity/f1", exact: true }).selectOption("require");
  const filteredText = await page.locator(".matrix-counts").innerText();
  const matchCount = Number(filteredText.match(/^(\d+) matching/)![1]);
  assert.ok(matchCount > 0 && matchCount < 10_000, `feature filter narrows 10,000 records (matched ${matchCount})`);
  await page.locator(".matrix-reset").click();
  assert.match(await page.locator(".matrix-counts").innerText(), /10000 matching \/ 10000 working/);

  // Objectives view: navigate to page 200 (variant 10000)
  await page.locator('[data-view="objectives"]').click();
  assert.match(await page.locator(".objective-filter-counts").innerText(), /10000 matching \/ 10000 working · table includes all 10000 retained/);
  await page.locator(".objective-page").fill("200");
  await page.locator(".objective-page").press("Enter");
  assert.equal(await page.getByRole("button", { name: "Inspect objective 1, variant 10000", exact: true }).count(), 1);

  // Bubble view: all 10,000 points rendered without silent cap, fast O(1) picker hover, zoom/reset, stationary dock
  await page.locator('[data-view="bubble"]').click();
  await page.waitForFunction(() => document.querySelector(".bubble-counts")?.textContent?.includes("10000 plotted"), undefined, { timeout: 30_000 });
  assert.equal(await page.locator(".bubble-point").count(), 10_000);
  const lastBubbleId = await page.locator(".bubble-variant option").last().getAttribute("value");
  const hoverStart = Date.now();
  await page.locator(".bubble-variant").selectOption(lastBubbleId!);
  await page.locator(".bubble-highlight").waitFor();
  const hoverMs = Date.now() - hoverStart;
  assert.ok(hoverMs < 2500, `O(1) Bubble hover across 10,000 points stayed responsive (${hoverMs}ms)`);
  await page.locator(".bubble-zoom-in").click();
  await page.locator(".bubble-reset").click();
  assert.deepEqual(await boxes(page), before);

  // Parallel view: all 10,000 matching lines without silent cap, fast hover, scale switch, Range filter & clear
  await page.locator('[data-view="parallel"]').click();
  await page.waitForFunction(() => document.querySelector(".parallel-counts")?.textContent?.includes("10000 matching / 10000 working · 4 selected"), undefined, { timeout: 30_000 });
  assert.equal(await page.locator(".parallel-line").count(), 10_000);
  const pHoverStart = Date.now();
  await page.locator(".parallel-variant").selectOption(lastBubbleId!);
  await page.locator(".parallel-highlight").waitFor();
  const pHoverMs = Date.now() - pHoverStart;
  assert.ok(pHoverMs < 2500, `O(1) Parallel hover across 10,000 lines stayed responsive (${pHoverMs}ms)`);
  await page.locator(".parallel-scale").selectOption("zero");
  await page.locator(".parallel-scale").selectOption("minmax");
  await page.locator(".parallel-range").click();
  await page.getByRole("textbox", { name: "Variant ID minimum", exact: true }).fill("9991");
  await page.getByRole("textbox", { name: "Variant ID maximum", exact: true }).fill("10000");
  await page.keyboard.press("Escape");
  assert.match(await page.locator(".parallel-counts").innerText(), /10 matching \/ 10000 working · 4 selected/);
  await page.locator(".parallel-clear-ranges").click();
  assert.match(await page.locator(".parallel-counts").innerText(), /10000 matching \/ 10000 working · 4 selected/);

  // Compare & Spider retain all 4 selected variants across pages without any 3-variant cap
  await page.locator('[data-view="compare"]').click();
  assert.match(await page.locator(".comparison-counts").innerText(), /^4 selected/);
  await page.locator('[data-view="spider"]').click();
  assert.match(await page.locator(".spider-counts").innerText(), /^4 selected/);
  assert.equal(await page.locator(".spider-legend-item").count(), 4);

  // Export overlay exposes exact 10,000 counts and exports selected records accurately
  await page.locator('[data-view="matrix"]').click();
  await page.locator(".matrix-export").click();
  const exportText = await page.locator("#overlay-body").innerText();
  assert.match(exportText, /All retained \(10000\)/);
  assert.match(exportText, /Working \(10000\)/);
  assert.match(exportText, /Matching \(10000\)/);
  assert.match(exportText, /Selected \(4\)/);
  await page.locator('input[name="export-membership"][value="selected"]').check();
  const pendingDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download .data (native JSON)", exact: true }).click();
  const download = await pendingDownload;
  const exportedLines = (await readFile((await download.path())!, "utf8")).trimEnd().split("\n");
  assert.equal(exportedLines.length, 4);
  await page.keyboard.press("Escape");
  assert.deepEqual(await boxes(page), before);
});

// [utest->req~scale-accessibility~1]
test("keyboard-only workflow, ARIA focus trap, narrow viewports, output selection and failure/disconnection recovery", async t => {
  const { page } = await pageFor(t, { width: 1280, height: 800 });

  // 1. ARIA landmarks, separators and overlay Tab/Shift+Tab focus trap + stacked #confirm Escape guard
  assert.equal(await page.locator("header").count(), 1);
  assert.equal(await page.locator('nav[aria-label="Clafer tools"]').count(), 1);
  assert.equal(await page.locator("main").count(), 1);
  assert.equal(await page.locator("footer").count(), 1);
  assert.equal(await page.locator('#notice[role="status"][aria-live="polite"]').count(), 1);

  await page.locator("#settings").focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.locator("#overlay").getAttribute("role"), "dialog");
  assert.equal(await page.locator("#overlay").getAttribute("aria-modal"), "true");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "close-overlay");
  // Shift+Tab from first focusable wraps to last focusable inside #overlay
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "apply-settings");
  // Tab from last focusable wraps back to first focusable inside #overlay
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "close-overlay");
  // Escape restores focus to trigger
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#overlay").isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement?.id), "settings");

  // Stacked #confirm dialog Escape closes only #confirm, leaving #overlay open
  await page.locator("#source-files").click();
  await page.locator("#new-file-name").fill("helper.cfr");
  await page.locator("#add-file").click();
  await page.locator("#source-files").click();
  await page.locator("#remove-file").click();
  await page.waitForFunction(() => (document.querySelector("#confirm") as HTMLDialogElement).open);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !(document.querySelector("#confirm") as HTMLDialogElement).open);
  assert.equal(await page.locator("#overlay").isVisible(), true, "dismissing stacked confirm keeps underlying overlay open");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#overlay").isVisible(), false);

  // Keyboard pane resizers update aria-valuenow and layout cleanly
  await page.locator("#source-resizer").focus();
  const widthBefore = (await boxes(page)).editor!.width;
  await page.keyboard.press("ArrowRight");
  assert.ok((await boxes(page)).editor!.width > widthBefore);
  await page.keyboard.press("Home");
  await page.locator("#output-resizer").focus();
  const outBefore = (await boxes(page)).output!.height;
  await page.keyboard.press("ArrowUp");
  assert.ok((await boxes(page)).output!.height > outBefore);
  await page.keyboard.press("Home");

  // 2. End-to-end keyboard-only Optimize workflow: open -> run -> filter -> select -> compare -> export
  await page.locator('[data-tool="optimize"]').focus();
  await page.keyboard.press("Enter");
  await open(page, "a ?\nb ?\nc -> int\n[ c >= 1 && c <= 2 ]\n<< min c >>\n<< max c >>\n", "KeyboardOpt.cfr");
  await page.locator("#backend").focus();
  await page.locator("#backend").selectOption("z3");
  await page.locator("#run").focus();
  await page.keyboard.press("Enter");
  await waitStatus(page, /Complete Pareto front.*8 retained/);

  // Keyboard filter in Matrix and Escape focus restoration on Value… overlay
  const choice = page.getByRole("combobox", { name: "Choice for a", exact: true });
  await choice.focus();
  await choice.selectOption("require");
  assert.match(await page.locator(".matrix-counts").innerText(), /4 matching \/ 8 working/);
  const valBtn = page.getByRole("button", { name: "Value filter for c", exact: true });
  await valBtn.focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.locator("#overlay").isVisible(), true);
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Value filter for c");

  // Keyboard select 4 variants across Matrix checkboxes & Bubble keyboard navigation
  const checkboxes = page.locator(".variant-selection");
  for (let i = 0; i < 4; i++) {
    await checkboxes.nth(i).focus();
    await page.keyboard.press("Space");
  }
  assert.match(await page.locator(".matrix-selected-count").innerText(), /4 selected for Compare/);
  await page.locator('[data-view="bubble"]').focus();
  await page.keyboard.press("Enter");
  await page.locator(".bubble-point").first().waitFor();
  await page.locator(".bubble-point").first().focus();
  await page.keyboard.press("ArrowRight");
  await page.locator('[data-view="compare"]').focus();
  await page.keyboard.press("Enter");
  assert.match(await page.locator(".comparison-counts").innerText(), /^4 selected/);

  // Keyboard export from Matrix Export… overlay
  await page.locator('[data-view="matrix"]').focus();
  await page.keyboard.press("Enter");
  await page.locator(".matrix-export").focus();
  await page.keyboard.press("Enter");
  const selectedRadio = page.locator('input[name="export-membership"][value="selected"]');
  await selectedRadio.focus();
  await page.keyboard.press("Space");
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download .data (native JSON)", exact: true }).focus();
  await page.keyboard.press("Enter");
  const exported = (await readFile((await (await dl).path())!, "utf8")).trimEnd().split("\n");
  assert.equal(exported.length, 4);
  await page.keyboard.press("Escape");

  // 3. Narrow viewports (640x800 and 390x844): stacked panes, usable charts, no horizontal document overflow
  for (const vp of [{ width: 640, height: 800 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(vp);
    for (const view of ["matrix", "bubble", "parallel", "spider", "compare"] as const) {
      await page.locator(`[data-view="${view}"]`).click();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${view} has no horizontal overflow at ${vp.width}x${vp.height}`);
    }
    assert.ok((await page.locator("#editor").boundingBox())!.height >= 200);
    assert.ok((await page.locator(".output").boundingBox())!.height >= 200);
    await page.locator("#help").click();
    const overlayBox = (await page.locator("#overlay").boundingBox())!;
    assert.ok(overlayBox.width <= vp.width + 1, `overlay fits narrow width ${vp.width}`);
    await page.keyboard.press("Escape");
  }

  // 4. Live Output text selection suspends Follow during streaming native chunks
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('[data-tool="ide"]').click();
  await open(page, Array.from({ length: 6 }, (_, i) => `Opt${i} ?`).join("\n"), "Stream.cfr");
  await page.locator("#compile").click();
  await waitStatus(page, /Compilation complete/);
  await page.locator("#limit").fill("5");
  const selectedText = await page.locator(".output-log").evaluate(node => {
    const first = node.querySelector(".output-origin")!.firstChild!;
    const range = document.createRange();
    range.setStart(first, 0);
    range.setEnd(first, 7);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
    return getSelection()!.toString();
  });
  await page.waitForFunction(() => !(document.querySelector("#follow") as HTMLInputElement).checked);
  await page.locator("#run").dispatchEvent("click");
  await waitStatus(page, /Batch complete · Batch: 5 of 5 · 5 retained/);
  assert.equal(await page.evaluate(() => getSelection()!.toString()), selectedText);
  assert.equal(await page.locator("#follow").isChecked(), false);
  await page.locator("#follow").check();
  assert.equal(await page.locator("#follow").isChecked(), true);

  // 5. Failure & disconnection recovery: syntax error, transient disconnect + reconnect, expired session -> new Run
  await edit(page, "Opt0 ?\n  [ broken_name ]\n");
  await page.locator("#compile").click();
  await waitStatus(page, /Compilation failed/);
  assert.match(await page.locator(".output-log").innerText(), /broken_name/);
  assert.equal(await page.locator("#next").isDisabled(), false, "live session survives failed compilation");

  // Simulate transient transport drop on Next -> Disconnected -> Reconnect recovers cleanly without duplicating records
  let dropped = false;
  await page.route("**/api/session/action", async route => {
    if (!dropped) { dropped = true; await route.abort("failed"); return; }
    await route.continue();
  });
  await page.locator("#next").click();
  await page.locator("#reconnect").waitFor({ state: "visible", timeout: 15_000 });
  assert.match(await source(page), /broken_name/);
  assert.match(await page.locator(".output-log").innerText(), /broken_name/);
  await page.unroute("**/api/session/action");
  await page.locator("#reconnect").click();
  await page.waitForFunction(() => document.querySelectorAll("#results h3").length === 10, undefined, { timeout: 30_000 });
  await page.waitForFunction(() => !(document.querySelector("#next") as HTMLButtonElement).disabled, undefined, { timeout: 15_000 });
  assert.equal(await page.locator("#results h3").count(), 10, "reconnect replays exact request without duplicating records");

  // Simulate expired/restarted service (404 on events + action) -> Session unavailable, preserves source/output, explicit new Run works
  await edit(page, "Opt0 ?\nOpt1 ?\n");
  await page.route("**/api/session/**", route => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "Unknown session" }) }));
  await page.locator("#next").click();
  await page.waitForFunction(() => !(document.querySelector("#run") as HTMLButtonElement).disabled, undefined, { timeout: 15_000 });
  assert.equal(await source(page), "Opt0 ?\nOpt1 ?\n");
  assert.equal(await page.locator("#results h3").count(), 10, "prior results stay readable after session expiry");
  await page.unroute("**/api/session/**");
  await page.locator("#run").click();
  await waitStatus(page, /Search exhausted within these bounds · Batch: 4 of 5 · 4 retained/);
});
