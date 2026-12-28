import { test } from "node:test";
import assert from "node:assert/strict";
import { pageFor, open, edit, boxes, anchors, waitStatus } from "./browser-support.ts";
import { mkdir } from "node:fs/promises";
import path from "node:path";
// [utest->req~objective-values~1]
test('objective values retain native order, exact inspection, unavailable states, paging and captured provenance without moving the dock', async t => {
  const { page } = await pageFor(t, { width: 1024, height: 720 }); await page.locator('[data-tool="optimize"]').click();
  const model = 'n -> int = 9007199254740993\nextra ?\n<< max n >>\n<< min sum n >>\n<< max (sum x : n where x >= 0 | x) >>\n';
  await open(page, model); await page.locator('#backend').selectOption('z3'); await page.locator('#scope').fill('1'); await page.locator('#run').click(); await waitStatus(page, /Complete Pareto front.*2 retained/);
  const download = page.waitForEvent('download'); await page.locator('.matrix-save').click(); const stream = await (await download).createReadStream(), chunks: Buffer[] = []; for await (const chunk of stream!) chunks.push(chunk); const original = Buffer.concat(chunks).toString('utf8');
  const before = await boxes(page); await page.locator('[data-view="objectives"]').click();
  assert.deepEqual(await page.locator('.objective-values thead th > div').allTextContents(), ['1 · Maximize', '2 · Minimize', '3 · Maximize']);
  assert.deepEqual(await page.locator('.objective-values thead th .objective-expression').allTextContents(), ['n.dref', 'sum n.dref', 'sum x : n where (x.dref >= 0) | (x.dref + 0)']);
  assert.deepEqual(await page.locator('.objective-values tbody tr').first().locator('td button').allTextContents(), ['9007199254740993', '9007199254740993', 'Unavailable']);
  await page.getByRole('button', { name: 'Inspect objective 3, variant 1', exact: true }).click(); assert.match(await page.locator('#overlay-body').innerText(), /Value unavailable.*not yet available/s); await page.keyboard.press('Escape');
  await page.locator('.objective-list details summary').first().click();
  const chooser = page.waitForEvent('filechooser'); await page.locator('#add-instances').click(); await (await chooser).setFiles({ name: 'appended.data', mimeType: 'text/plain', buffer: Buffer.from(original.repeat(49)) });
  await waitStatus(page, /Mixed analysis.*98 imported/); assert.equal(await page.locator('.objective-list details[open]').count(), 1); assert.equal(await page.locator('.objective-values tbody tr').count(), 50);
  await page.locator('.objective-next').click(); assert.match(await page.locator('.objective-page-count').innerText(), /100 retained/);
  await edit(page, model.replace('9007199254740993', '1')); await page.getByRole('button', { name: 'Inspect objective 1, variant 51', exact: true }).click();
  assert.match(await page.locator('#overlay-body').innerText(), /Exact objective value: 9007199254740993/); assert.match(await page.locator('#overlay-body').innerText(), /imported; feasibility and optimality not verified/); assert.match(await page.locator('#overlay-body').innerText(), /editor contains newer changes/); await page.keyboard.press('Escape');
  assert.deepEqual(await boxes(page), before); await anchors(page);
  if (process.env.WORKBENCH_SCREENSHOTS) { await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, 'objective-values.png') }); }
  await open(page, 'Feature ?\n', 'Reference.cfr', true); await page.locator('#backend').selectOption('z3'); await page.locator('#run').click(); await waitStatus(page, /Complete feasible-instance search/); await page.locator('[data-view="objectives"]').click();
  assert.match(await page.locator('#results').innerText(), /no objectives/); assert.equal(await page.locator('.objective-values-panel').count(), 0);
  await page.locator('[data-slot="draft"]').click(); assert.equal(await page.locator('.objective-page').inputValue(), '2'); assert.match(await page.locator('.objective-values').innerText(), /9007199254740993/);
});
