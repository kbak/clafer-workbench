import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdir } from "node:fs/promises";
import { startService } from "../server/http.ts";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { pageFor, open, edit, source, waitStatus, boxes, anchors } from "./browser-support.ts";
import type { Page } from "playwright";

const model = 'Product\n  feature ?\n  cost -> int\n  [ cost >= 1 && cost <= 2 ]\n';
async function run(page: Page, reference = false) {
  await open(page, model, reference ? 'Reference.cfr' : 'Draft.cfr', reference);
  await page.locator('#backend').selectOption('choco'); await page.locator('#run').click(); await waitStatus(page, /Search exhausted/);
}
async function filters(page: Page) {
  await page.getByRole('combobox', { name: 'Choice for Product/feature', exact: true }).selectOption('require');
  await page.getByRole('button', { name: 'Value filter for Product/cost', exact: true }).click();
  await page.locator('[name="min"]').fill('2'); await page.getByRole('button', { name: 'Apply filter', exact: true }).click(); await page.keyboard.press('Escape');
  await page.locator('.matrix-remove').click();
  assert.match(await page.locator('.matrix-counts').innerText(), /0 matching \/ 3 working · 4 retained/);
}
async function reloadReady(page: Page) {
  await page.waitForFunction(() => document.querySelector('#session-state')?.textContent?.includes('Reloaded · Get instances') && !document.querySelector<HTMLButtonElement>('#next')?.disabled);
}
// [utest->req~configuration-reset~1]
test('Reload uses loaded source while editor is newer, resets generation/choices/removals, keeps value filters and exact source/output geometry', async t => {
  const { page } = await pageFor(t, { width: 1024, height: 720 }); await page.locator('[data-tool="configure"]').click();
  await run(page); await filters(page);
  await page.locator('#scope').fill('3'); await page.locator('#set-scope').click();
  await page.waitForFunction(() => document.querySelector('#effective-bounds')?.textContent?.includes('scope 3'));
  await page.locator('.matrix-search').fill('cost'); await page.locator('.matrix-distinct').click();
  const changed = model + 'Unsaved ?\n'; await edit(page, changed);
  const before = await boxes(page); const requests: any[] = [];
  page.on('request', r => { if (r.url().endsWith('/api/session/start')) requests.push(r.postDataJSON()); });
  await page.locator('#reload-model').click(); await reloadReady(page);
  assert.equal(requests.length, 1); assert.equal(requests[0].source.files['Draft.cfr'], model);
  assert.match(await page.locator('#session-state').innerText(), /editor has newer edits/);
  assert.equal(await source(page), changed); assert.equal(await page.locator('.matrix-search').inputValue(), '');
  assert.equal(await page.locator('.matrix-distinct').getAttribute('aria-pressed'), 'false');
  assert.match(await page.locator('.matrix-counts').innerText(), /0 matching \/ 0 working · 0 retained/);
  assert.equal(await page.locator('.matrix-undo').isDisabled(), true);
  assert.equal(await page.getByRole('combobox', { name: 'Choice for Product/feature', exact: true }).inputValue(), 'any');
  assert.match(await page.locator('.matrix-filters').innerText(), /Product\/cost: 2…/);
  assert.match(await page.locator('.matrix-reload').innerText(), /1 value filters kept; 0 omitted/);
  assert.match(await page.locator('#effective-bounds').innerText(), /scope 3/);
  assert.match(await page.locator('.output-log').innerText(), /Reload \(includes provisional startup output\)/);
  assert.deepEqual(await boxes(page), before);
  if (process.env.WORKBENCH_SCREENSHOTS) { await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, 'configure-reset.png') }); }
  await page.getByRole('button', { name: 'Filter transfer details', exact: true }).click();
  assert.match(await page.locator('#overlay-body').innerText(), /Kept: Product\/cost/); assert.deepEqual(await boxes(page), before); await page.keyboard.press('Escape');
  await page.locator('#next').click(); await waitStatus(page, /Search exhausted/);
  assert.match(await page.locator('.matrix-counts').innerText(), /2 matching \/ 4 working · 4 retained/);
  assert.equal(await source(page), changed); assert.deepEqual(await boxes(page), before); await anchors(page);
});

// [utest->req~configuration-reset~1]
test('Compile reloads edited source, reports incompatible value filters, and preserves compatible filters across a background Reference reload', async t => {
  const { page } = await pageFor(t); await page.locator('[data-tool="configure"]').click();
  await run(page); await filters(page);
  await run(page, true); await filters(page);
  const reference = 'Product\n  feature ?\n  cost -> int\n  [ cost >= 1 && cost <= 3 ]\n';
  await edit(page, reference);
  const committed = page.waitForResponse(async r => r.url().endsWith('/api/session/poll') && (await r.json().catch(() => null))?.snapshot?.reload?.status === 'committed', { timeout: 30_000 });
  await page.locator('#compile').click();
  await page.locator('[data-slot="draft"]').click();
  assert.match(await page.locator('.matrix-counts').innerText(), /0 matching \/ 3 working · 4 retained/);
  await committed;
  await page.locator('[data-view="solutions"]').click();
  await page.locator('[data-slot="reference"]').click(); await reloadReady(page);
  await page.locator('[data-view="matrix"]').click();
  assert.match(await page.locator('.matrix-filters').innerText(), /Product\/cost: 2…/);
  await page.locator('#next').click(); await waitStatus(page, /Search exhausted/);
  assert.match(await page.locator('.matrix-counts').innerText(), /4 matching \/ 6 working · 6 retained/);
  await edit(page, 'Product\n  feature ?\n  cost -> string\n  [ cost = "value" ]\n');
  await page.locator('#compile').click(); await reloadReady(page);
  assert.equal(await page.locator('.matrix-filters').innerText(), '');
  assert.match(await page.locator('.matrix-reload').innerText(), /0 value filters kept; 1 omitted/);
  await page.getByRole('button', { name: 'Filter transfer details', exact: true }).click();
  assert.match(await page.locator('#overlay-body').innerText(), /Omitted: Product\/cost.*type changed/); await page.keyboard.press('Escape');
  await page.locator('[data-slot="draft"]').click(); await page.locator('[data-view="matrix"]').click();
  assert.match(await page.locator('.matrix-counts').innerText(), /0 matching \/ 3 working · 4 retained/);
  assert.equal(await page.getByRole('combobox', { name: 'Choice for Product/feature', exact: true }).inputValue(), 'require');
  await anchors(page);
});

// [utest->req~configuration-reset~1]
test('cancelled or failed reload leaves the original configurations, choices, removals and filters usable', async t => {
  const native = new ClaferToolchain(installationFromRoot(process.env.CLAFER_TOOLCHAIN_ROOT!));
  let starts = 0, release!: () => void; const held = new Promise<void>(r => { release = r; }); t.after(() => release());
  const local = await startService({ assets: path.resolve('dist'), client: { compile: native.compile.bind(native), compileAll: native.compileAll.bind(native), solve: native.solve.bind(native),
    async openSession(...args) {
      starts++;
      if (starts === 2) await held;
      if (starts === 3) throw new Error('Fixture restoration unavailable');
      return native.openSession(...args);
    }
  } }); t.after(() => local.close());
  const { page } = await pageFor(t); await page.goto(local.origin); await page.locator('[data-tool="configure"]').click();
  await run(page); await filters(page); const before = await boxes(page);
  await page.locator('#reload-model').click();
  await page.waitForFunction(() => document.querySelector('#stop')?.textContent === 'Cancel reload' && !document.querySelector<HTMLButtonElement>('#stop')?.disabled);
  assert.match(await page.locator('.matrix-counts').innerText(), /0 matching \/ 3 working · 4 retained/);
  assert.equal(await page.locator('#next').isDisabled(), true);
  await page.locator('#stop').click(); release();
  await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#reload-model')?.disabled);
  assert.equal(await page.getByRole('combobox', { name: 'Choice for Product/feature', exact: true }).inputValue(), 'require');
  assert.match(await page.locator('.matrix-counts').innerText(), /0 matching \/ 3 working · 4 retained/);
  assert.equal(await page.locator('.matrix-undo').isDisabled(), false);
  await page.locator('#reload-model').click();
  await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#reload-model')?.disabled);
  await page.locator('#run-details').click(); assert.match(await page.locator('#overlay-body').innerText(), /Fixture restoration unavailable/); await page.keyboard.press('Escape');
  assert.match(await page.locator('.matrix-counts').innerText(), /0 matching \/ 3 working · 4 retained/);
  await page.locator('.matrix-undo').click(); assert.match(await page.locator('.matrix-counts').innerText(), /1 matching \/ 4 working · 4 retained/);
  assert.match(await page.locator('#run-state').innerText(), /Reload not applied · previous results retained/);
  await page.locator('#next').click();
  await page.waitForFunction(() => document.querySelector('#session-state')?.textContent?.includes('Search exhausted') && !document.querySelector<HTMLButtonElement>('#next')?.disabled);
  assert.match(await page.locator('.matrix-counts').innerText(), /1 matching \/ 4 working · 4 retained/);
  assert.deepEqual(await boxes(page), before); await anchors(page);
});
