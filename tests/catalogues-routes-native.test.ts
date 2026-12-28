import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { startService } from "../server/http.ts";
import { readExampleFile } from "../server/examples.ts";
import { exampleImportDirective, exampleUrl } from "../src/compat/catalogues.ts";
import { ResultDataset } from "../src/results/store.ts";
import { savedData } from "../src/results/saved-data.ts";
import type { SourceDocument } from "../src/toolchain/contract.ts";

const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Catalogues native tests require the pinned native toolchain");
const toolchain = new ClaferToolchain(installationFromRoot(root));
const source = (entry: string, text: string): SourceDocument => ({
  documentId: "cat-native",
  revision: 1,
  entry,
  files: { [entry]: text },
});

// [utest->req~catalogues-routes~1]
test("copied //# OPTIONS --import=Examples/<file> compiles natively for the active tool without overwriting user files", async () => {
  // IDE's Bike.cfr uses decimal types (Alloy export unavailable => partial status, primary JSON artifact succeeds).
  const directive = exampleImportDirective("ide", "Bike.cfr");
  assert.equal(directive, "//# OPTIONS --import=Examples/Bike.cfr");
  const compiled = await toolchain.compileAll(source("UseBike.cfr", `${directive}\nExtra ?\n`), { tool: "ide" });
  assert.ok(compiled.status === "complete" || compiled.status === "partial", compiled.imports.stderr);
  assert.ok(compiled.outputs.find(o => o.format === "json")?.artifact, "Primary JSON IR must succeed");
  assert.ok(compiled.closure?.files.some(f => f.id === "Examples/Bike.cfr"));

  // Configure's Bike.cfr has distinct contents from IDE's Bike.cfr; tool context picks Configure's version.
  const cfgCompiled = await toolchain.compileAll(source("UseCfgBike.cfr", `${exampleImportDirective("configure", "Bike.cfr")}\n`), { tool: "configure" });
  assert.ok(cfgCompiled.status === "complete" || cfgCompiled.status === "partial", cfgCompiled.imports.stderr);
  assert.ok(cfgCompiled.outputs.find(o => o.format === "json")?.artifact);
  const ideEntry = compiled.closure!.files.find(f => f.id === "Examples/Bike.cfr")!;
  const cfgEntry = cfgCompiled.closure!.files.find(f => f.id === "Examples/Bike.cfr")!;
  assert.notEqual(ideEntry.text, cfgEntry.text);

  // User-supplied Examples/simplePerson.cfr takes precedence over the bundled example.
  const custom = await toolchain.compileAll({
    documentId: "cat-override",
    revision: 1,
    entry: "Main.cfr",
    files: {
      "Main.cfr": "//# OPTIONS --import=Examples/simplePerson.cfr\nChild : CustomMarker\n",
      "Examples/simplePerson.cfr": "abstract CustomMarker\n",
    },
  }, { tool: "ide" });
  assert.equal(custom.status, "complete", custom.imports.stderr);
  assert.ok(custom.closure!.files.find(f => f.id === "Examples/simplePerson.cfr")!.text.includes("CustomMarker"));
});

// [utest->req~catalogues-routes~1]
test("bundled pt.cfr and real upstream pt2000.data load natively via model-only capture without starting a solver", async () => {
  const ptModel = await readExampleFile("optimize", "pt.cfr");
  const pt2000 = await readExampleFile("optimize", "pt2000.data");
  assert.ok(ptModel && pt2000);
  const loaded = await toolchain.loadModel(source("pt.cfr", ptModel.text), { tool: "optimize" });
  assert.equal(loaded.status, "loaded", loaded.message ?? "");
  assert.ok(loaded.closure && loaded.declarations && loaded.declarations.error === null);

  const association = { identity: loaded.identity, closureDigest: loaded.closure.digest };
  const dataset = new ResultDataset(association, loaded.declarations);
  const records = savedData(pt2000.text, dataset.schema);
  assert.equal(records.length, 2000);
  dataset.append(association, records);
  assert.equal(dataset.records.length, 2000);
});

// [utest->req~catalogues-routes~1]
test("HTTP service serves base-prefixed legacy aliases, tool-specific Examples and same-origin example load-url while blocking private URLs", async t => {
  const service = await startService({ client: toolchain, assets: path.resolve("dist"), basePath: "/clafer" });
  t.after(() => service.close());

  for (const alias of ["/clafer/", "/clafer/ide/", "/clafer/ClaferIDE", "/clafer/config/", "/clafer/ClaferConfigurator/", "/clafer/moo/", "/clafer/ClaferMooVisualizer"]) {
    const res = await fetch(`${service.origin}${alias}`);
    assert.equal(res.status, 200, alias);
    const html = await res.text();
    assert.ok(html.includes('<meta name="workbench-base" content="/clafer">'), alias);
    assert.ok(html.includes('src="/clafer/assets/main.js"'), alias);
  }
  assert.equal((await fetch(`${service.origin}/ide/`)).status, 404, "Outside configured basePath must 404");
  for (const alias of ["constructor", "__proto__", "Constructor", "__PROTO__"]) {
    assert.equal((await fetch(`${service.baseUrl}/${alias}`)).status, 404);
    assert.equal((await fetch(`${service.baseUrl}/${alias}/Examples/Bike.cfr`)).status, 404);
    assert.equal((await fetch(`${service.baseUrl}/Examples/${alias}/Bike.cfr`)).status, 404);
  }

  const url = exampleUrl(service.origin, "/clafer", "configure", "Phone(SPLC).cfr");
  const exRes = await fetch(url);
  assert.equal(exRes.status, 200);
  assert.ok((await exRes.text()).length > 50);

  // load-url resolves bundled same-origin example URLs directly, and rejects arbitrary non-catalogue loopback URLs.
  const headers = { "Content-Type": "application/json", "X-Workbench-Session": crypto.randomUUID() };
  const okUrl = await fetch(`${service.baseUrl}/api/load-url`, {
    method: "POST",
    headers,
    body: JSON.stringify({ requestId: crypto.randomUUID(), url }),
  });
  assert.equal(okUrl.status, 200);
  const lines = (await okUrl.text()).trim().split("\n").map(line => JSON.parse(line));
  const result = lines.find(event => event.type === "result");
  assert.equal(result.value.entry, "Phone(SPLC).cfr");

  const blockedUrl = await fetch(`${service.baseUrl}/api/load-url`, {
    method: "POST",
    headers,
    body: JSON.stringify({ requestId: crypto.randomUUID(), url: `${service.origin}/clafer/THIRD_PARTY_NOTICES.txt` }),
  });
  const blockedLines = (await blockedUrl.text()).trim().split("\n").map(line => JSON.parse(line));
  assert.ok(blockedLines.some(event => event.type === "error"), "Non-catalogue loopback URL must still be rejected");
});
