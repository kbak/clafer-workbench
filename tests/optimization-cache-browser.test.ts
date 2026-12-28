import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startService } from "../server/http.ts";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { pageFor, open, edit, waitStatus, boxes, anchors, source } from "./browser-support.ts";
const native = new ClaferToolchain(installationFromRoot(process.env.CLAFER_TOOLCHAIN_ROOT!));
const model = 'n -> int = 9007199254740993\nextra ?\n<< max n >>\n';
async function working(page: Awaited<ReturnType<typeof pageFor>>['page']) { const event = page.waitForEvent('download'); await page.locator('.matrix-save').click(); const stream = await (await event).createReadStream(); const chunks: Buffer[] = []; for await (const chunk of stream!) chunks.push(chunk); return Buffer.concat(chunks).toString('utf8'); }
// [utest->req~optimization-cache~1]
test('opt-in native cache hits remain exact and visibly cached across Draft/Reference; bypass and changed source really rerun', async t => {
  let starts = 0; const local = await startService({ assets: path.resolve('dist'), client: {
    compile: native.compile.bind(native), solve: native.solve.bind(native), loadModel: native.loadModel.bind(native),
    async openSession(...args) { starts++; return native.openSession(...args); }
  } }); t.after(() => local.close());
  const { page } = await pageFor(t, { width: 1024, height: 720 }); await page.goto(local.origin); await page.locator('[data-tool="optimize"]').click(); await open(page, model, 'Model.cfr');
  await page.locator('#backend').selectOption('z3'); await page.locator('#scope').fill('1');
  assert.equal(await page.locator('#use-cache').isChecked(), false); await page.locator('#use-cache').check(); const before = await boxes(page);
  await page.locator('#run').click(); await waitStatus(page, /Fresh result · cache miss · Complete Pareto front/); assert.equal(starts, 1);
  const original = await working(page); assert.match(original, /9007199254740993/);
  // Exhaustion precedes native cleanup/cache publication. This control enables only after session closure.
  await page.waitForFunction(() => !(document.querySelector('#add-instances') as HTMLButtonElement).disabled);
  await page.locator('#run-details').click(); assert.match(await page.locator('#overlay-body').innerText(), /Fresh complete result stored/); await page.keyboard.press('Escape');
  await page.locator('#run').click(); await waitStatus(page, /Cached result · Complete Pareto front/); assert.equal(starts, 1); assert.equal(await working(page), original);
  assert.match(await page.locator('.output-log').innerText(), /Cached optimization.*original solver output/s);
  assert.match(await page.locator('.output-log').innerText(), /No solver was started/); assert.deepEqual(await boxes(page), before);
  await page.getByRole('button', { name: /^Inspect n, variant/ }).first().click(); assert.match(await page.locator('#overlay-body').innerText(), /Cached native result/); await page.keyboard.press('Escape');
  const chooser = page.waitForEvent('filechooser'); await page.locator('#add-instances').click(); await (await chooser).setFiles({ name: 'imported.data', mimeType: 'text/plain', buffer: Buffer.from(original) });
  await waitStatus(page, /Mixed analysis.*2 imported/);
  await page.locator('#run').click(); await waitStatus(page, /Cached result · Complete Pareto front.*2 retained/); assert.equal(starts, 1); assert.equal(await working(page), original, 'imported data must not alter the verified cache');
  await open(page, model, 'Model.cfr', true); await page.waitForFunction(() => document.querySelector('[data-slot="reference"]')?.getAttribute('aria-pressed') === 'true');
  await page.locator('#backend').selectOption('z3'); await page.locator('#scope').fill('1'); assert.equal(await page.locator('#use-cache').isChecked(), false); await page.locator('#use-cache').check();
  await page.locator('#run').click(); await waitStatus(page, /Cached result · Complete Pareto front/); assert.equal(starts, 1); assert.equal(await working(page), original);
  await page.locator('#run-details').click(); assert.match(await page.locator('#overlay-body').innerText(), /No solver was started for this cache hit/); await page.keyboard.press('Escape');
  await page.locator('[data-slot="draft"]').click(); assert.equal(await source(page), model); assert.equal(await working(page), original);
  await page.locator('#use-cache').uncheck(); await page.locator('#run').click(); await waitStatus(page, /^Complete Pareto front/); assert.equal(starts, 2);
  await page.locator('#use-cache').check(); await edit(page, model + 'Changed ?\n'); await page.locator('#run').click(); await waitStatus(page, /Fresh result · cache miss · Complete Pareto front.*4 retained/); assert.equal(starts, 3);
  await page.locator('#run-optimization').uncheck(); assert.equal(await page.locator('#use-cache').isDisabled(), true); await anchors(page);
});
