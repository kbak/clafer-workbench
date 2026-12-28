import { test } from "node:test";
import assert from "node:assert/strict";
import { pageFor, open, boxes, anchors, waitStatus } from "./browser-support.ts";
import { mkdir } from "node:fs/promises";
import path from "node:path";
// [utest->req~bubble-chart~1]
test('native bubble assignments, overlapping-point keyboard selection, exact inspection and shared filters preserve the dock', async t => {
  const { page } = await pageFor(t); await page.locator('[data-tool="optimize"]').click();
  await open(page, 'n -> int\n[ n >= 0 && n <= 3 ]\nwhole -> int = 9007199254740993 + n\nextra ?\n<< max whole >>\n<< min whole >>\n<< max n >>\n<< min n >>\n<< max (sum x : whole where x >= 0 | x) >>\n');
  await page.locator('#backend').selectOption('z3'); await page.locator('#scope').fill('1'); await page.locator('#run').click(); await waitStatus(page, /Complete Pareto front.*8 retained/);
  const before = await boxes(page); await page.locator('[data-view="bubble"]').click(); await page.locator('.bubble-point').first().waitFor();
  assert.equal(await page.locator('.bubble-point').count(), 8); assert.equal(await page.locator('.bubble-goal').count(), 5);
  assert.equal(new Set(await page.locator('.bubble-point').evaluateAll(nodes => nodes.map(n => n.getAttribute('transform')))).size, 4, 'adjacent exact large integers occupy four distinct positions, with two retained variants at each');
  const radii = [...new Set(await page.locator('.bubble-point circle').evaluateAll(nodes => nodes.map(n => Number(n.getAttribute('r')))))].sort((a,b) => a-b);
  assert.equal(radii.length, 4); assert.equal(radii[0], 8); assert.equal(radii.at(-1), 16);
  assert.equal(await page.locator('.bubble-size-graphic circle').count(), 2, 'variable size legend renders concentric min/max circle graphic');
  assert.match(await page.locator('.bubble-point title').first().textContent() ?? '', /X: 900719925474099[3-6], Y: 900719925474099[3-6], Color: [0-3], Size: [0-3]/, 'point tooltip displays exact assigned objective values');
  await page.locator('.bubble-point').first().focus();
  const retainedPoint = await page.locator('.bubble-point').first().elementHandle();
  assert.equal(await page.locator('.bubble-highlight').getAttribute('transform'), await page.locator('.bubble-point').first().getAttribute('transform'), 'hover/focus remains visible above overlapping points without moving the clickable node');
  await page.keyboard.press('Enter'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Space');
  assert.ok(await page.locator('.bubble-point').first().evaluate((node, old) => node === old, retainedPoint));
  const ids = await page.locator('.bubble-point').evaluateAll(nodes => nodes.map(n => (n as HTMLElement).dataset.variant!));
  for (const id of ids.slice(2,4)) { await page.locator('.bubble-variant').selectOption(id); await page.locator('.bubble-toggle').click(); }
  await page.locator('.bubble-point').last().click(); assert.match(await page.locator('.bubble-counts').innerText(), /5 selected/);
  await page.locator('[data-view="matrix"]').click(); assert.equal(await page.locator('.variant-selection:checked').count(), 5); await page.locator('[data-view="compare"]').click(); assert.match(await page.locator('.comparison-counts').innerText(), /5 selected/);
  await page.locator('[data-view="bubble"]').click();
  await page.locator('.bubble-goal[data-goal="4"]').dragTo(page.locator('.bubble-assignments [data-slot="color"]'));
  assert.equal(await page.locator('[data-assignment="color"]').inputValue(), '4'); assert.equal(await page.locator('.bubble-point').count(), 0); assert.match(await page.locator('.bubble-message').innerText(), /8 matching variants cannot be plotted/);
  assert.equal(await page.locator('.bubble-variant option').count(), 8); await page.locator('.bubble-inspect').click();
  assert.match(await page.locator('#overlay-body').innerText(), /Exact value: 900719925474099[3-6]/); assert.match(await page.locator('#overlay-body').innerText(), /Unavailable.*not yet available/s); assert.match(await page.locator('#overlay-body').innerText(), /captured revision 0/); await page.keyboard.press('Escape');
  await page.locator('.bubble-goal[data-goal="0"]').dragTo(page.locator('.bubble-color-legend'));
  assert.equal(await page.locator('[data-assignment="color"]').inputValue(), '0', 'dropping an objective directly on the color legend assigns Color');
  await page.locator('.bubble-goal[data-goal="2"]').dragTo(page.locator('.bubble-drop-zone[data-drop-slot="x"]'));
  assert.equal(await page.locator('[data-assignment="x"]').inputValue(), '2', 'dropping an objective directly on the SVG X axis assigns X');
  await page.locator('[data-assignment="x"]').selectOption('0');
  await page.locator('[data-assignment="size"]').selectOption('none'); assert.equal(await page.locator('.bubble-point').count(), 8); assert.equal(await page.locator('.bubble-ghost').count(), 0);
  if (process.env.WORKBENCH_SCREENSHOTS) { await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, 'bubble-chart-front.png') }); }
  await page.locator('[data-view="objectives"]').click(); await page.getByRole('textbox', { name: 'Objective 1 minimum', exact: true }).fill('9007199254740995');
  await page.locator('[data-view="bubble"]').click(); assert.equal(await page.locator('.bubble-point').count(), 4); assert.equal(await page.locator('.bubble-ghost').count(), 4, 'filtered-out working variants render as translucent ghost circles'); assert.match(await page.locator('.bubble-counts').innerText(), /5 selected/); assert.match(await page.locator('.bubble-plot').innerText(), /9007199254740993/, 'filtering keeps the full working domain');
  await page.locator('[data-view="matrix"]').click(); await page.getByRole('combobox', { name: 'Choice for extra', exact: true }).selectOption('require'); await page.locator('[data-view="bubble"]').click(); assert.equal(await page.locator('.bubble-point').count(), 2); assert.equal(await page.locator('.bubble-ghost').count(), 6);
  const draftDrag = await page.evaluateHandle(() => new DataTransfer());
  await page.locator('.bubble-goal[data-goal="0"]').dispatchEvent('dragstart', { dataTransfer: draftDrag });
  await open(page, 'n -> int = 7\nextra ?\n<< max n >>\n', 'Reference.cfr', true); await page.locator('#backend').selectOption('z3'); await page.locator('#run').click(); await waitStatus(page, /Complete Pareto front.*2 retained/); await page.locator('[data-view="bubble"]').click();
  await page.locator('.bubble-assignments [data-slot="color"]').dispatchEvent('drop', { dataTransfer: draftDrag });
  assert.equal(await page.locator('[data-assignment="color"]').inputValue(), 'none');
  assert.match(await page.locator('.bubble-message').innerText(), /another captured analysis/, 'a delayed Draft drop cannot retarget Reference');
  await draftDrag.dispose();
  assert.equal(await page.locator('[data-assignment="y"]').inputValue(), 'variant'); await page.locator('[data-assignment="y"]').selectOption('0'); assert.equal(await page.locator('[data-assignment="x"]').inputValue(), 'variant'); assert.match(await page.locator('.bubble-plot').innerText(), /constant/);
  await page.locator('[data-slot="draft"]').click(); assert.equal(await page.locator('[data-assignment="color"]').inputValue(), '0'); assert.equal(await page.locator('[data-assignment="size"]').inputValue(), 'none'); assert.match(await page.locator('.bubble-counts').innerText(), /5 selected/);
  assert.deepEqual(await boxes(page), before); await anchors(page);
  if (process.env.WORKBENCH_SCREENSHOTS) { await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, 'bubble-chart.png') }); }
});
// [utest->req~bubble-chart~1]
test('model-only native metadata plots every appended tied record and keeps the small-screen source/output visible', async t => {
  const { page } = await pageFor(t, { width: 1024, height: 720 }); await page.locator('[data-tool="optimize"]').click();
  await open(page, 'n -> int = 1\n<< max n >>\n'); await page.locator('#run-optimization').uncheck(); await page.locator('#run').click(); await waitStatus(page, /Model loaded.*no solver run/);
  const record = '{"elements":[{"ident":"n","uid":"n$1","reference":"int","cardMin":1,"cardMax":1,"value":1,"elements":[]}]}\n';
  const chooser = page.waitForEvent('filechooser'); await page.locator('#add-instances').click(); await (await chooser).setFiles({ name: 'tied.data', mimeType: 'text/plain', buffer: Buffer.from(record.repeat(1001)) }); await waitStatus(page, /1001 imported/);
  const before = await boxes(page); await page.locator('[data-view="bubble"]').click(); await page.locator('.bubble-point').last().waitFor(); assert.equal(await page.locator('.bubble-point').count(), 1001);
  await page.locator('.bubble-point').first().focus(); await page.keyboard.press('End'); assert.equal(await page.locator('.bubble-point').last().evaluate(n => n === document.activeElement), true); await page.keyboard.press('Enter');
  await page.locator('.bubble-inspect').click(); assert.match(await page.locator('#overlay-body').innerText(), /imported; feasibility and optimality not verified/); assert.match(await page.locator('#overlay-title').innerText(), /1001/); await page.keyboard.press('Escape');
  const chart = await page.locator('.bubble-plot svg').boundingBox(), legend = await page.locator('.bubble-legend').boundingBox();
  assert.ok(chart && chart.y + chart.height <= before.output!.y); assert.ok(legend && legend.y + legend.height <= before.output!.y, 'the complete chart and legend fit above Output');
  assert.deepEqual(await boxes(page), before); await anchors(page);
  if (process.env.WORKBENCH_SCREENSHOTS) { await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, 'bubble-chart-1024.png') }); }
  await open(page, 'Feature ?\n', 'Reference.cfr', true); await page.locator('#backend').selectOption('choco'); await page.locator('#run').click(); await waitStatus(page, /Complete feasible-instance search/); await page.locator('[data-view="bubble"]').click();
  assert.equal(await page.locator('.bubble-point').count(), 0); assert.match(await page.locator('.bubble-message').innerText(), /no objectives/); assert.equal(await page.locator('.bubble-assignments').isVisible(), false);
});
