import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdir } from "node:fs/promises";
import { startService } from "../server/http.ts";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { pageFor, open, edit, source, waitStatus, boxes, anchors } from "./browser-support.ts";

const model = 'x -> int\ny -> int\n[ x >= 0 && x <= 2 && y = x ]\nextra ?\n<< max x >>\n<< min y >>\n';
// [utest->req~optimization-session~1]
test('Optimize exposes full fronts, native objectives, optional overrides and stable source/output at laptop width', async t => {
  const { page } = await pageFor(t, { width: 1024, height: 720 }); await page.locator('[data-tool="optimize"]').click(); await open(page, model);
  assert.equal(await page.locator('#scope-override').isChecked(), true); assert.equal(await page.locator('#scope').inputValue(), '25');
  assert.equal(await page.locator('#integer-override').isChecked(), true); assert.equal(await page.locator('#maxint').inputValue(), '127');
  assert.equal(await page.locator('#limit').isVisible(), false); assert.equal(await page.locator('#run').innerText(), 'Optimize');
  assert.equal(await page.locator('#next').innerText(), 'Continue');
  await page.locator('#scope').fill(''); await page.locator('#run').click();
  await page.waitForFunction(() => document.querySelector('#notice')?.textContent?.includes('must be an integer'));
  assert.equal(await page.locator('#session-state').innerText(), 'No solver session loaded');
  await page.locator('#scope-override').uncheck(); assert.equal(await page.locator('#scope').isDisabled(), true);
  await page.locator('#scope-override').check(); assert.equal(await page.locator('#scope').isDisabled(), false); assert.equal(await page.locator('#scope').inputValue(), '25');
  await page.locator('#scope-override').uncheck(); await page.locator('#integer-override').uncheck();
  assert.equal(await page.locator('#scope').isDisabled(), true); assert.equal(await page.locator('#maxint').isDisabled(), true);
  await page.locator('#backend').selectOption('choco');
  assert.equal(await page.locator('#scope-override').isChecked(), false); assert.equal(await page.locator('#integer-override').isChecked(), false);
  const requests: any[] = []; page.on('request', r => { if (r.url().endsWith('/api/session/start')) requests.push(r.postDataJSON()); });
  const before = await boxes(page); await page.locator('#run').click(); await waitStatus(page, /Complete Pareto front within these bounds · 6 retained/);
  assert.equal(requests.length, 1); assert.equal(requests[0].settings.scope, undefined); assert.equal(requests[0].settings.maxInt, undefined);
  assert.match(await page.locator('#effective-bounds').innerText(), /Requested: scope native\/source · integer native\/source · Effective: choco/);
  // Exhaustion establishes the complete front before the native process has finished closing.
  await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#run')!.disabled);
  assert.equal(await page.locator('#run').isDisabled(), false); assert.equal(await page.locator('#next').isDisabled(), true);
  await page.locator('#scope-override').check(); await page.locator('#scope').fill('7'); await page.locator('#scope').blur();
  assert.match(await page.locator('#effective-bounds').innerText(), /Requested: scope native\/source · integer native\/source · Effective: choco/, 'next-run edits must not relabel a completed front');
  await page.locator('#scope-override').uncheck();
  assert.match(await page.locator('.matrix-counts').innerText(), /6 matching \/ 6 working · 6 retained/);
  assert.equal(await page.locator('.matrix-state').isVisible(), false); assert.deepEqual(await boxes(page), before);
  await page.locator('[data-view="objectives"]').click(); assert.equal(await page.locator('.objective-list li').count(), 2);
  assert.deepEqual(await page.locator('.objective-list h3').allTextContents(), ['Maximize', 'Minimize']);
  assert.match(await page.locator('.objective-list').innerText(), /max x/); assert.match(await page.locator('.objective-list').innerText(), /min y/);
  assert.deepEqual(await boxes(page), before); await page.locator('#run-details').click(); assert.deepEqual(await boxes(page), before); await page.keyboard.press('Escape');
  if (process.env.WORKBENCH_SCREENSHOTS) { await mkdir(process.env.WORKBENCH_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.WORKBENCH_SCREENSHOTS, 'optimization-objectives.png') }); }
  await page.locator('#backend').selectOption('z3'); assert.equal(await page.locator('#integer-override').isVisible(), false); assert.equal(await page.locator('#maxint').isVisible(), false);
  await page.locator('#scope-override').check(); await page.locator('#scope').fill('0'); await page.locator('#scope').blur();
  await page.locator('#backend').selectOption('choco'); assert.equal(await page.locator('#backend').inputValue(), 'choco'); assert.equal(await page.locator('#scope').inputValue(), '25');
  await page.locator('#backend').selectOption('z3');
  await open(page, 'Feature ?\n'); await page.locator('#run').click(); await waitStatus(page, /Complete feasible-instance search within these bounds · 2 retained/);
  await page.locator('[data-view="objectives"]').click(); assert.match(await page.locator('#results').innerText(), /no objectives/);
  await anchors(page);
});

// [utest->req~optimization-session~1]
test('Stop/Continue retains its captured front across edits, Compile, Draft/Reference and tool switches', async t => {
  const native = new ClaferToolchain(installationFromRoot(process.env.CLAFER_TOOLCHAIN_ROOT!));
  let starts = 0, release!: () => void, entered!: () => void; const held = new Promise<void>(r => { release = r; }), searching = new Promise<void>(r => { entered = r; }); t.after(() => release());
  const local = await startService({ assets: path.resolve('dist'), client: { compile: native.compile.bind(native), compileAll: native.compileAll.bind(native), solve: native.solve.bind(native),
    async openSession(...args) {
      starts++; const opened = await native.openSession(...args);
      if (starts === 1 && opened.session) { const command = opened.session.command.bind(opened.session); let first = true;
        opened.session.command = async text => { if (text === 'n' && first) { first = false; entered(); await held; } return command(text); };
      } return opened;
    }
  } }); t.after(() => local.close());
  const { page } = await pageFor(t); await page.goto(local.origin); await page.locator('[data-tool="optimize"]').click(); await open(page, model, 'Draft.cfr');
  await page.locator('#backend').selectOption('choco'); await page.locator('#scope').fill('1'); await page.locator('#run').click(); await searching;
  await page.locator('#stop').click(); release(); await waitStatus(page, /Partial Pareto front · Continue available · 2 retained/);
  assert.equal(await page.locator('#scope-override').isDisabled(), true); assert.equal(await page.locator('#scope').isDisabled(), true);
  await page.getByRole('combobox', { name: 'Choice for extra', exact: true }).selectOption('require');
  await edit(page, model + 'Edited ?\n'); await page.locator('#compile').click(); await waitStatus(page, /Compilation complete/);
  assert.equal(starts, 1, 'Compile must not replace the retained optimization');
  await page.locator('[data-view="matrix"]').click(); assert.match(await page.locator('#session-state').innerText(), /editor has newer edits.*Partial Pareto front/);
  await open(page, 'Reference ?\n', 'Reference.cfr', true); await page.locator('#run').click(); await waitStatus(page, /Complete feasible-instance search/);
  await page.locator('[data-tool="ide"]').click(); await page.locator('[data-tool="optimize"]').click(); await page.locator('[data-slot="draft"]').click();
  assert.equal(await source(page), model + 'Edited ?\n'); assert.equal(await page.getByRole('combobox', { name: 'Choice for extra', exact: true }).inputValue(), 'require');
  await page.locator('[data-view="objectives"]').click(); await page.locator('.objective-list summary').first().click();
  await page.locator('#next').click();
  await page.waitForFunction(() => document.querySelector('#session-state')?.textContent?.includes('Complete Pareto front within these bounds · 6 retained'));
  assert.equal(await page.locator('.objective-list details[open]').count(), 1, 'streaming preserves open objective details');
  await page.locator('[data-view="matrix"]').click();
  assert.match(await page.locator('.matrix-counts').innerText(), /3 matching \/ 6 working · 6 retained/);
  assert.equal(starts, 2); await page.locator('[data-slot="reference"]').click(); assert.match(await page.locator('.matrix-counts').innerText(), /2 matching \/ 2 working · 2 retained/);
  await anchors(page);
});
