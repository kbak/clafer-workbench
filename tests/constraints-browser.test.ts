import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { pageFor, open, edit, source, waitStatus, boxes, anchors } from "./browser-support.ts";
import type { Page } from "playwright";
async function configure(page: Page, model: string, reference = false) {
  await open(page, model, reference ? "Reference.cfr" : "Choices.cfr", reference);
  await page.locator('#run').click(); await waitStatus(page, /Search exhausted/);
  await page.locator('.matrix-counts').waitFor({ state: 'visible' });
}
async function constraints(page: Page) { if (await page.locator('#overlay').isVisible()) await page.locator('#close-overlay').click(); await page.locator('.matrix-constraints').click(); return page.locator('.feature-constraints').inputValue(); }

// [utest->req~feature-constraints~1]
test('Configure constraints copy hidden feature choices, exclude value filters and support manual source/Compile without moving panes', async t => {
  const { page, context } = await pageFor(t, { width: 1024, height: 720 }); await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.locator('[data-tool="configure"]').click();
  const model = 'Product\n  feature ?\n  cost -> int\n  [ cost >= 1 && cost <= 2 ]\n'; await configure(page, model);
  await page.getByRole('combobox', { name: 'Choice for Product/feature', exact: true }).selectOption('require');
  assert.equal(await page.locator('.matrix-constraints').innerText(), 'Constraints (1)…');
  await page.getByRole('button', { name: 'Value filter for Product/cost', exact: true }).click();
  await page.locator('[name="min"]').fill('2'); await page.getByRole('button', { name: 'Apply filter', exact: true }).click(); await page.keyboard.press('Escape');
  await page.locator('.matrix-remove').click();
  assert.match(await page.locator('.matrix-counts').innerText(), /0 matching \/ 3 working · 4 retained/);
  await page.locator('.matrix-collapse').click(); await page.locator('.matrix-search').fill('cost');
  const before = await boxes(page), output = await page.locator('.output-log').innerText();
  const mutations: string[] = []; page.on('request', r => { if (/\/api\/(session\/(action|start)|compile|solve)/.test(r.url())) mutations.push(r.url()); });
  const expected = '[ some root.Product.feature ]\n'; assert.equal(await constraints(page), expected);
  assert.match(await page.locator('#overlay-body').innerText(), /configure \/ draft · revision 0/);
  await page.getByRole('button', { name: 'Copy constraints', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.constraint-status')?.textContent === 'Constraints copied.');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), expected);
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'Save constraints', exact: true }).click();
  const file = await download; assert.equal(file.suggestedFilename(), 'Choices.constraints.cfr'); assert.equal(await readFile((await file.path())!, 'utf8'), expected);
  assert.equal(await source(page), model); assert.equal(await page.locator('.output-log').innerText(), output); assert.deepEqual(mutations, []); assert.deepEqual(await boxes(page), before);
  if (process.env.WORKBENCH_SCREENSHOTS) { await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, 'configure-constraints.png') }); }
  await page.keyboard.press('Escape'); assert.equal(await page.evaluate(() => document.activeElement?.className), 'matrix-constraints');
  await page.locator('.matrix-search').fill(''); await page.locator('.matrix-expand').click();
  await page.getByRole('combobox', { name: 'Choice for Product/feature', exact: true }).selectOption('any');
  assert.equal(await page.locator('.matrix-constraints').innerText(), 'Constraints…');
  assert.equal(await constraints(page), ''); assert.match(await page.locator('#overlay-body').innerText(), /No feature choices yet/);
  assert.equal(await page.getByRole('button', { name: 'Copy constraints', exact: true }).isDisabled(), true); await page.keyboard.press('Escape');
  await page.getByRole('combobox', { name: 'Choice for Product/feature', exact: true }).selectOption('require');
  await edit(page, model + '// Newer edit\n'); assert.equal(await constraints(page), expected);
  assert.match(await page.locator('#overlay-body').innerText(), /editor has newer changes/); await page.keyboard.press('Escape');
  await edit(page, model + expected); await page.locator('#compile').click(); await waitStatus(page, /Reloaded · Get instances/);
  await page.locator('#next').click(); await waitStatus(page, /Search exhausted/);
  await page.waitForFunction(() => document.querySelector('.matrix-counts')?.textContent?.includes('2 retained'), undefined, { timeout: 30_000 });
  assert.equal(await source(page), model + expected); await anchors(page); assert.deepEqual(await boxes(page), before);
});

// [utest->req~feature-constraints~1]
test('delayed Reference copies cannot retarget Draft and a failed clipboard leaves selectable exact constraints', async t => {
  const { page } = await pageFor(t); await page.locator('[data-tool="configure"]').click();
  await configure(page, 'DraftFeature ?\n'); await page.getByRole('combobox', { name: 'Choice for DraftFeature', exact: true }).selectOption('require');
  await configure(page, 'ReferenceFeature ?\n', true); await page.getByRole('combobox', { name: 'Choice for ReferenceFeature', exact: true }).selectOption('exclude');
  assert.equal(await constraints(page), '[ no root.ReferenceFeature ]\n');
  await page.evaluate(() => { Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: (text: string) => new Promise<void>(resolve => { (window as any).copied = text; (window as any).releaseCopy = resolve; }) }); });
  await page.getByRole('button', { name: 'Copy constraints', exact: true }).click();
  await page.waitForFunction(() => !!(window as any).releaseCopy); await page.locator('[data-slot="draft"]').click();
  assert.equal(await constraints(page), '[ some root.DraftFeature ]\n');
  await page.evaluate(() => (window as any).releaseCopy());
  assert.equal(await page.evaluate(() => (window as any).copied), '[ no root.ReferenceFeature ]\n');
  assert.equal(await page.locator('.constraint-status').innerText(), ''); assert.match(await source(page), /DraftFeature/);
  await page.evaluate(() => Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: () => Promise.reject(new Error('denied')) }));
  await page.getByRole('button', { name: 'Copy constraints', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.constraint-status')?.textContent?.includes('Clipboard access failed'));
  assert.deepEqual(await page.locator('.feature-constraints').evaluate((e: HTMLTextAreaElement) => [e.selectionStart, e.selectionEnd, document.activeElement === e]), [0, '[ some root.DraftFeature ]\n'.length, true]);
  await anchors(page);
});

// [utest->req~feature-constraints~1]
test('ambiguous inherited and reference-traversing choices explain why complete export is unavailable while filters remain usable', async t => {
  const { page } = await pageFor(t); await page.locator('[data-tool="configure"]').click();
  const model = 'abstract Base\n  f ?\nItem : Base\n  f ?\n'; await configure(page, model);
  await page.getByRole('combobox', { name: 'Choice for Item/f', exact: true }).nth(1).selectOption('require');
  const before = await boxes(page); assert.equal(await constraints(page), '');
  assert.match(await page.locator('.constraint-issues').innerText(), /Base\/f.*ambiguous/);
  assert.equal(await page.getByRole('button', { name: 'Copy constraints', exact: true }).isDisabled(), true);
  assert.equal(await page.getByRole('button', { name: 'Save constraints', exact: true }).isDisabled(), true);
  assert.equal(await source(page), model); assert.deepEqual(await boxes(page), before); await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('combobox', { name: 'Choice for Item/f', exact: true }).nth(1).inputValue(), 'require');
  await configure(page, 'Target\n  f ?\nlink -> Target\n  f ?\n');
  await page.getByRole('combobox', { name: 'Choice for link/f', exact: true }).selectOption('require');
  assert.equal(await constraints(page), ''); assert.match(await page.locator('.constraint-issues').innerText(), /reference-valued link/);
  await anchors(page); assert.deepEqual(await boxes(page), before);
});
