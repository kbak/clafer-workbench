import { test } from "node:test";
import assert from "node:assert/strict";
import { pageFor, open, boxes, anchors, waitStatus } from "./browser-support.ts";
import { mkdir } from "node:fs/promises";
import path from "node:path";
// [utest->req~objective-ranges~1]
test('native objective ranges synchronize matrix/comparison, retain invalid edits through append and keep source/output fixed', async t => {
  const { page } = await pageFor(t, { width: 1024, height: 720 }); await page.locator('[data-tool="optimize"]').click();
  await open(page, 'n -> int\n[ n >= 0 && n <= 2 ]\nwhole -> int = 9007199254740993 + n\nextra ?\n<< max whole >>\n<< min whole >>\n<< max whole * 1 >>\n');
  await page.locator('#backend').selectOption('z3'); await page.locator('#scope').fill('1'); await page.locator('#run').click(); await waitStatus(page, /Complete Pareto front.*6 retained/);
  await page.locator('.matrix-select-matching').click();
  const download = page.waitForEvent('download'); await page.locator('.matrix-save').click(); const stream = await (await download).createReadStream(), chunks: Buffer[] = []; for await (const chunk of stream!) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8'), before = await boxes(page); await page.locator('[data-view="objectives"]').click();
  const min = page.getByRole('textbox', { name: 'Objective 1 minimum', exact: true }), max = page.getByRole('textbox', { name: 'Objective 1 maximum', exact: true });
  const firstValue = await page.locator('.objective-values tbody tr').first().locator('td button').first().boundingBox();
  if (process.env.WORKBENCH_SCREENSHOTS) { await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, 'objective-ranges-initial.png') }); }
  assert.ok(firstValue && firstValue.y + firstValue.height <= before.output!.y, `range controls and first values should be visible: ${JSON.stringify({ firstValue, output: before.output })}`);
  assert.equal(await min.getAttribute('placeholder'), '9007199254740993'); assert.equal(await max.getAttribute('placeholder'), '9007199254740995');
  await min.fill('9007199254740994'); assert.match(await page.locator('.objective-filter-counts').innerText(), /4 matching \/ 6 working/);
  await page.getByRole('textbox', { name: 'Objective 2 maximum', exact: true }).fill('9007199254740994'); assert.match(await page.locator('.objective-filter-counts').innerText(), /2 matching \/ 6 working/);
  await max.fill('9007199254740993'); assert.equal(await max.getAttribute('aria-invalid'), 'true'); assert.match(await page.locator('.objective-range-error').innerText(), /Minimum exceeds maximum/);
  assert.match(await page.locator('.objective-filter-counts').innerText(), /2 matching/); const oldInput = await max.elementHandle();
  const appended = raw.trim().split('\n')[0]!.replace(/900719925474099[3-5]/gu, '9007199254740996');
  const chooser = page.waitForEvent('filechooser'); await page.locator('#add-instances').click(); await (await chooser).setFiles({ name: 'more.data', mimeType: 'text/plain', buffer: Buffer.from(appended) }); await waitStatus(page, /Mixed analysis.*1 imported/);
  assert.equal(await max.inputValue(), '9007199254740993'); assert.equal(await max.getAttribute('aria-invalid'), 'true'); assert.equal(await max.getAttribute('placeholder'), '9007199254740996');
  assert.ok(await max.evaluate((input, old) => input === old, oldInput)); assert.match(await page.locator('.objective-filter-counts').innerText(), /2 matching \/ 7 working/);
  await max.fill(''); assert.equal(await max.getAttribute('aria-invalid'), 'false'); assert.equal(await min.inputValue(), '9007199254740994');
  await page.locator('[data-view="matrix"]').click(); assert.match(await page.locator('.matrix-counts').innerText(), /2 matching \/ 7 working/);
  assert.match(await page.locator('.matrix-objective-filters').innerText(), /2 objective ranges active/); await page.getByRole('combobox', { name: 'Choice for extra', exact: true }).selectOption('require');
  assert.match(await page.locator('.matrix-counts').innerText(), /1 matching/); await page.locator('[data-view="compare"]').click();
  assert.match(await page.locator('.comparison-counts').innerText(), /6 selected · 5 filtered out/);
  await page.locator('[data-view="objectives"]').click(); await page.locator('.objective-clear-ranges').click(); assert.match(await page.locator('.objective-filter-counts').innerText(), /[34] matching \/ 7 working/);
  assert.equal(await min.inputValue(), ''); await page.getByRole('textbox', { name: 'Objective 2 maximum', exact: true }).fill('9007199254740994');
  await open(page, 'different -> int = 2\n<< min different >>\n', 'Reference.cfr', true); await page.locator('#backend').selectOption('z3'); await page.locator('#run').click(); await waitStatus(page, /Complete Pareto front/); await page.locator('[data-view="objectives"]').click();
  assert.equal(await page.getByRole('textbox', { name: 'Objective 1 maximum', exact: true }).inputValue(), ''); assert.equal(await page.getByRole('textbox', { name: 'Objective 1 maximum', exact: true }).getAttribute('placeholder'), '2');
  await page.locator('[data-slot="draft"]').click(); assert.equal(await page.getByRole('textbox', { name: 'Objective 2 maximum', exact: true }).inputValue(), '9007199254740994');
  await page.locator('[data-view="matrix"]').click(); await page.locator('.matrix-reset').click(); assert.match(await page.locator('.matrix-counts').innerText(), /7 matching \/ 7 working/);
  await page.locator('[data-view="objectives"]').click(); assert.equal(await page.getByRole('textbox', { name: 'Objective 2 maximum', exact: true }).inputValue(), '');
  assert.deepEqual(await boxes(page), before); await anchors(page);
  if (process.env.WORKBENCH_SCREENSHOTS) { await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, 'objective-ranges.png') }); }
});
