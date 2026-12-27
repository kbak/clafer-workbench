import { test } from "node:test";
import assert from "node:assert/strict";
import { pageFor, open, boxes, anchors, waitStatus } from "./browser-support.ts";

// [utest->req~spider-chart~1]
test("native multi-objective spider chart preserves common raw scale, negative clamping, unlimited selection and linked hover", async t => {
  const { page } = await pageFor(t);
  await page.locator('[data-tool="optimize"]').click();
  await open(
    page,
    "n -> int\n[ n >= -2 && n <= 2 ]\ncost -> int = n + 10\ngain -> int = n + 1\n<< min n >>\n<< max n >>\n<< min cost >>\n<< max gain >>\n",
  );
  await page.locator("#backend").selectOption("z3");
  await page.locator("#scope").fill("1");
  await page.locator("#run").click();
  await waitStatus(page, /Complete Pareto front.*5 retained/);

  const before = await boxes(page);
  await page.locator('[data-view="spider"]').click();
  assert.match(await page.locator(".spider-empty").innerText(), /Select variants for comparison/);

  // Select all 5 variants (beyond legacy 3-variant cap) via Select matching.
  await page.locator(".spider-select-matching").click();
  await page.locator(".spider-series").nth(4).waitFor();
  assert.equal(await page.locator(".spider-series").count(), 5);
  assert.equal(await page.locator(".spider-legend-item").count(), 5);
  assert.equal(await page.locator("[data-spider-axis]").count(), 4);
  // Common raw scale: max(10, observedMax=12) = 12 with 4 concentric rings (3, 6, 9, 12).
  assert.deepEqual(await page.locator(".spider-level-label title").allTextContents(), ["3", "6", "9", "12"]);
  assert.match(await page.locator(".spider-counts").innerText(), /5 selected.*scale 0–12/);
  // Negative values on n (-2, -1) and gain (-1) clamp to 0 on plot while keeping exact negative values.
  assert.match(await page.locator(".spider-message").innerText(), /negative objective values clamped to 0/);
  assert.ok((await page.locator(".spider-vertex.spider-clamped").count()) >= 3);
  const clampedExact = await page.locator(".spider-vertex.spider-clamped").evaluateAll(nodes => nodes.map(n => n.getAttribute("data-exact")));
  assert.ok(clampedExact.includes("-2") && clampedExact.includes("-1"));

  // Keyboard navigation preserves DOM node identity and updates linked hover/highlight without rebuilding SVG.
  const firstSeries = page.locator(".spider-series").first();
  await firstSeries.focus();
  const handle = await firstSeries.elementHandle();
  assert.ok(await page.locator(".spider-plot svg").evaluate(el => el.classList.contains("spider-has-hover")));
  assert.equal(await page.locator(".spider-highlight").count(), 1);
  await page.keyboard.press("ArrowRight");
  assert.ok(await firstSeries.evaluate((node, old) => node === old, handle), "hover/focus move must not rebuild SVG");
  const secondId = await page.locator(".spider-series").nth(1).getAttribute("data-variant");
  assert.equal(await page.locator(".spider-series").nth(1).evaluate(n => n === document.activeElement), true);
  assert.equal(
    await page.locator(".spider-legend-item").nth(1).evaluate((el, id) => (el as HTMLElement).dataset.variant === id && el.classList.contains("analysis-hovered"), secondId),
    true,
  );

  // Enter opens exact inspection preserving original negative values and clamped notice.
  await page.keyboard.press("Enter");
  assert.match(await page.locator("#overlay-title").innerText(), /Objective values · variant/);
  assert.match(await page.locator("#overlay-body").innerText(), /Exact value:/);
  await page.keyboard.press("Escape");

  // Axis inspection shows full native objective source and common raw scale.
  await page.locator(".spider-axis-label").first().click();
  assert.match(await page.locator("#overlay-body").innerText(), /common raw scale 0 to 12/);
  await page.keyboard.press("Escape");

  // Filter out some selected variants and remove one from working: both stay plotted and labelled in Spider.
  await page.locator('[data-view="objectives"]').click();
  await page.getByRole("textbox", { name: "Objective 1 minimum", exact: true }).fill("1");
  await page.locator('[data-view="matrix"]').click();
  await page.locator(".matrix-remove").first().click();
  await page.locator('[data-view="spider"]').click();
  assert.equal(await page.locator(".spider-series").count(), 5);
  assert.match(await page.locator(".spider-counts").innerText(), /5 selected.*filtered out.*1 removed/);
  assert.match(await page.locator(".spider-legend").innerText(), /Filtered out/);
  assert.match(await page.locator(".spider-legend").innerText(), /Removed from working/);

  // Unselecting from legend and clearing selection affect only selection, keeping filters and retained records.
  await page.locator(".spider-legend-remove").first().click();
  assert.equal(await page.locator(".spider-series").count(), 4);
  await page.locator(".spider-clear").click();
  assert.equal(await page.locator(".spider-series").count(), 0);
  assert.match(await page.locator(".spider-empty").innerText(), /Select variants for comparison/);

  // Draft/Reference isolation and stationary Source/Output.
  await open(page, "a -> int = 3\n<< max a >>\n", "Reference.cfr", true);
  await page.locator("#backend").selectOption("z3");
  await page.locator("#run").click();
  await waitStatus(page, /Complete Pareto front/);
  await page.locator('[data-view="spider"]').click();
  await page.locator(".spider-select-matching").click();
  assert.equal(await page.locator("[data-spider-axis]").count(), 1);
  assert.equal(await page.locator(".spider-series").count(), 1);
  assert.deepEqual(await page.locator(".spider-level-label title").allTextContents(), ["2.5", "5", "7.5", "10"]);
  await page.locator('[data-slot="draft"]').click();
  assert.deepEqual(await boxes(page), before);
  await anchors(page);
});

// [utest->req~spider-chart~1]
test("spider chart shows explicit gaps for unavailable objectives, scrolls long legends, and stays bounded at 1024x720", async t => {
  const { page } = await pageFor(t, { width: 1024, height: 720 });
  await page.locator('[data-tool="optimize"]').click();
  await open(page, "n -> int = 4\nd -> double = 1.5e0\n<< max n >>\n<< min d >>\n<< max n + 2 >>\n");
  await page.locator("#run-optimization").uncheck();
  await page.locator("#run").click();
  await waitStatus(page, /Model loaded/);

  const record = '{"elements":[{"ident":"n","uid":"n$1","reference":"int","cardMin":1,"cardMax":1,"value":4,"elements":[]},{"ident":"d","uid":"d$1","reference":"double","cardMin":1,"cardMax":1,"value":1.5,"elements":[]}]}\n';
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#add-instances").click();
  await (await chooser).setFiles({ name: "twelve.data", mimeType: "text/plain", buffer: Buffer.from(record.repeat(12)) });
  await waitStatus(page, /12 imported/);

  const before = await boxes(page);
  await page.locator('[data-view="spider"]').click();
  await page.locator(".spider-select-matching").click();
  await page.locator(".spider-series").nth(11).waitFor();

  assert.equal(await page.locator(".spider-series").count(), 12);
  assert.equal(await page.locator(".spider-legend-item").count(), 12);
  // Unavailable middle objective (double) must never emit closed polygon or vertex at 0.
  assert.equal(await page.locator(".spider-polygon").count(), 0);
  assert.equal(await page.locator(".spider-open-path").count(), 12);
  assert.equal(await page.locator(".spider-series").first().locator(".spider-vertex").count(), 2);
  assert.match(await page.locator(".spider-message").innerText(), /12 selected variants have unavailable coordinates/);

  // Inspect shows exact unavailable reason and imported provenance.
  await page.locator(".spider-inspect").click();
  assert.match(await page.locator("#overlay-body").innerText(), /Unavailable spider coordinates/);
  assert.match(await page.locator("#overlay-body").innerText(), /imported; feasibility and optimality not verified/);
  await page.keyboard.press("Escape");

  // Compact layout: SVG and legend stay above Output; legend scrolls internally without shifting dock geometry.
  assert.deepEqual(await boxes(page), before);
  await anchors(page);
  const svgBox = (await page.locator(".spider-plot svg").boundingBox())!;
  const legendBox = (await page.locator(".spider-legend").boundingBox())!;
  assert.ok(svgBox.y + svgBox.height <= before.output!.y + 1, "spider SVG fits above Output");
  assert.ok(legendBox.y + legendBox.height <= before.output!.y + 1, "spider legend fits above Output");
  assert.ok(await page.locator(".spider-legend").evaluate(el => el.scrollHeight > el.clientHeight), "12-item legend scrolls within its bounded pane");

  // No-objective model reports explicit empty axes state.
  await open(page, "Feature ?\n", "Reference.cfr", true);
  await page.locator("#run").click();
  await waitStatus(page, /Complete feasible-instance search/);
  await page.locator('[data-view="spider"]').click();
  assert.equal(await page.locator("[data-spider-axis]").count(), 0);
  assert.match(await page.locator(".spider-message").innerText(), /no objectives/);
});
