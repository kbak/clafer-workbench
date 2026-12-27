import { test } from "node:test";
import assert from "node:assert/strict";
import { pageFor, open, waitStatus, boxes, anchors } from "./browser-support.ts";

// [utest->req~search-limits~1]
test('Z3 time settings distinguish native defaults, captured runs and next-run changes without shifting source/output', async t => {
  const { page } = await pageFor(t, { width: 1024, height: 720 }); await page.locator('[data-tool="optimize"]').click();
  await open(page, 'n -> int = 1\n<< max n >>\n'); await page.locator('#scope').fill('1');
  await page.locator('#settings').click(); assert.equal(await page.locator('#z3-time-settings').isVisible(), false); await page.keyboard.press('Escape');
  await page.locator('#backend').selectOption('z3'); const before = await boxes(page);
  const requests: any[] = []; page.on('request', r => { if (r.url().endsWith('/api/session/start')) requests.push(r.postDataJSON()); });
  await page.locator('#settings').click(); assert.equal(await page.locator('#z3-time-settings').isVisible(), true);
  assert.equal(await page.locator('#solver-timeout').inputValue(), ''); assert.equal(await page.locator('#encoding-timeout').inputValue(), '');
  assert.match(await page.locator('#z3-time-settings').innerText(), /10,000 ms per solver check/);
  await page.locator('#solver-timeout').fill('0'); await page.locator('#apply-settings').click();
  assert.equal(await page.locator('#apply-settings').isVisible(), true);
  await page.locator('#solver-timeout').click(); await page.keyboard.press('Control+a'); await page.keyboard.type('1e'); await page.locator('#apply-settings').click();
  assert.equal(await page.locator('#apply-settings').isVisible(), true, 'unparseable number input must not clear overrides silently');
  await page.locator('#solver-timeout').fill('30000'); await page.locator('#encoding-timeout').fill('10000'); await page.locator('#apply-settings').click();
  assert.deepEqual(await boxes(page), before); await page.locator('#run').click(); await waitStatus(page, /Complete Pareto front/);
  assert.equal(requests[0].settings.solverTimeoutMs, 30000); assert.equal(requests[0].settings.encodingTimeoutMs, 10000);
  await page.locator('#settings').click(); await page.locator('#solver-timeout').fill(''); await page.locator('#encoding-timeout').fill(''); await page.locator('#apply-settings').click();
  await page.locator('#run-details').click(); assert.match(await page.locator('#overlay-body').innerText(), /Requested time per solver check: 30000 ms/); assert.match(await page.locator('#overlay-body').innerText(), /Requested encoding time limit: 10000 ms/); await page.keyboard.press('Escape');
  await page.locator('#run').click(); await waitStatus(page, /Complete Pareto front/);
  assert.equal(requests[1].settings.solverTimeoutMs, undefined); assert.equal(requests[1].settings.encodingTimeoutMs, undefined);
  assert.deepEqual(await boxes(page), before); await anchors(page);
});

// [utest->req~search-limits~1]
test('native encoding failure exposes the relevant recovery control and retains raw diagnostic and visible source/output', async t => {
  const { page } = await pageFor(t, { width: 1024, height: 720 }); await page.locator('[data-tool="optimize"]').click();
  const text = 'Root\n' + Array.from({ length: 120 }, (_, i) => `  f${i} ?`).join('\n') + '\n<< max #Root.f0 >>\n';
  await open(page, text); await page.locator('#backend').selectOption('z3'); await page.locator('#scope').fill('1');
  await page.locator('#settings').click(); await page.locator('#encoding-timeout').fill('1'); await page.locator('#apply-settings').click(); const before = await boxes(page);
  await page.locator('#run').click(); await waitStatus(page, /Incomplete.*Z3 encoding time limit reached/);
  assert.deepEqual(await boxes(page), before); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 1024);
  assert.equal(await page.locator('#next').isDisabled(), true); assert.match(await page.locator('.output-log').innerText(), /encoding timeout reached before solver search/);
  await page.locator('#run-details').click(); assert.match(await page.locator('#overlay-body').innerText(), /Native diagnostic:.*encoding timeout/);
  assert.deepEqual(await boxes(page), before); await page.keyboard.press('Escape'); await anchors(page);
});
