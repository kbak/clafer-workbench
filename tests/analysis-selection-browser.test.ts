import { mkdir } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import { pageFor, open, edit, boxes, anchors, waitStatus, source } from "./browser-support.ts";
async function saved(page: Page, selector: string): Promise<string> {
  const event = page.waitForEvent('download'); await page.locator(selector).click();
  const stream = await (await event).createReadStream(), parts: Buffer[] = []; for await (const part of stream!) parts.push(part); return Buffer.concat(parts).toString('utf8');
}
const model = 'x -> int\ny -> int\n[ x >= 0 && x <= 2 && y = x ]\nextra ?\n<< max x >>\n<< min y >>\n';
// [utest->req~analysis-selection~1]
test('native selection/comparison preserves independent filters, working removal, export and Draft/Reference state in Compact Dock', async t => {
  const { page } = await pageFor(t, { width: 1024, height: 720 }); await page.locator('[data-tool="optimize"]').click(); await open(page, model, 'Draft.cfr');
  await page.locator('#backend').selectOption('choco'); await page.locator('#scope').fill('1'); await page.locator('#run').click(); await waitStatus(page, /Complete Pareto front.*6 retained/);
  const before = await boxes(page), original = (await saved(page, '.matrix-save')).trim().split('\n');
  for (let i = 1; i <= 4; i++) { const control = page.getByRole('checkbox', { name: `Select variant ${i}`, exact: true }); await control.focus(); await page.keyboard.press('Space'); }
  assert.match(await page.locator('.matrix-selected-count').innerText(), /4 selected/);
  await page.locator('.matrix-table thead th[data-variant]').first().hover(); assert.ok(await page.locator('.matrix-table td.analysis-hovered').count() > 0);
  await page.getByRole('combobox', { name: 'Choice for extra', exact: true }).selectOption('require');
  await page.locator('[data-view="compare"]').click(); assert.match(await page.locator('.comparison-counts').innerText(), /4 selected · [1-3] filtered out/);
  assert.equal(await saved(page, '.compare-save'), original.slice(0, 4).join('\n') + '\n'); assert.deepEqual(await boxes(page), before);
  await page.locator('.compare-remove').click(); assert.match(await page.locator('.comparison-counts').innerText(), /4 removed from working/);
  await page.locator('.compare-undo').click(); assert.match(await page.locator('.comparison-counts').innerText(), /3 removed from working/);
  assert.equal(await saved(page, '.compare-save'), original.slice(0, 4).join('\n') + '\n');
  await page.locator('[data-view="matrix"]').click(); assert.equal((await saved(page, '.matrix-save')).trim().split('\n').length, 3);
  assert.equal(await page.getByRole('combobox', { name: 'Choice for extra', exact: true }).inputValue(), 'require');
  await open(page, 'Feature ?\n', 'Reference.cfr', true); await page.locator('#backend').selectOption('choco'); await page.locator('#scope').fill('1'); await page.locator('#run').click(); await waitStatus(page, /Complete feasible-instance search.*2 retained/);
  assert.match(await page.locator('.matrix-selected-count').innerText(), /^0 selected/); await page.getByRole('checkbox', { name: 'Select variant 1', exact: true }).check();
  await page.locator('[data-slot="draft"]').click(); assert.equal(await source(page), model); assert.match(await page.locator('.matrix-selected-count').innerText(), /^4 selected/);
  await edit(page, model + '// keep captured selection\n'); await page.locator('[data-view="compare"]').click(); assert.match(await page.locator('#result-origin').innerText(), /newer edits/);
  await page.locator('.compare-clear').click(); assert.match(await page.locator('.comparison-counts').innerText(), /^0 selected/);
  await page.locator('[data-view="matrix"]').click(); assert.equal(await page.getByRole('combobox', { name: 'Choice for extra', exact: true }).inputValue(), 'require');
  assert.equal((await saved(page, '.matrix-save')).trim().split('\n').length, 3); await page.locator('[data-slot="reference"]').click(); assert.match(await page.locator('.matrix-selected-count').innerText(), /^1 selected/);
  assert.deepEqual(await boxes(page), before); await anchors(page);
});
// [utest->req~analysis-selection~1]
test('comparison pages all selected native-schema records and paths, preserving exact inspection and selection across imported append', async t => {
  const { page } = await pageFor(t); await page.locator('[data-tool="optimize"]').click();
  const model = 'Root\n' + Array.from({ length: 90 }, (_, i) => '  f' + i + '\n').join('') + '  n -> int = 9007199254740993\n<< max Root.n >>\n';
  await open(page, model); await page.locator('#backend').selectOption('z3'); await page.locator('#scope').fill('1'); await page.locator('#run').click(); await waitStatus(page, /Complete Pareto front.*1 retained/);
  const before = await boxes(page), original = await saved(page, '.matrix-save'); await page.getByRole('checkbox', { name: 'Select variant 1', exact: true }).check();
  const records = Array.from({ length: 201 }, (_, i) => i === 200 ? original.replace('9007199254740993', '9007199254740994') : original).join('');
  const chooser = page.waitForEvent('filechooser'); await page.locator('#add-instances').click(); await (await chooser).setFiles({ name: 'appended.data', mimeType: 'text/plain', buffer: Buffer.from(records) }); await waitStatus(page, /Mixed analysis.*201 imported/);
  assert.match(await page.locator('.matrix-selected-count').innerText(), /^1 selected/); await page.locator('.matrix-select-matching').click();
  await page.locator('.matrix-collapse').click(); await page.locator('.matrix-search').fill('Root');
  await page.locator('[data-view="compare"]').click(); assert.match(await page.locator('.comparison-counts').innerText(), /^202 selected.*91 common \/ 1 different/);
  assert.equal(await page.locator('.comparison-scroll tbody tr').count(), 1); assert.match(await page.locator('.comparison-scroll tbody th').innerText(), /Root\/n/);
  assert.equal(await page.locator('.comparison-scroll thead th[data-variant]').count(), 100);
  await page.locator('.compare-page').fill('3'); await page.locator('.compare-page').press('Tab');
  assert.equal(await page.locator('.comparison-scroll thead th[data-variant]').count(), 2);
  const cell = page.getByRole('button', { name: 'Inspect comparison Root/n, variant 202: 9007199254740994', exact: true }); await cell.click();
  assert.match(await page.locator('#overlay-body').innerText(), /9007199254740994/); assert.match(await page.locator('#overlay-body').innerText(), /imported; feasibility and optimality not verified/); await page.keyboard.press('Escape');
  assert.equal(await saved(page, '.compare-save'), original + records);
  await page.locator('.compare-kind').selectOption('common'); assert.equal(await page.locator('.comparison-scroll tbody tr').count(), 80); await page.locator('.compare-row-next').click();
  assert.match(await page.locator('.comparison-scroll tbody').innerText(), /Root\/f89/); assert.deepEqual(await boxes(page), before);
  if (process.env.WORKBENCH_SCREENSHOTS) { await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, 'selected-comparison.png') }); }
  await page.getByRole('button', { name: 'Unselect variant 202', exact: true }).click(); assert.match(await page.locator('.comparison-counts').innerText(), /^201 selected.*92 common \/ 0 different/);
  assert.equal((await saved(page, '.compare-save')).trim().split('\n').length, 201);
  await page.locator('[data-view="matrix"]').click(); assert.match(await page.locator('.matrix-selected-count').innerText(), /^201 selected/); await anchors(page);
});
