import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startService } from "../server/http.ts";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { pageFor, edit, source, boxes, anchors } from "./browser-support.ts";

const native = new ClaferToolchain(installationFromRoot(process.env.CLAFER_TOOLCHAIN_ROOT!));

// [utest->req~catalogues-routes~1]
test("browser switches per-tool catalogues, loads Reference without losing Draft, compiles copied Examples import, and loads Optimize PT2000 dataset", async t => {
  const { page } = await pageFor(t, { width: 1280, height: 780 });
  const before = await boxes(page);

  // IDE catalogue has 11 entries (+ placeholder = 12).
  assert.equal(await page.locator("#example-select option").count(), 12);
  await page.locator("#example-select").selectOption("simplePerson.cfr");
  await page.locator("#copy-example-import").click();
  await page.waitForFunction(() => document.querySelector("#notice")?.textContent?.includes("//# OPTIONS --import=Examples/simplePerson.cfr"));

  // Preserve an edited Draft by loading an example into Reference via the confirmation dialog.
  await edit(page, "//# OPTIONS --import=Examples/simplePerson.cfr\nExtraNote ?\n");
  await page.locator("#load-example").click();
  await page.locator("#confirm").waitFor({ state: "visible" });
  await page.locator("#confirm-alternate").click();
  await page.waitForFunction(() => document.querySelector('[data-slot="reference"]')?.getAttribute("aria-pressed") === "true");
  assert.equal(await page.locator("#filename").innerText(), "simplePerson.cfr");

  // Return to Draft and compile the copied //# OPTIONS --import=Examples/simplePerson.cfr natively.
  await page.locator('[data-slot="draft"]').click();
  assert.match(await source(page), /--import=Examples\/simplePerson\.cfr/);
  await page.locator("#compile").click();
  await page.waitForFunction(() => document.querySelector("#run-state")?.textContent?.includes("Compilation complete"));

  // Configure has its own 6-example catalogue; Optimize has 14 entries including PT1 datasets.
  await page.locator('[data-tool="configure"]').click();
  assert.equal(await page.locator("#example-select option").count(), 7);
  await page.locator('[data-tool="optimize"]').click();
  assert.equal(await page.locator("#example-select option").count(), 15);

  // Selecting PT1 2000 Instances disables Import directive (dataset, not a .cfr import) and loads pt.cfr + 2000 instances without starting a solver.
  await page.locator("#example-select").selectOption("pt2000.data");
  assert.equal(await page.locator("#copy-example-import").isDisabled(), true);
  assert.equal(await page.locator("#copy-example-url").isEnabled(), true);
  await page.locator("#load-example").click();
  await page.waitForFunction(() => document.querySelector(".matrix-counts")?.textContent?.includes("2000 matching / 2000 working · 2000 retained"), undefined, { timeout: 30_000 });
  assert.equal(await page.locator("#filename").innerText(), "pt.cfr");
  assert.match(await page.locator("#session-state").innerText(), /2000 imported/);

  const after = await boxes(page);
  assert.deepEqual(after.editor, before.editor);
  assert.deepEqual(after.output, before.output);
  await anchors(page);
});

// [utest->req~catalogues-routes~1]
// [utest->req~deployment-rollout~1]
test("legacy base-prefixed routes and Wiki ?claferFileURL handoffs open the intended tool without overwriting edited drafts", async t => {
  const wikiModel = "WikiVehicle\n  cost -> int = 5\n<< min WikiVehicle.cost >>\n";
  const local = await startService({
    assets: path.resolve("dist"),
    basePath: "/clafer",
    client: {
      compile: native.compile.bind(native),
      compileAll: native.compileAll.bind(native),
      solve: native.solve.bind(native),
      loadModel: native.loadModel.bind(native),
      openSession: native.openSession.bind(native),
      verifyInstallation: native.verifyInstallation.bind(native),
      async loadSourceUrl(url) {
        if (url === "https://wiki.example.org/clafer/Vehicle.cfr") {
          return { title: "Vehicle.cfr", entry: "Vehicle.cfr", files: { "Vehicle.cfr": wikiModel }, importBase: url };
        }
        return native.loadSourceUrl(url);
      },
    },
  });
  t.after(() => local.close());

  const { page } = await pageFor(t, { width: 1024, height: 720 });
  // Open legacy ClaferWiki handoff route under deployment prefix /clafer/moo/?claferFileURL=...
  await page.goto(`${local.origin}/clafer/moo/?claferFileURL=${encodeURIComponent("https://wiki.example.org/clafer/Vehicle.cfr")}`);
  await page.waitForFunction(() => document.querySelector('[data-tool="optimize"]')?.getAttribute("aria-pressed") === "true");
  await page.waitForFunction(() => document.querySelector("#filename")?.textContent === "Vehicle.cfr");
  assert.equal(await source(page), wikiModel);
  assert.match(await page.locator("#notice").innerText(), /Opened linked model Vehicle\.cfr/);

  // Header version badge enriches its tooltip from /clafer/api/version with verified 0.7.0 toolchain metadata.
  await page.waitForFunction(() => (document.querySelector(".version")?.getAttribute("title") ?? "").includes("Workbench"));
  const badgeTitle = await page.locator(".version").getAttribute("title");
  assert.match(badgeTitle ?? "", /Workbench /);
  assert.match(badgeTitle ?? "", /v0\.7\.0/);
  assert.match(badgeTitle ?? "", /rev /);

  // Copy URL under /clafer base path retains the deployment prefix.
  await page.locator("#example-select").selectOption("Car4D.cfr");
  await page.locator("#copy-example-url").click();
  await page.waitForFunction(() => document.querySelector("#notice")?.textContent?.includes("/clafer/moo/Examples/Car4D.cfr"));

  // Legacy /ClaferConfigurator route with bundled same-origin claferFileURL opens Configure with ACC.cfr.
  await page.goto(`${local.origin}/clafer/ClaferConfigurator/?claferFileURL=${encodeURIComponent(`${local.origin}/clafer/config/Examples/ACC.cfr`)}`);
  await page.waitForFunction(() => document.querySelector('[data-tool="configure"]')?.getAttribute("aria-pressed") === "true");
  await page.waitForFunction(() => document.querySelector("#filename")?.textContent === "ACC.cfr");
  assert.match(await source(page), /ACC/);
  // Loading a bundled PT2000 dataset preserves the user's Run optimization choice for subsequent .cfr models.
  await page.locator('[data-tool="optimize"]').click();
  await page.locator('#example-select').selectOption('pt2000.data');
  await page.locator('#load-example').click();
  await page.waitForFunction(() => document.querySelector('#notice')?.textContent?.includes('appended 2000 instances'));
  assert.equal(await page.locator('#run-optimization').isChecked(), true);
  await page.locator('#example-select').selectOption('Car4D.cfr');
  await page.locator('#load-example').click();
  await page.waitForFunction(() => (document.querySelector('#confirm') as HTMLDialogElement).open || document.querySelector('#filename')?.textContent === 'Car4D.cfr');
  if (await page.locator('#confirm').evaluate(node => (node as HTMLDialogElement).open)) await page.locator('#confirm-accept').click();
  await page.waitForFunction(() => document.querySelector('#filename')?.textContent === 'Car4D.cfr');
  assert.equal(await page.locator('#run-optimization').isChecked(), true);
  assert.equal(await page.locator('#run').innerText(), 'Optimize');

  // Malformed ?claferFileURL= shows an error notice without an unhandled page error.
  const pageErrors: string[] = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  await page.goto(`${local.origin}/clafer/ide/?claferFileURL=${encodeURIComponent('http://[::1')}`);
  await page.waitForFunction(() => document.querySelector('#notice')?.textContent?.includes('invalid URL'));
  assert.deepEqual(pageErrors, []);
  await anchors(page);
});
