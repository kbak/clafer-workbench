import { before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import path from "node:path";
import { startService } from "../server/http.ts";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";

const rawPages = new WeakSet<Page>();
export let browser: Browser, service: Awaited<ReturnType<typeof startService>>;
before(async () => { browser = await chromium.launch({ headless: true }); });
// Disconnected tabs retain leases intentionally; independent cases must not share their session capacity.
beforeEach(async () => {
  const root = process.env.CLAFER_TOOLCHAIN_ROOT;
  if (!root) throw new Error("Browser checks require the pinned native toolchain");
  service = await startService({ client: new ClaferToolchain(installationFromRoot(root)), assets: path.resolve("dist") });
});
afterEach(async () => { await service?.close(); });
after(async () => { await browser?.close(); });
export async function pageFor(t: { after: (fn: () => Promise<void>) => void }, viewport = { width: 1440, height: 900 }, nativeViews = false): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ viewport });
  const errors: string[] = [];
  await context.addInitScript(() => { if (window === window.top) localStorage.setItem("clafer.welcome", "off"); });
  const page = await context.newPage(); page.on("pageerror", error => errors.push(error.message));
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  await page.goto(service.origin); await page.locator(".ace_text-input").waitFor({ state: "attached" });
  if (!nativeViews) { rawPages.add(page); await page.locator('[data-view="solutions"]').click(); }
  return { page, context };
}
export async function source(page: Page): Promise<string> { return page.evaluate(() => (window as any).ace.edit("editor").getValue()); }
export async function edit(page: Page, text: string): Promise<void> {
  await page.locator("#editor").click();
  await page.waitForFunction(() => document.activeElement === document.querySelector("#editor .ace_text-input"), undefined, { timeout: 5000 });
  await page.keyboard.press("Control+a"); await page.keyboard.insertText(text);
  await page.waitForFunction(expected => (window as any).ace.edit("editor").getValue() === expected, text, { timeout: 5000 });
}
export async function open(page: Page, text: string, name = "Test.cfr", reference = false): Promise<void> {
  const activeSlot = await page.locator('[data-slot="reference"]').getAttribute("aria-pressed") === "true" ? "reference" : "draft";
  const wantSlot = reference ? "reference" : "draft";
  const expectConfirm = (await source(page)).length > 0 || activeSlot === "reference";
  const chooser = page.waitForEvent("filechooser"); await page.locator("#open-source").click();
  await (await chooser).setFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  if (expectConfirm) {
    await page.locator("#confirm").waitFor({ state: "visible" });
    await page.locator(wantSlot === activeSlot ? "#confirm-accept" : "#confirm-alternate").click();
  } else {
    await page.waitForFunction(({ expected, slot }) =>
      (document.querySelector("#confirm") as HTMLDialogElement).open ||
      (document.querySelector(`[data-slot="${slot}"]`)?.getAttribute("aria-pressed") === "true" && (window as any).ace.edit("editor").getValue() === expected),
      { expected: text, slot: wantSlot });
    if (await page.locator("#confirm").isVisible()) {
      await page.locator(wantSlot === activeSlot ? "#confirm-accept" : "#confirm-alternate").click();
    }
  }
  await page.waitForFunction(({ expected, slot }) =>
    !(document.querySelector("#confirm") as HTMLDialogElement).open &&
    document.querySelector(`[data-slot="${slot}"]`)?.getAttribute("aria-pressed") === "true" &&
    (window as any).ace.edit("editor").getValue() === expected,
    { expected: text, slot: wantSlot });
  if (rawPages.has(page) && await page.locator('[data-tool="ide"]').getAttribute("aria-pressed") === "true") await page.locator('[data-view="solutions"]').click();
}
export async function waitStatus(page: Page, pattern: RegExp): Promise<void> {
  try { await page.waitForFunction(({ source, flags }) => new RegExp(source, flags).test(document.querySelector("#run-state")!.textContent!), { source: pattern.source, flags: pattern.flags }, { timeout: 30_000 }); }
  catch (error) { throw new Error(`Expected ${pattern}; displayed: ${await page.locator("#run-state").innerText()}\n${(await page.locator(".output-log").innerText()).slice(-2000)}`, { cause: error }); }
}
export async function boxes(page: Page) {
  return { editor: await page.locator("#editor").boundingBox(), output: await page.locator(".output").boundingBox(), results: await page.locator("#results").boundingBox() };
}
export async function anchors(page: Page): Promise<void> {
  const size = page.viewportSize()!, b = await boxes(page);
  for (const box of [b.editor, b.output]) {
    assert.ok(box && box.width >= 250 && box.height >= 80);
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width + 1 && box.y + box.height <= size.height + 1);
  }
}
