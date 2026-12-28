import { test } from "node:test";
import assert from "node:assert/strict";
import { CATALOGUES, catalogueFor, exampleImportDirective, exampleUrl, findExample } from "../src/compat/catalogues.ts";
import { isWorkbenchPagePath, normalizeBasePath, parseExamplePath, resolveEntryRoute, stripBasePath } from "../src/compat/routes.ts";
import { readExampleFile } from "../server/examples.ts";

// [utest->req~catalogues-routes~1]
test("tool catalogues preserve exact upstream entries, distinct per-tool files, URL encoding and import directives", async () => {
  assert.equal(catalogueFor("ide").length, 11);
  assert.equal(catalogueFor("configure").length, 6);
  assert.equal(catalogueFor("optimize").length, 14);
  assert.equal(CATALOGUES.optimize.filter(e => e.kind === "dataset").length, 4);

  // Every bundled catalogue entry exists on disk and reads non-empty UTF-8 text (including gzipped PT datasets).
  for (const tool of ["ide", "configure", "optimize"] as const) {
    for (const entry of catalogueFor(tool)) {
      const loaded = await readExampleFile(tool, entry.file);
      assert.ok(loaded, `Missing bundled example ${tool}/${entry.file}`);
      assert.ok(loaded.text.length > 0);
      if (entry.kind === "dataset") {
        assert.match(loaded.text, /^=== Instance 1 Begin ===/m);
        assert.equal(entry.pairedModel, "pt.cfr");
        assert.throws(() => exampleImportDirective(tool, entry.file), /Only \.cfr/);
      } else {
        assert.equal(exampleImportDirective(tool, entry.file), `//# OPTIONS --import=Examples/${entry.file}`);
      }
    }
  }

  // Distinct tool-specific contents for identically named Bike.cfr and BikeReal.cfr.
  const ideBike = await readExampleFile("ide", "Bike.cfr");
  const cfgBike = await readExampleFile("configure", "Bike.cfr");
  const optBike = await readExampleFile("optimize", "Bike.cfr");
  assert.notEqual(ideBike!.text, cfgBike!.text);
  assert.notEqual(cfgBike!.text, optBike!.text);
  assert.notEqual(ideBike!.text, optBike!.text);
  const ideBikeReal = await readExampleFile("ide", "BikeReal.cfr");
  const optBikeReal = await readExampleFile("optimize", "BikeReal.cfr");
  assert.notEqual(ideBikeReal!.text, optBikeReal!.text);

  // Deployment-prefix-aware example URLs preserve special characters and tool scoping.
  assert.equal(exampleUrl("https://clafer.example", "", "configure", "Phone(SPLC).cfr"), "https://clafer.example/config/Examples/Phone(SPLC).cfr");
  assert.equal(exampleUrl("https://clafer.example", "/workbench", "optimize", "pt10000.data"), "https://clafer.example/workbench/moo/Examples/pt10000.data");
  assert.equal(findExample(null, "../package.json"), null);
  assert.equal(findExample("ide", "nonexistent.cfr"), null);
});

// [utest->req~catalogues-routes~1]
test("legacy route aliases, deployment base paths, Examples paths and Wiki claferFileURL resolve consistently", () => {
  assert.equal(normalizeBasePath(""), "");
  assert.equal(normalizeBasePath("/"), "");
  assert.equal(normalizeBasePath("/clafer/"), "/clafer");
  assert.throws(() => normalizeBasePath("/clafer/../etc"), /Invalid deployment base path/);
  assert.equal(stripBasePath("/clafer/moo/", "/clafer"), "/moo/");
  assert.equal(stripBasePath("/other/moo/", "/clafer"), null);

  for (const [pathname, expectedTool] of [
    ["/ide", "ide"],
    ["/ide/", "ide"],
    ["/ClaferIDE/", "ide"],
    ["/config", "configure"],
    ["/ClaferConfigurator/", "configure"],
    ["/moo/", "optimize"],
    ["/ClaferMooVisualizer", "optimize"],
  ] as const) {
    assert.deepEqual(isWorkbenchPagePath(pathname), { tool: expectedTool, isLegacyAlias: true });
    assert.deepEqual(isWorkbenchPagePath(`/suite${pathname}`, "/suite"), { tool: expectedTool, isLegacyAlias: true });
  }
  assert.deepEqual(isWorkbenchPagePath("/suite/", "/suite"), { tool: null, isLegacyAlias: false });
  assert.equal(isWorkbenchPagePath("/unknown/"), null);
  for (const alias of ["constructor", "__proto__", "Constructor", "__PROTO__", "toString", "valueOf"]) {
    assert.equal(isWorkbenchPagePath(`/${alias}`), null);
    assert.equal(isWorkbenchPagePath(`/suite/${alias}/`, "/suite"), null);
    assert.equal(resolveEntryRoute(`/${alias}`, "", "").tool, null);
    assert.equal(parseExamplePath(`/${alias}/Examples/Bike.cfr`), null);
    assert.equal(parseExamplePath(`/Examples/${alias}/Bike.cfr`), null);
  }

  // Wiki handoff route with deployment prefix and claferFileURL query parameter.
  const wiki = resolveEntryRoute("/suite/moo/", "?claferFileURL=https%3A%2F%2Fwiki.example%2Fclafer%2FCar.cfr", "", "/suite");
  assert.equal(wiki.tool, "optimize");
  assert.equal(wiki.isLegacyAlias, true);
  assert.equal(wiki.claferFileURL, "https://wiki.example/clafer/Car.cfr");

  // Direct root with hash route selects the hash tool and slot.
  const hashed = resolveEntryRoute("/", "", "#/configure/reference");
  assert.equal(hashed.tool, "configure");
  assert.equal(hashed.slot, "reference");
  assert.equal(hashed.isLegacyAlias, false);

  // Examples path resolution supports tool-scoped, explicit-tool and legacy direct forms.
  assert.deepEqual(parseExamplePath("/suite/config/Examples/Phone(SPLC).cfr", "/suite"), { tool: "configure", file: "Phone(SPLC).cfr" });
  assert.deepEqual(parseExamplePath("/Examples/optimize/Bike.cfr"), { tool: "optimize", file: "Bike.cfr" });
  assert.deepEqual(parseExamplePath("/Examples/simplePerson.cfr"), { tool: null, file: "simplePerson.cfr" });
  assert.equal(parseExamplePath("/Examples/../../etc/passwd"), null);
});
