import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdir } from "node:fs/promises";
import type { Page } from "playwright";
import { startService } from "../server/http.ts";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { pageFor, open, edit, source, waitStatus, boxes, anchors } from "./browser-support.ts";
const native = new ClaferToolchain(installationFromRoot(process.env.CLAFER_TOOLCHAIN_ROOT!));
const model = 'n -> int\n[ n = 9007199254740992 || n = 9007199254740993 ]\ncaption -> string = "byte-marker"\nextra ?\n';
async function records() { const result = await native.solve({ documentId: 'saved', revision: 0, entry: 'Model.cfr', files: { 'Model.cfr': model } }, { tool: 'ide', backend: 'z3', scope: 1, limit: 5 }); assert.equal(result.records.length, 4); return result.records.map(r => r.json).join('\n'); }
async function load(page: Page, reference = false) {
  await open(page, model, reference ? 'Reference.cfr' : 'Model.cfr', reference);
  await page.waitForFunction(({ name, slot }) => document.querySelector('#filename')?.textContent === name && document.querySelector(`[data-slot="${slot}"]`)?.getAttribute('aria-pressed') === 'true', { name: reference ? 'Reference.cfr' : 'Model.cfr', slot: reference ? 'reference' : 'draft' });
  await page.locator('#run-optimization').uncheck(); await page.locator('#run').click(); await waitStatus(page, /Model loaded · no solver run/);
}
async function append(page: Page, name: string, text: string | Buffer) { const chooser = page.waitForEvent('filechooser'); await page.locator('#add-instances').click(); await (await chooser).setFiles({ name, mimeType: 'text/plain', buffer: typeof text === 'string' ? Buffer.from(text) : text }); }
async function working(page: Page) { const pending = page.waitForEvent('download'); await page.locator('.matrix-save').click(); const stream = await (await pending).createReadStream(); const chunks: Buffer[] = []; for await (const chunk of stream!) chunks.push(chunk); return Buffer.concat(chunks).toString('utf8').trimEnd(); }
// [utest->req~model-data~1]
test('model-only load and repeated saved-data appends preserve exact values, filters, source/output and honest provenance', async t => {
  const data = await records(), { page } = await pageFor(t, { width: 1024, height: 720 }); const requests: string[] = [];
  page.on('request', r => { if (r.url().includes('/api/')) requests.push(new URL(r.url()).pathname); });
  await page.locator('[data-tool="optimize"]').click(); await load(page);
  assert.equal(await page.locator('#run').innerText(), 'Load model'); assert.equal(await page.locator('#backend').isDisabled(), true);
  assert.equal(requests.includes('/api/solve'), false); assert.equal(requests.includes('/api/session/start'), false);
  assert.match(await page.locator('.matrix-counts').innerText(), /0 matching \/ 0 working · 0 retained/);
  const before = await boxes(page); await append(page, 'first.data', data);
  await page.waitForFunction(() => document.querySelector('.matrix-counts')?.textContent?.includes('4 retained'));
  await page.getByRole('combobox', { name: 'Choice for extra', exact: true }).selectOption('require');
  await edit(page, model + 'Unsaved ?\n'); await append(page, 'second.data', data);
  await page.waitForFunction(() => document.querySelector('.matrix-counts')?.textContent?.includes('8 retained'));
  assert.match(await page.locator('.matrix-counts').innerText(), /4 matching \/ 8 working · 8 retained/);
  assert.equal(await source(page), model + 'Unsaved ?\n'); assert.equal(await working(page), data + '\n' + data);
  assert.match(await page.locator('#session-state').innerText(), /editor has newer edits.*8 imported.*not verified/);
  await page.getByRole('button', { name: /^Inspect n, variant/ }).first().click();
  assert.match(await page.locator('#overlay-body').innerText(), /first.data.*imported; feasibility and optimality not verified/);
  assert.match(await page.locator('#overlay-body').innerText(), /900719925474099[23]/); assert.deepEqual(await boxes(page), before); await page.keyboard.press('Escape');
  await append(page, 'truncated.data', data + '\n{"elements":[');
  await page.waitForFunction(() => document.querySelector('#notice')?.textContent?.includes('Incomplete saved instance'));
  assert.match(await page.locator('.matrix-counts').innerText(), /4 matching \/ 8 working · 8 retained/); assert.equal(await working(page), data + '\n' + data);
  const invalidUtf8 = Buffer.from(data), marker = invalidUtf8.indexOf('byte-marker'); assert.ok(marker >= 0); invalidUtf8[marker] = 255;
  await append(page, 'invalid-encoding.data', invalidUtf8);
  await page.waitForFunction(() => document.querySelector('#notice')?.textContent?.includes('valid UTF-8'));
  assert.equal(await working(page), data + '\n' + data);
  assert.deepEqual(await boxes(page), before); await anchors(page);
  if (process.env.WORKBENCH_SCREENSHOTS) { await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, 'saved-model-analysis.png') }); }
  await page.locator('#run-details').click(); assert.match(await page.locator('#overlay-body').innerText(), /Load model.*no solver run/s); assert.match(await page.locator('#overlay-body').innerText(), /second.data: 4 imported/); await page.keyboard.press('Escape');
});
// [utest->req~model-data~1]
test('delayed files target captured Reference and reject a replaced analysis without affecting Draft', async t => {
  const data = await records(), { page } = await pageFor(t); await page.locator('[data-tool="optimize"]').click(); await load(page); await append(page, 'draft.data', data);
  await page.waitForFunction(() => document.querySelector('.matrix-counts')?.textContent?.includes('4 retained'));
  await load(page, true);
  await page.evaluate(() => { const original = File.prototype.arrayBuffer; File.prototype.arrayBuffer = async function() { if (this.name.startsWith('delayed')) await new Promise<void>(resolve => { (window as any).releaseData = resolve; }); return original.call(this); }; });
  await append(page, 'delayed-reference.data', data); await page.locator('[data-slot="draft"]').click();
  await page.evaluate(() => (window as any).releaseData());
  await page.waitForFunction(() => document.querySelector('#notice')?.textContent?.includes('Optimize reference: added 4'));
  assert.match(await page.locator('.matrix-counts').innerText(), /4 retained/);
  await page.locator('[data-slot="reference"]').click(); assert.match(await page.locator('.matrix-counts').innerText(), /4 retained/);
  await append(page, 'delayed-stale.data', data); await open(page, 'Replacement ?\n', 'Replacement.cfr', true);
  assert.equal(await page.locator('#run-optimization').isChecked(), false, 'model-only choice survives replacing this slot');
  await page.locator('#run').click(); await waitStatus(page, /Model loaded · no solver run/);
  await page.evaluate(() => (window as any).releaseData());
  await page.waitForFunction(() => document.querySelector('#notice')?.textContent?.includes('no longer available'));
  assert.match(await page.locator('.matrix-counts').innerText(), /0 retained/); assert.equal(await source(page), 'Replacement ?\n');
  await page.locator('[data-slot="draft"]').click(); assert.match(await page.locator('.matrix-counts').innerText(), /4 retained/); await anchors(page);
});
// [utest->req~model-data~1]
test('adding data to a completed native front preserves every original record but labels the mixed analysis unverified', async t => {
  const { page } = await pageFor(t); await page.locator('[data-tool="optimize"]').click();
  await open(page, 'n -> int = 1\nextra ?\n<< max n >>\n'); await page.locator('#scope').fill('1');
  await page.locator('#run').click(); await waitStatus(page, /Complete Pareto front.*2 retained/);
  const original = await working(page); await append(page, 'same-front.data', original);
  await page.waitForFunction(() => document.querySelector('.matrix-counts')?.textContent?.includes('4 retained'));
  assert.match(await page.locator('#run-state').innerText(), /Mixed analysis.*2 solver records.*2 imported.*not a certified front/);
  assert.equal(await working(page), original + '\n' + original);
  await page.locator('[data-view="solutions"]').click(); assert.equal(await page.locator('#results h3').count(), 4);
  assert.match(await page.locator('#results h3').nth(2).innerText(), /imported from same-front.data.*not solver-verified/);
  await page.locator('[data-view="objectives"]').click(); assert.match(await page.locator('#results').innerText(), /Mixed analysis/); assert.equal(await page.locator('.objective-list li').count(), 1); await anchors(page);
});

// [utest->req~model-data~1]
test('cancelled or invalid model-only replacement leaves the prior analysis and filters usable', async t => {
  const data = await records(); let attempts = 0, release!: () => void; const held = new Promise<void>(r => { release = r; }); t.after(() => release());
  const local = await startService({ assets: path.resolve('dist'), client: { compile: native.compile.bind(native), compileAll: native.compileAll.bind(native), solve: native.solve.bind(native),
    async loadModel(...args) { attempts++; if (attempts === 2) await held; return native.loadModel(...args); }
  } }); t.after(() => local.close());
  const { page } = await pageFor(t, { width: 1024, height: 720 }); await page.goto(local.origin); await page.locator('[data-tool="optimize"]').click(); await load(page);
  await append(page, 'saved.data', data); await page.waitForFunction(() => document.querySelector('.matrix-counts')?.textContent?.includes('4 retained'));
  await page.getByRole('combobox', { name: 'Choice for extra', exact: true }).selectOption('require'); const before = await boxes(page);
  await edit(page, model + 'Edited ?\n'); await page.locator('#run').click(); await waitStatus(page, /Loading model without solving/);
  assert.match(await page.locator('.matrix-counts').innerText(), /2 matching \/ 4 working · 4 retained/);
  await page.locator('#cancel').click(); release(); await waitStatus(page, /Model loading cancelled.*previous analysis retained/s);
  assert.equal(await page.getByRole('combobox', { name: 'Choice for extra', exact: true }).inputValue(), 'require'); assert.equal(await working(page), data);
  await edit(page, 'Wrong -> missingType\n'); await page.locator('#run').click(); await waitStatus(page, /Model loading failed.*previous analysis retained/s);
  assert.match(await page.locator('.matrix-counts').innerText(), /2 matching \/ 4 working · 4 retained/); assert.equal(await working(page), data);
  assert.deepEqual(await boxes(page), before); await anchors(page);
});
