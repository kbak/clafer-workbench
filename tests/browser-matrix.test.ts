import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import { readFile, mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { unzipSync, strFromU8 } from "fflate";
import { pageFor, source, edit, open, waitStatus, boxes, anchors, browser, service } from "./browser-support.ts";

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
// [utest->req~configuration-batches~1]
test('Configure matrix filters, exact inspection, removal/undo and working export preserve source/output and raw results', async t => {
  const { page } = await pageFor(t);
  await page.locator('[data-tool="configure"]').click();
  const model = 'Device\n  feature ?\n  cost -> int\n  [ cost >= 1 && cost <= 3 ]\n';
  await open(page, model); await page.locator('#limit').fill('10'); await page.locator('#run').click(); await matrixReady(page, 6);
  assert.equal(await page.locator('[data-view="matrix"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.matrix-state').isVisible(), false); await anchors(page);
  await waitStatus(page, /Search exhausted within these bounds · Batch: 6 of 10 · 6 retained/);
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
  assert.match(await page.locator('#overlay-body').innerText(), /Concrete path: Device(?:\$\d+)?\/(?:Device(?:\$\d+)?__)?cost(?:\$\d+)?/);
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
// [utest->req~configuration-batches~1]
test('matrix appends and pages native variants, retaining filters, focus and scroll with Distinct across pages', async t => {
  const { page } = await pageFor(t);
  await page.locator('[data-tool="configure"]').click();
  await open(page, 'Root\n' + Array.from({ length: 8 }, (_, i) => `  bit${i} ?\n`).join('') + '  score -> int = 1\n');
  await page.locator('#limit').fill('100'); await page.locator('#run').click(); await matrixReady(page, 100); await waitStatus(page, /Batch complete · Batch: 100 of 100 · 100 retained/);
  await page.getByRole('combobox', { name: 'Choice for Root', exact: true }).selectOption('require');
  await page.getByRole('button', { name: 'Value filter for Root/score', exact: true }).click();
  await page.locator('[name="min"]').fill('2'); await page.getByRole('button', { name: 'Apply filter', exact: true }).click();
  assert.match(await page.locator('.matrix-counts').innerText(), /0 matching \/ 100 working/);
  await waitStatus(page, /Batch complete · Batch: 100 of 100/);
  await page.locator('[name="min"]').fill('1'); await page.getByRole('button', { name: 'Apply filter', exact: true }).click(); await page.keyboard.press('Escape');
  const removed = await page.locator('.matrix-remove').first().getAttribute('aria-label'); await page.locator('.matrix-remove').first().click();
  await page.locator('.matrix-search').fill('Root/score');
  await page.locator('.matrix-scroll').evaluate(el => { el.scrollLeft = 500; });
  await page.locator('#limit').fill('200'); await page.locator('#next').click(); await page.locator('.matrix-search').focus();
  await page.waitForFunction(() => document.querySelector('.matrix-counts')?.textContent?.includes('255 matching / 255 working · 256 retained'), undefined, { timeout: 30_000 });
  await waitStatus(page, /Search exhausted within these bounds · Batch: 156 of 200 · 256 retained/);
  assert.equal(await page.getByRole('button', { name: removed!, exact: true }).count(), 0);
  assert.equal(await page.locator('.matrix-search').inputValue(), 'Root/score');
  assert.equal(await page.evaluate(() => document.activeElement?.className), 'matrix-search');
  assert.equal(await page.locator('.matrix-scroll').evaluate(el => el.scrollLeft), 500);
  assert.match(await page.locator('.matrix-filters').innerText(), /1…∞/);
  assert.match(await page.locator('.matrix-filters').innerText(), /Root: require/);
  await page.locator('.matrix-undo').click(); await matrixReady(page, 256);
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
  await open(page, 'abstract Base\n  value -> int = 2\nItem : Base 2\nlink -> Base\n');
  await page.locator('#scope').fill('3'); await page.locator('#run').click(); await matrixReady(page, 1);
  await page.getByRole('button', { name: /^Inspect Item\/value, variant/ }).click();
  assert.equal(await page.locator('#overlay-body section').count(), 2); assert.match(await page.locator('#overlay-body').innerText(), /Declaration: Base\/value/);
  await page.keyboard.press('Escape'); await page.getByRole('button', { name: /^Inspect link, variant/ }).click();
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
  // [utest->req~analysis-selection~1]
  assert.equal(await page.locator('.matrix-remove').count(), 1); assert.equal(await page.getByRole('checkbox', { name: 'Select variant 1', exact: true }).isVisible(), true);
  assert.equal(await page.locator('.matrix-qualities').isVisible(), true);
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

// [utest->req~configuration-batches~1]
test('explicit Alloy Configure distinguishes static batches, one-state traces and bounded-infeasible models in the stable dock', async t => {
  const { page } = await pageFor(t, { width: 1024, height: 720 });
  await page.locator('[data-tool="configure"]').click();
  await open(page, 'Feature ?\n'); await page.locator('#backend').selectOption('alloy');
  assert.equal(await page.locator('#limit').inputValue(), '10');
  const initial = await boxes(page); await page.locator('#run').click();
  await waitStatus(page, /Search exhausted within these bounds · Batch: 2 of 10 · 2 retained/); await matrixReady(page, 2);
  assert.equal(await page.locator('.matrix-state').isVisible(), false); assert.deepEqual(await boxes(page), initial);
  const temporal = 'initial Anchor\nfinal Feature ?\n'; await open(page, temporal); await page.locator('#run').click();
  await waitStatus(page, /Search exhausted within these bounds · Batch: 2 of 10 · 2 retained/); await matrixReady(page, 2);
  assert.equal(await page.locator('.matrix-state select option').count(), 1); assert.equal(await page.locator('.matrix-state').isVisible(), false, 'inert 1-option State picker stays hidden in Configure');
  assert.equal(await page.getByRole('button', { name: 'Inspect variant 1', exact: true }).count(), 1, 'length-1 Configure columns label Variant rather than Trace');
  assert.equal(await page.locator('.trace-fork').isVisible(), false);
  await page.locator('.matrix-table thead th[data-variant]').first().hover();
  assert.ok(await page.locator('.matrix-table td[data-variant].analysis-hovered').count() >= 1, 'hovering a Configure variant header highlights its column');
  const infeasible = 'Machine\n  xor mode\n    initial idle\n    active\n  [ mode.idle --> mode.active ]\n';
  await open(page, infeasible); await page.locator('#run').click();
  await waitStatus(page, /No feasible instance within these bounds · Batch: 0 of 10 · 0 retained/);
  assert.equal(await source(page), infeasible); assert.match(await page.locator('.output-log').innerText(), /No instances found/);
  assert.match(await page.locator('.output-log').innerText(), /near-miss example/);
  assert.equal(await page.locator('.matrix-save').isDisabled(), true);
  assert.match(await page.locator('.matrix-counts').innerText(), /0 matching \/ 0 working · 0 retained/); await anchors(page); assert.deepEqual(await boxes(page), initial);
});
