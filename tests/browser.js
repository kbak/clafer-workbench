const { chromium } = require("playwright");
const assert = require("node:assert/strict"),
  path = require("node:path");
(async () => {
  const browser = await chromium.launch({
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : {}),
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({
      viewport: { width: 1440, height: 960 },
    }),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.goto("file://" + path.resolve(__dirname, "../dist/index.html"));
    await page.waitForFunction(() => !!window.workbenchReview);
    const run = (fn) => page.evaluate(fn),
      click = (s) => page.locator(s).click();
    const idle = () => page.waitForFunction(() => !workbenchReview.state.job);
    // [utest->req~mock-visible-anchors~1]
    for (const [width, height] of [
      [1440, 960],
      [1024, 768],
    ]) {
      await page.setViewportSize({ width, height });
      const boxes = await page
        .locator(".cd-source,#cd-output-log")
        .evaluateAll((es) =>
          es.map((e) => ({
            top: e.getBoundingClientRect().top,
            bottom: e.getBoundingClientRect().bottom,
            height: e.getBoundingClientRect().height,
          })),
        );
      for (const b of boxes) {
        assert(b.height > 60);
        assert(b.top >= 0);
        assert(b.bottom <= height, JSON.stringify({ width, height, boxes }));
      }
    }
    await page.setViewportSize({ width: 1440, height: 960 });
    const before = await page.locator("#cd-ide").boundingBox();
    await run(() => workbenchReview.showOutcome("backend"));
    assert.equal((await page.locator("#cd-ide").boundingBox()).y, before.y);
    assert(await page.locator("#cd-output-log").isVisible());
    await click('[data-output="problems"]');
    assert(await page.locator("#cd-output-log").isVisible());
    assert(await page.locator("#cd-problems").isVisible());
    await page.locator("#cd-output-log").dispatchEvent("pointerdown");
    assert.equal(await run(() => workbenchReview.state.follow), false);

    // [utest->req~mock-document-target~1]
    await run(() => {
      workbenchReview.loadModel("bike");
      const editor = ace.edit(document.getElementById("cd-editor"));
      editor.navigateFileEnd();
      editor.insert("\n// Draft history");
      workbenchReview.loadModel("car", false);
    });
    await click('[data-source-tab="draft"]');
    assert(
      (await run(() => workbenchReview.currentSource())).endsWith(
        "// Draft history",
      ),
    );
    await run(() => ace.edit(document.getElementById("cd-editor")).undo());
    assert.equal(
      await run(() => workbenchReview.currentSource()),
      await run(() => workbenchReview.models.bike.source),
    );
    await run(() => {
      const editor = ace.edit(document.getElementById("cd-editor"));
      editor.setValue(workbenchReview.models.error.source, -1);
    });
    await click('[data-act="compile"]');
    await idle();
    assert(
      (await page.locator("#cd-output-log").innerText()).includes(
        "unknownFeature",
      ),
    );
    assert(await page.locator("#cd-output-log").isVisible());
    await click('[data-source-tab="reference"]');
    assert.equal(
      await run(() => workbenchReview.currentSource()),
      await run(() => workbenchReview.models.car.source),
    );
    await click('[data-source-tab="draft"]');
    assert(
      (await run(() => workbenchReview.currentSource())).includes(
        "unknownFeature",
      ),
    );

    // [utest->req~mock-session-isolation~1]
    await run(() => {
      workbenchReview.loadModel("bike");
      workbenchReview.state.runs.ide.scope = 7;
      workbenchReview.compile();
    });
    await click('[data-mode="config"]');
    await run(() => workbenchReview.loadModel("bumblebee"));
    const selectedLog = await run(() => {
      const node = document.querySelector("#cd-output-log").firstChild;
      const selection = document.getSelection();
      selection.setBaseAndExtent(node, 0, node, 8);
      return selection.toString();
    });
    await page.waitForTimeout(1600);
    assert.equal(
      await run(() => document.getSelection().toString()),
      selectedLog,
    );
    await click('[data-mode="ide"]');
    assert.equal(await run(() => workbenchReview.state.runs.ide.scope), 7);
    assert.equal(await run(() => workbenchReview.state.compiledKey), "bike");
    await click('[data-act="quit"]');
    const old = await run(() => workbenchReview.state.instance);
    await run(() => workbenchReview.nextInstance());
    assert.equal(await run(() => workbenchReview.state.instance), old);
    assert(await page.locator("#cd-next").isDisabled());
    await click("#cd-run");
    await idle();
    assert.equal(await run(() => workbenchReview.state.runs.ide.active), true);
    await click('[data-result-view="graph"]');
    const graph1 = await page
      .locator("#cd-solution-content iframe")
      .getAttribute("srcdoc");
    await click("#cd-next");
    const graph2 = await page
      .locator("#cd-solution-content iframe")
      .getAttribute("srcdoc");
    assert.notEqual(graph1, graph2);
    await page.locator("#cd-diff").uncheck();
    assert.notEqual(
      await page.locator("#cd-solution-content iframe").getAttribute("srcdoc"),
      graph2,
    );

    // [utest->req~mock-chart-semantics~1]
    await click('[data-mode="opt"]');
    for (const key of ["mobilephone_1", "mobilephone_3", "mobilephone_5"]) {
      await page.evaluate((k) => workbenchReview.loadModel(k), key);
      assert.equal(
        await page.locator("#cd-scatter .cd-dot").count(),
        await run(() => workbenchReview.matchingRows().length),
      );
      if (key === "mobilephone_1") {
        const single = await page.evaluateHandle(() => new DataTransfer());
        await single.evaluate((d) => d.setData("text/plain", "0"));
        await page
          .locator('[data-drop-axis="y"]')
          .dispatchEvent("drop", { dataTransfer: single });
        assert.deepEqual(
          await run(() => [
            workbenchReview.state.bindings.x,
            workbenchReview.state.bindings.y,
          ]),
          [-1, 0],
        );
      }
    }
    const data = await page.evaluateHandle(() => new DataTransfer());
    await data.evaluate((d) => d.setData("text/plain", "2"));
    await page
      .locator('[data-drop-axis="x"]')
      .dispatchEvent("drop", { dataTransfer: data });
    assert.equal(await run(() => workbenchReview.state.bindings.x), 2);
    const firstAxis = await page.locator('[data-axis-order="0"]').boundingBox();
    const lastAxis = await page.locator('[data-axis-order="4"]').boundingBox();
    await page.mouse.move(
      firstAxis.x + firstAxis.width / 2,
      firstAxis.y + firstAxis.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      lastAxis.x + lastAxis.width / 2,
      lastAxis.y + lastAxis.height / 2,
    );
    await page.mouse.up();
    assert.equal(await run(() => workbenchReview.state.axisOrder.at(-1)), 0);
    await run(() => {
      workbenchReview.state.runs.opt.selected = workbenchReview
        .allRows()
        .map((r) => r.id);
      workbenchReview.render();
    });
    assert.equal(
      await page.locator("#cd-spider polygon[data-line-select]").count(),
      await run(() => workbenchReview.allRows().length),
    );
    await run(() => workbenchReview.loadModel("performance"));
    assert.equal(await run(() => workbenchReview.allRows().length), 10000);
    assert.equal(await page.locator("#cd-scatter .cd-dot").count(), 10000);
    assert(
      (await page.locator("#cd-opt-matrix").innerText()).includes(
        "10000 matching",
      ),
    );
    await run(() => {
      const r = workbenchReview.state.runs.opt;
      r.distinct = true;
      r.colPage = 0;
      workbenchReview.render();
    });
    await run(() => {
      const b = workbenchReview.models.bike;
      workbenchReview.models.distinct = {
        ...b,
        source: b.source + "\n// Distinct pagination UI fixture",
        rows: Array.from({ length: 101 }, (_, i) => ({
          id: i + 1,
          values: { aBike: true, "aBike.total": i === 100 ? "2" : "1" },
          raw: "",
        })),
        fields: [
          { path: "aBike", name: "aBike", depth: 0, type: "clafer" },
          {
            path: "aBike.total",
            name: "total",
            parent: "aBike",
            depth: 1,
            numeric: true,
          },
        ],
        goals: [],
      };
      workbenchReview.loadModel("distinct");
      workbenchReview.state.runs.opt.distinct = true;
      workbenchReview.render();
    });
    assert.equal(
      await page
        .locator("#cd-opt-matrix tr")
        .filter({ has: page.locator('[data-field="aBike.total"]') })
        .getAttribute("class"),
      "",
    );
    assert.equal(
      await page
        .locator("#cd-opt-matrix tr")
        .filter({ has: page.locator('[data-field="aBike"]') })
        .getAttribute("class"),
      "cd-uniform",
    );

    // [utest->req~mock-exact-data~1]
    await run(() => workbenchReview.loadModel("exact"));
    const count = await run(() => workbenchReview.allRows().length);
    await run(() =>
      workbenchReview.appendData(
        workbenchReview.allRows()[0].raw + "=== Instance 2 Begin ===",
      ),
    );
    assert.equal(await run(() => workbenchReview.allRows().length), count);
    assert(
      (await page.locator("#cd-opt-matrix").innerText()).includes(
        "19.99 · 23.45",
      ),
    );
    await click('[data-mode="config"]');
    await run(() => workbenchReview.loadModel("temporalfeature"));
    assert.equal(await run(() => workbenchReview.allRows().length), 2);
    await click('[data-act="batch"]');
    await idle();
    assert(
      (await page.locator("#cd-config-matrix").innerText()).includes("Feature"),
    );
    await run(() => workbenchReview.loadModel("bumblebee"));
    assert.equal(
      await page.locator("#cd-temporal-controls").isVisible(),
      false,
    );
    // [utest->req~mock-visible-anchors~1]
    await page.setViewportSize({ width: 1024, height: 768 });
    await run(() => {
      workbenchReview.switchMode("opt");
      workbenchReview.loadModel("car");
    });
    const outputTop = (await page.locator("#cd-output-log").boundingBox()).y;
    await page.locator('[data-pane="comparison"]').scrollIntoViewIfNeeded();
    const comparison = await page
      .locator('[data-pane="comparison"]')
      .boundingBox();
    assert(comparison.y + comparison.height < outputTop);
    await click('[data-pane="comparison"]');
    assert.equal(
      (await page.locator("#cd-output-log").boundingBox()).y,
      outputTop,
    );
    assert.equal(errors.length, 0, errors.join("\n"));
    console.log("Browser parity regressions passed.");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
