import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import { readFile, mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { unzipSync, strFromU8 } from "fflate";
import { pageFor, source, edit, open, waitStatus, boxes, anchors, browser, service } from "./browser-support.ts";

async function solutionReady(page: Page, ordinal: number): Promise<void> {
  await page.waitForFunction(n => document.querySelector<HTMLInputElement>('.solution-index')?.value === String(n) && !document.querySelector<HTMLButtonElement>('.solution-text-download')?.disabled, ordinal);
}
async function solutionDownload(page: Page, type: 'text' | 'dot' | 'svg'): Promise<{ name: string; text: string }> {
  const pending = page.waitForEvent('download'); await page.locator(`.solution-${type}-download`).click(); const file = await pending;
  return { name: file.suggestedFilename(), text: await readFile((await file.path())!, 'utf8') };
}

// [utest->req~ide-views~1]
// [utest->req~solution-render~1]
test('IDE native views preserve Diff choice, exact downloads, retained selection and stable dock', async t => {
  const { page } = await pageFor(t, { width: 1440, height: 900 }, true);
  assert.equal(await page.locator('[data-view="text"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#solution-diff').isChecked(), true);
  await open(page, 'abstract Base\n  value -> int = 2\nItem : Base 2\nref -> Base\nA ?\nB ?\n', 'Views.cfr');
  await page.locator('#scope').fill('3'); await page.locator('#backend').selectOption('choco');
  await page.locator('#solution-diff').uncheck();
  let searches = 0, renderings = 0;
  page.on('request', request => { if (/\/api\/(?:session\/(?:start|action)|solve)$/.test(request.url())) searches++; if (request.url().endsWith('/api/solution-views')) renderings++; });
  const response = page.waitForResponse(r => r.url().endsWith('/api/solution-views'));
  await page.locator('#run').click(); await waitStatus(page, /Batch complete/); await solutionReady(page, 1);
  const events = (await (await response).text()).trim().split('\n').map(line => JSON.parse(line)), views = events.at(-1).value;
  assert.equal(await page.locator('.solution-text').textContent(), views.full.text);
  assert.match(views.full.text, /Item\$[0-9]/); assert.match(await page.locator('.output-log').innerText(), /"elements"/);
  assert.deepEqual(await solutionDownload(page, 'text'), { name: 'Views.instance.1.full.txt', text: views.full.text });
  const beforeSearches = searches, beforeRenderings = renderings;
  await page.locator('#solution-diff').check(); assert.equal(await page.locator('.solution-text').textContent(), views.diff.text);
  assert.deepEqual(await solutionDownload(page, 'dot'), { name: 'Views.instance.1.diff.dot', text: views.diff.dot });
  for (const size of [{ width: 1440, height: 900 }, { width: 1024, height: 720 }]) {
    await page.setViewportSize(size); const before = await boxes(page);
    await page.locator('[data-view="graph"]').click(); await page.locator('.solution-graph').waitFor();
    assert.equal(await page.locator('.solution-graph').getAttribute('sandbox'), '');
    assert.ok(await page.frameLocator('.solution-graph').locator('svg').count()); await anchors(page);
    assert.deepEqual((await boxes(page)).editor, before.editor); assert.deepEqual((await boxes(page)).output, before.output);
    if (process.env.WORKBENCH_SCREENSHOTS) { await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, `ide-graph-${size.width}.png`) }); }
    await page.locator('[data-view="text"]').click(); assert.equal(await page.locator('.solution-text').textContent(), views.diff.text);
  }
  assert.deepEqual(await solutionDownload(page, 'svg'), { name: 'Views.instance.1.diff.svg', text: views.diff.svg });
  assert.equal(searches, beforeSearches); assert.equal(renderings, beforeRenderings);
  await page.locator('#next').click(); await solutionReady(page, 2);
  await page.locator('.solution-previous').click(); await solutionReady(page, 1);
  assert.equal(await page.locator('.solution-follow').isChecked(), false);
  await page.locator('#next').click(); await page.waitForFunction(() => document.querySelector('.solution-total')?.textContent === '/ 3');
  assert.equal(await page.locator('.solution-index').inputValue(), '1'); assert.equal(await page.locator('.solution-text').textContent(), views.diff.text);
  await page.locator('.solution-follow').check(); await solutionReady(page, 3);
  await page.locator('.solution-index').fill('999'); await page.locator('.solution-index').press('Tab');
  assert.equal(await page.locator('.solution-index').inputValue(), '3'); assert.equal(await page.locator('.solution-next').isDisabled(), true);
  await page.locator('#quit').click(); await waitStatus(page, /closed/i); await solutionReady(page, 3);
  await page.locator('[data-view="solutions"]').click(); assert.equal(await page.locator('#results h3').count(), 3);
  assert.equal(await page.locator('.matrix-state').count(), 0);
});

// [utest->req~ide-views~1]
test('native temporal views and Draft/Reference preferences retain the captured source across edits and tools', async t => {
  const { page } = await pageFor(t, { width: 1440, height: 900 }, true);
  await open(page, '//# OPTIONS --tl=3\nMachine\n  xor mode\n    initial idle\n    active\n  [ mode.idle --> mode.active ]\n');
  await page.locator('#run').click(); await waitStatus(page, /Batch complete/); await solutionReady(page, 1);
  assert.match(await page.locator('.solution-text').innerText(), /State 1/);
  await page.locator('#solution-diff').uncheck(); const full = await page.locator('.solution-text').textContent();
  assert.match(full!, /Loop back to state/);
  const dot = await solutionDownload(page, 'dot'); assert.match(dot.text, /style=dashed, label="loop"/);
  await page.locator('[data-view="graph"]').click();
  await open(page, 'Reference\n', 'Reference.cfr', true);
  assert.equal(await page.locator('[data-view="text"]').getAttribute('aria-pressed'), 'true'); assert.equal(await page.locator('#solution-diff').isChecked(), true);
  await page.locator('#run').click(); await solutionReady(page, 1); assert.match(await page.locator('.solution-text').innerText(), /Reference/);
  await page.locator('[data-tool="configure"]').click();
  assert.equal(await page.locator('[data-view="text"]').isVisible(), false); assert.equal(await page.locator('#solution-diff').isVisible(), false);
  await page.locator('[data-tool="ide"]').click(); await page.locator('[data-slot="draft"]').click();
  assert.equal(await page.locator('[data-view="graph"]').getAttribute('aria-pressed'), 'true'); assert.equal(await page.locator('#solution-diff').isChecked(), false);
  await edit(page, 'Edited\n'); await page.waitForFunction(() => document.querySelector('#result-origin')?.textContent?.includes('newer edits'));
  await page.locator('[data-view="text"]').click(); assert.equal(await page.locator('.solution-text').textContent(), full);
  await anchors(page);
});

// [utest->req~ide-views~1]
test('cancelled or mismatched rendering cannot replace a captured solution and preview failure retains text/DOT', async t => {
  const { page } = await pageFor(t, { width: 1440, height: 900 }, true);
  await open(page, 'A ?\nB ?\n');
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let mode: 'hold' | 'mismatch' | 'preview-failure' | 'normal' = 'hold';
  await page.route('**/api/solution-views', async route => {
    const response = await route.fetch(), events = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
    if (events.at(-1).type !== 'result') { await route.fulfill({ response }); return; }
    const value = events.at(-1).value;
    if (mode === 'hold') await gate;
    else if (mode === 'mismatch') value.association.identity.revision++;
    else if (mode === 'preview-failure') { value.diff.svg = null; value.diff.previewError = 'Graph preview unavailable. DOT and text remain available.'; }
    await route.fulfill({ response, body: events.map(event => JSON.stringify(event)).join('\n') + '\n' });
  });
  await page.locator('#run').click(); await waitStatus(page, /Batch complete/);
  await page.locator('.solution-cancel').click(); release();
  assert.match(await page.locator('.solution-content').innerText(), /Rendering cancelled/);
  assert.equal(await page.locator('#next').isDisabled(), false);
  mode = 'mismatch'; await page.locator('.solution-retry').click();
  await page.waitForFunction(() => document.querySelector('.solution-content')?.textContent?.includes('does not match this captured solution'));
  assert.equal(await page.locator('.solution-text-download').isDisabled(), true);
  mode = 'preview-failure'; await page.locator('.solution-retry').click(); await solutionReady(page, 1);
  await page.locator('[data-view="graph"]').click();
  assert.match(await page.locator('.solution-content').innerText(), /Graph preview unavailable/);
  assert.match(await page.locator('.solution-text').innerText(), /digraph/);
  assert.equal(await page.locator('.solution-svg-download').isDisabled(), true);
  assert.match((await solutionDownload(page, 'dot')).text, /digraph/);
  await page.locator('[data-view="text"]').click(); assert.equal(await page.locator('.solution-text-download').isDisabled(), false);
  mode = 'normal'; await page.locator('#next').click(); await solutionReady(page, 2); await anchors(page);
});

// [utest->req~temporal-dock~1]
// [utest->req~temporal-controls~1]
test('temporal dock targets the active trace, preserves retained bounds and keeps source/output stationary', async t => {
  const { page } = await pageFor(t, { width: 1440, height: 900 }, true);
  const text = '//# OPTIONS --tl=3\nfinal Feature ?\nMachine\n  xor mode\n    initial idle\n    active\n  [ mode.idle --> mode.active ]\nFlag ?\n';
  await open(page, text); await page.locator('#backend').selectOption('alloy');
  const before = await boxes(page);
  await page.locator('#run').click(); await waitStatus(page, /Batch complete/); await solutionReady(page, 1);
  assert.equal(await page.locator('.trace-length').inputValue(), '3'); assert.match(await page.locator('.trace-status').innerText(), /Active trace 1 · states 0–/);
  assert.match(await page.locator('.solution-context').innerText(), /max trace length 3/); assert.deepEqual(await boxes(page), before);
  await page.locator('.trace-state').fill('1'); await page.locator('.trace-fork').click(); await solutionReady(page, 2);
  await page.locator('.solution-previous').click(); await solutionReady(page, 1);
  assert.equal(await page.locator('.trace-fork').isDisabled(), true); assert.equal(await page.locator('.trace-config').isDisabled(), true);
  assert.match(await page.locator('.trace-status').innerText(), /active trace 2/);
  await page.locator('.trace-active').click(); await solutionReady(page, 2);
  assert.equal(await page.locator('.solution-follow').isChecked(), false);
  await page.locator('.trace-config').click(); await solutionReady(page, 3);
  assert.equal(await page.locator('.solution-follow').isChecked(), true);
  const retained = await page.locator('.solution-text').textContent();
  await page.locator('.trace-length').fill('0'); assert.equal(await page.locator('.trace-set').isDisabled(), true);
  await page.locator('.trace-length').fill('2'); await page.locator('.trace-set').click();
  await page.waitForFunction(() => document.querySelector('.trace-status')?.textContent?.includes('current maximum 2'));
  assert.equal(await page.locator('.trace-fork').isDisabled(), true); assert.equal(await page.locator('.trace-config').isDisabled(), true);
  assert.match(await page.locator('.trace-status').innerText(), /Use Next/);
  assert.match(await page.locator('.solution-context').innerText(), /max trace length 3/); assert.equal(await page.locator('.solution-text').textContent(), retained);
  await page.locator('#next').click(); await solutionReady(page, 4);
  assert.match(await page.locator('.solution-context').innerText(), /bounds 1 · max trace length 2/);
  await page.locator('.solution-previous').click(); await solutionReady(page, 3);
  assert.equal(await page.locator('.trace-config').isDisabled(), true); assert.match(await page.locator('.solution-context').innerText(), /max trace length 3/);
  assert.deepEqual(await boxes(page), before); await anchors(page);
  await open(page, '//# OPTIONS --tl=1\nfinal Reference\n[ G some Reference ]\n', 'Reference.cfr', true); await page.locator('#run').click(); await solutionReady(page, 1);
  assert.equal(await page.locator('.solution-temporal').isVisible(), false);
  await page.locator('[data-slot="draft"]').click(); await solutionReady(page, 3);
  assert.equal(await page.locator('.trace-length').inputValue(), '2'); assert.equal(await page.locator('.trace-config').isDisabled(), true);
  await page.locator('.trace-active').click(); await solutionReady(page, 4);
  await edit(page, text + '// edited\n');
  const revision = /revision ([0-9]+)/.exec(await page.locator('#source-state').innerText())![1];
  await page.locator('#compile').click();
  await page.waitForFunction(revision => (document.querySelector('#session-state')?.textContent ?? '').includes(`Loaded revision ${revision}`) && /Batch complete/.test(document.querySelector('#session-state')?.textContent ?? ''), revision, { timeout: 30_000 });
  await solutionReady(page, 1); assert.equal(await page.locator('.trace-length').inputValue(), '2');
  assert.match(await page.locator('.solution-context').innerText(), /max trace length 2/); assert.deepEqual(await boxes(page), before);
  if (process.env.WORKBENCH_SCREENSHOTS) { await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, 'temporal-dock.png') }); }
});

// [utest->req~temporal-dock~1]
test('startup trace bounds can recover an empty temporal search and no-alternative messages keep their meaning', async t => {
  const { page } = await pageFor(t, { width: 1024, height: 720 }, true);
  await open(page, '//# OPTIONS --tl=3\nMachine\n  xor mode\n    initial idle\n    active\n  [ mode.idle --> mode.active ]\n');
  await page.locator('#backend').selectOption('z3'); const before = await boxes(page);
  await page.locator('#settings').click(); await page.locator('#startup-trace-length').fill('1'); await page.locator('#apply-settings').click();
  await page.locator('#run').click(); await waitStatus(page, /No feasible instance within these bounds/);
  assert.equal(await page.locator('.trace-length').inputValue(), '1'); assert.equal(await page.locator('.trace-fork').isVisible(), false);
  await page.locator('.trace-length').fill('2'); await page.locator('.trace-set').click();
  await page.waitForFunction(() => document.querySelector('.trace-status')?.textContent?.includes('current maximum 2'));
  await page.locator('#next').click(); await solutionReady(page, 1); assert.match(await page.locator('.trace-status').innerText(), /states 0–1/);
  assert.deepEqual(await boxes(page), before); await anchors(page);
  await page.locator('#quit').click(); await waitStatus(page, /closed/i);
  await open(page, '//# OPTIONS --tl=1\nA\n[ G some A ]\n'); await page.locator('#backend').selectOption('z3');
  await page.locator('#settings').click(); await page.locator('#startup-trace-length').fill(''); await page.locator('#apply-settings').click();
  await page.locator('#run').click(); await solutionReady(page, 1); await page.locator('.trace-fork').click();
  await waitStatus(page, /No alternative trace for this fork/);
  await page.locator('.trace-config').click(); await waitStatus(page, /No other configuration within these bounds/);
  await page.locator('#next').click(); await waitStatus(page, /Search exhausted within these bounds/);
  assert.equal(await page.locator('.solution-total').innerText(), '/ 1'); await anchors(page);
});

// [utest->req~session-reload~1]
// [utest->req~temporal-dock~1]
test('IDE Reload preserves scopes without compiling dirty edits, Enter submits inline bounds, and Settings preserves default scope inference', async t => {
  const { page } = await pageFor(t, { width: 1024, height: 720 }, true);
  await open(page, 'Item ?\n');
  await page.locator('#settings').click();
  assert.equal(await page.locator('#scope-strategy').inputValue(), '');
  await page.locator('#apply-settings').click();
  await page.locator('#backend').selectOption('choco');
  await page.locator('#run').click(); await solutionReady(page, 1);
  // Enter submits inline #scope control.
  await page.locator('#scope').fill('2');
  await page.locator('#scope').press('Enter');
  await page.waitForFunction(() => document.querySelector('#effective-bounds')?.textContent?.includes('scope 2'));
  // Introduce a broken uncommitted edit; manual IDE Reload keeps the loaded revision and preserved scope 2.
  await edit(page, 'Item\n  [ broken_uncommitted ]\n');
  await page.locator('#reload-model').click();
  await page.waitForFunction(() => document.querySelector('#session-state')?.textContent?.includes('editor has newer edits') && document.querySelector('#effective-bounds')?.textContent?.includes('scope 2') && !document.querySelector<HTMLButtonElement>('#next')?.disabled, undefined, { timeout: 30_000 });
  await solutionReady(page, 1);
  await anchors(page);
});
