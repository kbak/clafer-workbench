(async () => {
  "use strict";
  let renderingSuspended = false;
  const app = document.getElementById("clafer-compact-dock-review");
  const packed = Uint8Array.from(
    atob(document.getElementById("cd-fixture-data").textContent.trim()),
    (c) => c.charCodeAt(0),
  );
  const fixtures = JSON.parse(
      await new Response(
        new Blob([packed])
          .stream()
          .pipeThrough(new DecompressionStream("gzip")),
      ).text(),
    ),
    models = fixtures.models;
  const C = globalThis.WorkbenchCore;
  const $ = (s) => app.querySelector(s),
    $$ = (s) => Array.from(app.querySelectorAll(s));
  const esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const norm = (s) => s.replace(/\r/g, "").trim();
  const writtenStates = new Set();
  let editor = null,
    settingEditor = false,
    jobTimer = null,
    toastTimer = null,
    returnFocus = null,
    folded = false;
  const st = {
    mode: "ide",
    key: "bike",
    source: models.bike.source,
    draft: null,
    sourceTab: "draft",
    compiled: models.bike.source,
    compiledKey: "bike",
    revision: 1,
    runRevision: 1,
    resultView: "text",
    format: "html",
    trace: 0,
    traceState: -1,
    instance: 0,
    diff: true,
    checked: false,
    checkLine: "",
    batch: 10,
    output: "output",
    follow: true,
    logs: [
      "Design review · recorded examples; no compiler or solver is connected.",
      "Loaded Bike.cfr. Recorded Choco results are available in all three workspaces.",
    ],
    problems: [],
    job: null,
    notice: "",
    sourceWidth: 34,
    outputHeight: 180,
    height: 760,
    connected: true,
    runs: {},
    scopes: {},
    inference: "simple",
    pendingFile: "model",
    named: {},
    lastRemoved: [],
    axisOrder: [],
    scale: "minmax",
    bindings: { x: 0, y: 1, color: -1, size: -1 },
    cache: false,
    optimize: true,
    scopeOverride: true,
    intOverride: true,
    hover: null,
    loadedWithoutRun: false,
  };
  function newRun(mode) {
    return {
      backend: "auto",
      scope: 1,
      maxint: 127,
      active: true,
      generated: mode === "config" ? 10 : Infinity,
      selected: mode === "opt" ? [3, 5] : [],
      filters: {},
      ranges: {},
      valueFilters: {},
      removed: [],
      collapsed: [],
      search: "",
      distinct: false,
      qualities: true,
      sort: null,
      rowPage: 0,
      colPage: 0,
      extra: [],
      imported: false,
      complete: false,
      baseCleared: false,
    };
  }
  for (const mode of ["ide", "config", "opt"]) st.runs[mode] = newRun(mode);
  const run = () => st.runs[st.mode],
    model = () =>
      Object.values(models).find(
        (m) => norm(m.source) === norm(currentSource()),
      ) || models[st.key],
    resultModel = () => models[st.compiledKey] || model();
  const isDirty = () => norm(currentSource()) !== norm(st.compiled);
  function persist() {
    const small = {
      mode: st.mode,
      key: st.key,
      sourceWidth: st.sourceWidth,
      outputHeight: st.outputHeight,
      diff: st.diff,
      showWelcome: !!st.showWelcome,
    };
    writtenStates.add(JSON.stringify(small));
    if (writtenStates.size > 20)
      writtenStates.delete(writtenStates.values().next().value);
    window.openai
      ?.setWidgetState?.({
        modelContent: {
          baseline: "Compact dock",
          mode: st.mode,
          example: st.key,
          selectedVariants: run().selected,
          sourceVisible: true,
          outputVisible: true,
        },
        privateContent: small,
      })
      ?.catch(async () => {});
  }
  function restore(x) {
    const p = x?.privateContent;
    if (!p) return;
    if (p.mode in st.runs) st.mode = p.mode;
    if (p.key in models && p.key !== st.key) {
      st.key = p.key;
      st.compiledKey = p.key;
      st.source = models[p.key].source;
      st.compiled = st.source;
    }
    if (typeof p.diff === "boolean") st.diff = p.diff;
    if (typeof p.showWelcome === "boolean") st.showWelcome = p.showWelcome;
    if (Number.isFinite(p.sourceWidth))
      st.sourceWidth = Math.max(27, Math.min(48, p.sourceWidth));
    if (Number.isFinite(p.outputHeight))
      st.outputHeight = Math.max(125, Math.min(360, p.outputHeight));
  }
  restore(window.openai?.widgetState);
  $("#cd-example").innerHTML = Object.entries(models)
    .map(([k, m]) => '<option value="' + k + '">' + esc(m.label) + "</option>")
    .join("");
  function currentSource() {
    return C.target(st);
  }
  function initEditor() {
    if (editor || !window.ace) return;
    try {
      ace.config.set(
        "basePath",
        "https://cdnjs.cloudflare.com/ajax/libs/ace/1.36.5/",
      );
      editor = ace.edit($("#cd-editor"));
      editor.setOptions({
        fontSize: 12,
        showPrintMargin: false,
        tabSize: 4,
        useSoftTabs: true,
        wrap: false,
        scrollPastEnd: 0.1,
        highlightActiveLine: true,
      });
      const TextMode = ace.require("ace/mode/text").Mode,
        TextRules = ace.require(
          "ace/mode/text_highlight_rules",
        ).TextHighlightRules,
        Range = ace.require("ace/range").Range;
      function Rules() {
        this.$rules = {
          start: [
            { token: "comment", regex: "//.*$" },
            {
              token: "keyword",
              regex:
                "\\b(?:abstract|final|initial|xor|some|no|one|lone|assert|min|max|sum|integer|decimal|real|double|string|if|then|else|always|eventually|initially|must|follow)\\b",
            },
            { token: "constant.numeric", regex: "\\b[0-9]+(?:\\.[0-9]+)?\\b" },
            { token: "string", regex: '"[^"\\n]*"' },
          ],
        };
        this.normalizeRules();
      }
      Rules.prototype = Object.create(TextRules.prototype);
      const mode = new TextMode();
      mode.HighlightRules = Rules;
      mode.$id = "ace/mode/clafer";
      mode.foldingRules = {
        getFoldWidget(session, style, row) {
          let a = session.getLine(row),
            b = session.getLine(row + 1);
          return a.trim() && b.trim() && b.search(/\S/) > a.search(/\S/)
            ? "start"
            : "";
        },
        getFoldWidgetRange(session, style, row) {
          const line = session.getLine(row),
            indent = line.search(/\S/);
          let end = row;
          for (let i = row + 1; i < session.getLength(); i++) {
            const s = session.getLine(i);
            if (s.trim() && s.search(/\S/) <= indent) break;
            end = i;
          }
          return end > row
            ? new Range(row, line.length, end, session.getLine(end).length)
            : null;
        },
      };
      editor.session.setMode(mode);
      editor.renderer.setScrollMargin(10, 10, 0, 0);
      $("#cd-source-fallback").hidden = true;
      setEditor(currentSource());
      editor.selection.on("changeCursor", () => {
        const c = editor.getCursorPosition();
        $("#cd-editor-position").textContent =
          "Ln " + (c.row + 1) + ", Col " + (c.column + 1);
      });
    } catch (e) {
      editor = null;
      $("#cd-source-fallback").hidden = false;
    }
  }
  function sourceChanged(value) {
    if (st.sourceTab === "draft" && st.draft !== null) st.draft = value;
    else st.source = value;
    st.revision++;
    renderSourceStatus();
    renderHeader();
  }
  $("#cd-source-fallback").addEventListener("input", (e) =>
    sourceChanged(e.target.value),
  );
  function toast(s) {
    $("#cd-toast").textContent = s;
    $("#cd-toast").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($("#cd-toast").hidden = true), 3200);
  }
  function log(s) {
    st.logs.push(s);
    renderOutput();
  }
  function logRecord() {
    const m = resultModel();
    const text =
      m.temporal && st.mode === "ide"
        ? m.traces[st.trace]?.raw
        : allRows()[st.instance]?.raw;
    if (text) log("Recorded solver output>\n" + text);
  }
  function notice(s) {
    st.notice = s;
    if (renderingSuspended) return;
    $("#cd-notice").textContent = s;
    $("#cd-notice").hidden = false;
  }
  function download(text, name, type = "text/plain;charset=utf-8") {
    if (window.self === window.top) {
      const url = URL.createObjectURL(new Blob([text], { type }));
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("Prepared " + name);
      return;
    }
    st.preparedExport = { text, name, type };
    dialog(
      "Export · " + name,
      '<p>Exact file contents. File saving is represented by this preview in the embedded mock.</p><textarea id="cd-export-preview" readonly aria-label="Export file contents" style="min-height:300px">' +
        esc(text) +
        '</textarea><div class="cd-dialog-actions"><button data-act="select-export">Select all</button><button data-act="copy-export" class="cd-primary">Copy contents</button><button data-act="close">Done</button></div>',
    );
  }
  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast("Copied");
    } catch {
      dialog(
        "Copy text",
        '<textarea id="cd-copy-fallback" readonly>' +
          esc(text) +
          '</textarea><div class="cd-caption">Select and copy the text.</div>',
      );
      $("#cd-copy-fallback").select();
    }
  }
  function lineJump(line) {
    closeDialog();
    if (editor) {
      editor.gotoLine(Math.max(1, line), 0, true);
      editor.focus();
    } else {
      const e = $("#cd-source-fallback"),
        at = e.value
          .split("\n")
          .slice(0, line - 1)
          .join("\n").length;
      e.focus();
      e.setSelectionRange(at, at);
      e.scrollTop = Math.max(0, (line - 4) * 20);
    }
    toast("Source line " + line);
  }
  function renderSourceStatus() {
    const reference = st.draft !== null;
    $("#cd-source-tabs").hidden = !reference;
    $$("[data-source-tab]").forEach((b) =>
      b.setAttribute(
        "aria-pressed",
        String(b.dataset.sourceTab === st.sourceTab),
      ),
    );
    $("#cd-filename").textContent =
      reference && st.sourceTab === "draft"
        ? "Draft.cfr"
        : st.localFilename || model().name;
    $("#cd-source-status").textContent = reference
      ? (st.sourceTab === "draft" ? "Target: Draft" : "Target: Reference") +
        (isDirty()
          ? " · results from previous compilation"
          : " · results match this document")
      : isDirty()
        ? "Edited · results use the last compiled source"
        : model().kind === "layout"
          ? "Layout fixture · no solver execution"
          : "Source of displayed example";
  }
  function resolved() {
    const r = run();
    return r.backend === "auto"
      ? model().temporal
        ? "Alloy"
        : /\b(real|double)\b/.test(currentSource())
          ? "Z3"
          : "Choco"
      : r.backend === "choco"
        ? "Choco"
        : r.backend === "alloy"
          ? "Alloy"
          : "Z3";
  }
  function renderHeader() {
    if (renderingSuspended) return;
    $$("[data-mode]").forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.mode === st.mode)),
    );
    renderCatalogue();
    $("#cd-mode-title").textContent = {
      ide: "Instance generation & validation",
      config: "Configuration exploration",
      opt: "Multi-objective optimization",
    }[st.mode];
    const origin =
      resultModel().kind === "layout"
        ? "Illustrative layout data"
        : run().imported
          ? "Imported records · not certified"
          : resultModel().provenance ||
            "Recorded " +
              fixtures.recordedVersion +
              " · " +
              (resultModel().temporal ? "Alloy" : "Choco");
    $("#cd-result-origin").textContent =
      origin + (isDirty() ? " · previous source" : "");
    $("#cd-ide").hidden = st.mode !== "ide";
    $("#cd-config").hidden = st.mode !== "config";
    $("#cd-opt").hidden = st.mode !== "opt";
    const allowed =
      st.mode === "opt"
        ? ["auto", "choco", "z3"]
        : ["auto", "choco", "alloy", "z3"];
    if (model().temporal && st.mode === "config") run().backend = "alloy";
    if (!allowed.includes(run().backend)) run().backend = "auto";
    $("#cd-backend").innerHTML = allowed
      .map(
        (b) =>
          '<option value="' +
          b +
          '">' +
          { auto: "Auto", choco: "Choco", alloy: "Alloy", z3: "Z3" }[b] +
          "</option>",
      )
      .join("");
    $("#cd-backend").value = run().backend;
    $("#cd-scope").value = run().scope;
    $("#cd-maxint").value = run().maxint;
    const bound = resolved() !== "Z3";
    $("#cd-int-label").hidden = !bound;
    $("#cd-set-int").hidden = !bound;
    $("#cd-resolved-backend").textContent = "→ " + resolved();
    $("#cd-run").textContent = st.job
      ? st.job.type === "compile"
        ? "Cancel"
        : "Stop"
      : st.mode === "opt"
        ? st.optimize
          ? "Optimize"
          : "Load model"
        : "Run";
    $("#cd-cancel").hidden = !st.job;
    $("#cd-job-status").textContent = st.job
      ? st.job.label
      : !st.connected
        ? "Connection lost · results retained"
        : run().active
          ? "Session ready · recorded playback"
          : "Session closed · results retained";
    $("#cd-temporal-controls").hidden = !resultModel().temporal;
    $("#cd-next").textContent = resultModel().temporal
      ? "Next trace"
      : "Next instance";
    $$('[data-act="model-info"]').forEach(
      (b) => (b.hidden = resolved() !== "Alloy"),
    );
    $("#cd-next").disabled = !run().active;
    $$('[data-act="batch"],[data-act="fork"],[data-act="next-config"]').forEach(
      (b) => (b.disabled = !run().active),
    );
    $("#cd-target").textContent =
      "Target: " + (st.draft !== null ? st.sourceTab : model().name);
    $("#cd-diff").checked = st.diff;
    app.style.setProperty("--cd-source", st.sourceWidth + "%");
    app.style.setProperty("--cd-output", st.outputHeight + "px");
    app.style.setProperty("--cd-height", st.height + "px");
    renderSourceStatus();
  }
  function allRows() {
    const m = resultModel();
    return (
      run().baseCleared
        ? []
        : (st.mode === "config" && m.temporal ? m.configRows : m.rows) || []
    ).concat(run().extra || []);
  }
  function generatedRows() {
    const rows = allRows();
    return st.mode === "config"
      ? rows.slice(0, run().generated)
      : st.loadedWithoutRun && st.mode === "opt"
        ? []
        : rows;
  }
  function activeRows() {
    return generatedRows().filter((d) => !run().removed.includes(d.id));
  }
  function matches(d) {
    const r = run();
    for (const [p, v] of Object.entries(r.filters)) {
      const present = d.values[p] !== undefined && d.values[p] !== false;
      if ((v === "required" && !present) || (v === "excluded" && present))
        return false;
    }
    for (const [p, v] of Object.entries(r.valueFilters)) {
      if (v && !C.valueMatches(d.values[p], v)) return false;
    }
    for (const [p, b] of Object.entries(r.ranges)) {
      const n = d.values[p];
      if (
        b.min !== "" &&
        b.min != null &&
        (!C.rational(n) || C.compare(n, b.min) < 0)
      )
        return false;
      if (
        b.max !== "" &&
        b.max != null &&
        (!C.rational(n) || C.compare(n, b.max) > 0)
      )
        return false;
    }
    return true;
  }

  function matchingRows() {
    let a = activeRows().filter(matches);
    const s = run().sort;
    return s
      ? a
          .slice()
          .sort((x, y) => C.compare(x.values[s.path], y.values[s.path]) * s.dir)
      : a;
  }

  function displayValue(v) {
    return Array.isArray(v)
      ? v.map(displayValue).join(" · ")
      : v === true
        ? "✓"
        : v === false || v === undefined
          ? "—"
          : String(v);
  }
  function resetFilters() {
    const r = run();
    r.filters = {};
    r.ranges = {};
    r.valueFilters = {};
    r.rowPage = 0;
    r.colPage = 0;
    renderResults();
    toast("Feature, value and quality filters cleared.");
  }
  function fieldsVisible() {
    const r = run(),
      m = resultModel(),
      terms = r.search
        .toLowerCase()
        .split(/[\s,]+/)
        .filter(Boolean);
    return (m.fields || []).filter((f) => {
      if (!r.qualities && f.numeric && f.depth > 1) return false;
      if (terms.length)
        return terms.some((q) =>
          (f.path + " " + f.name).toLowerCase().includes(q),
        );
      return !r.collapsed.some((p) => f.path.startsWith(p + "."));
    });
  }
  // [impl->req~mock-chart-semantics~1]
  function matrixHTML() {
    const r = run(),
      m = resultModel(),
      rows = matchingRows(),
      fields = fieldsVisible();
    r.colPage = Math.max(
      0,
      Math.min(r.colPage, Math.ceil(rows.length / 100) - 1),
    );
    r.rowPage = Math.max(
      0,
      Math.min(r.rowPage, Math.ceil(fields.length / 24) - 1),
    );
    const cols = rows.slice(r.colPage * 100, r.colPage * 100 + 100),
      visible = fields.slice(r.rowPage * 24, r.rowPage * 24 + 24);
    const config = st.mode === "config";
    const buttons =
      '<button data-act="distinct" aria-pressed="' +
      r.distinct +
      '">Distinct</button><button data-act="reset-filters">Reset filters</button><label class="cd-check"><input data-change="qualities" type="checkbox" ' +
      (r.qualities ? "checked" : "") +
      '>Nested qualities</label><button data-act="export">Save variants…</button>';
    let h =
      '<div class="cd-panelhead"><strong>Feature & quality matrix</strong><button data-help-module="Matrix" class="cd-link" aria-label="Matrix help">?</button><button data-pane="matrix" class="cd-link">Expand / restore</button><span class="cd-spacer"></span><span class="cd-muted">' +
      rows.length +
      " matching / " +
      activeRows().length +
      ' in working set</span></div><div class="cd-matrix-toolbar"><input data-change="row-search" type="search" value="' +
      esc(r.search) +
      '" placeholder="Search names or paths" aria-label="Search matrix rows">' +
      buttons +
      '</div><div class="cd-matrix-scroll"><table><thead><tr><th>Model / variants</th>';
    for (const d of cols)
      h +=
        '<th class="' +
        (r.selected.includes(d.id) ? "cd-selected" : "") +
        '"><button ' +
        (config ? 'data-inspect-variant="' : 'data-select="') +
        d.id +
        '" ' +
        (!config ? 'aria-pressed="' + r.selected.includes(d.id) + '"' : "") +
        ">" +
        (!config && r.selected.includes(d.id) ? "● " : "") +
        "V" +
        d.id +
        '</button> <button class="cd-link" data-remove="' +
        d.id +
        '" aria-label="Remove variant ' +
        d.id +
        ' from working set">×</button></th>';
    h += "</tr></thead><tbody>";
    for (const f of visible) {
      const children = (m.fields || []).some((x) => x.parent === f.path),
        uniform =
          rows.length > 0 &&
          rows.every(
            (d) => String(d.values[f.path]) === String(rows[0].values[f.path]),
          );
      const filter = r.filters[f.path] || "any";
      h +=
        '<tr class="' +
        (r.distinct && uniform ? "cd-uniform" : "") +
        '"><td><div class="cd-row-label" style="padding-left:' +
        Math.min(f.depth, 4) * 9 +
        'px">' +
        (children
          ? '<button data-collapse="' +
            esc(f.path) +
            '" aria-label="' +
            (r.collapsed.includes(f.path) ? "Expand " : "Collapse ") +
            esc(f.path) +
            '">' +
            (r.collapsed.includes(f.path) ? "▸" : "▾") +
            "</button>"
          : "") +
        '<button class="cd-link" data-field="' +
        esc(f.path) +
        '" aria-label="Inspect ' +
        esc(f.path) +
        '">' +
        esc(f.name) +
        "</button>";
      if (f.numeric)
        h +=
          '<button class="cd-link" data-sort="' +
          esc(f.path) +
          '" aria-label="Sort variants by ' +
          esc(f.path) +
          '">' +
          (r.sort?.path === f.path ? (r.sort.dir === 1 ? "↑" : "↓") : "↕") +
          "</button>";
      else
        h +=
          '<select class="cd-presence" data-presence="' +
          esc(f.path) +
          '" aria-label="Feature choice for ' +
          esc(f.path) +
          '"><option value="any" ' +
          (filter === "any" ? "selected" : "") +
          '>Any</option><option value="required" ' +
          (filter === "required" ? "selected" : "") +
          '>Req</option><option value="excluded" ' +
          (filter === "excluded" ? "selected" : "") +
          ">No</option></select>";
      h += "</div></td>";
      for (const d of cols)
        h +=
          '<td class="' +
          (r.selected.includes(d.id) ? "cd-selected" : "") +
          '"><button class="cd-cell-button" data-cell="' +
          esc(f.path) +
          '" data-variant="' +
          d.id +
          '" aria-label="Variant ' +
          d.id +
          ", " +
          esc(f.path) +
          ", " +
          esc(displayValue(d.values[f.path])) +
          '">' +
          esc(displayValue(d.values[f.path])) +
          "</button></td>";
      h += "</tr>";
    }
    if (!fields.length)
      h += '<tr><td colspan="7">No declarations match this search.</td></tr>';
    if (!rows.length)
      h +=
        '<tr><td colspan="7">' +
        (activeRows().length
          ? "No generated variants match these filters."
          : "No instances loaded. Run or add saved instances.") +
        "</td></tr>";
    h +=
      '</tbody></table></div><div class="cd-matrix-foot"><span>Rows ' +
      (fields.length ? r.rowPage * 24 + 1 : 0) +
      "–" +
      Math.min((r.rowPage + 1) * 24, fields.length) +
      " / " +
      fields.length +
      '</span><button data-act="row-prev" ' +
      (!r.rowPage ? "disabled" : "") +
      ' aria-label="Previous matrix rows">‹</button><button data-act="row-next" ' +
      ((r.rowPage + 1) * 24 >= fields.length ? "disabled" : "") +
      ' aria-label="Next matrix rows">›</button><span class="cd-spacer">Variants ' +
      (rows.length ? r.colPage * 100 + 1 : 0) +
      "–" +
      Math.min((r.colPage + 1) * 100, rows.length) +
      " / " +
      rows.length +
      '</span><button data-act="col-prev" ' +
      (!r.colPage ? "disabled" : "") +
      ' aria-label="Previous variant columns">‹</button><button data-act="col-next" ' +
      ((r.colPage + 1) * 100 >= rows.length ? "disabled" : "") +
      ' aria-label="Next variant columns">›</button>' +
      (st.lastRemoved.length
        ? '<button data-act="undo-remove" class="cd-link">Undo remove</button>'
        : "") +
      "</div>";
    return h;
  }
  function renderMatrix() {
    const target =
      st.mode === "config" ? $("#cd-config-matrix") : $("#cd-opt-matrix");
    const old = target.querySelector(".cd-matrix-scroll"),
      pos = old ? { left: old.scrollLeft, top: old.scrollTop } : null;
    target.innerHTML = matrixHTML();
    const e = target.querySelector(".cd-matrix-scroll");
    if (pos) {
      e.scrollLeft = pos.left;
      e.scrollTop = pos.top;
    }
    if (st.mode === "config") {
      $("#cd-generation").textContent =
        generatedRows().length +
        " generated · " +
        Math.max(0, allRows().length - generatedRows().length) +
        " more recorded";
      $("#cd-constraints-text").textContent =
        constraintText() ||
        "No feature constraints. Choose Required or Excluded in the matrix.";
    }
  }
  function constraintText() {
    return Object.entries(run().filters)
      .filter(([, v]) => v !== "any")
      .map(([p, v]) => "[ " + (v === "excluded" ? "no " : "some ") + p + " ]")
      .join("\n");
  }
  function setSelection(id) {
    const r = run();
    r.selected = r.selected.includes(id)
      ? r.selected.filter((x) => x !== id)
      : r.selected.concat(id);
    renderResults();
    persist();
  }
  function goalsBounds(goal) {
    const a = activeRows()
      .map((d) => C.approximate(d.values[goal.path]))
      .filter(Number.isFinite);
    return a.length ? [Math.min(...a), Math.max(...a)] : [0, 1];
  }
  function renderGoals() {
    const m = resultModel(),
      r = run();
    $("#cd-objective-inputs").innerHTML = m.goals.length
      ? m.goals
          .map((g) => {
            const b = goalsBounds(g),
              v = r.ranges[g.path] || {};
            return (
              '<label class="cd-goal"><span draggable="true" data-goal-drag="' +
              m.goals.indexOf(g) +
              '">' +
              esc(g.op + " " + g.label) +
              '</span><input data-range="' +
              esc(g.path) +
              '" data-bound="min" type="text" inputmode="decimal" value="' +
              esc(v.min ?? "") +
              '" placeholder="' +
              b[0] +
              '" aria-label="Minimum ' +
              esc(g.path) +
              '"><span>…</span><input data-range="' +
              esc(g.path) +
              '" data-bound="max" type="text" inputmode="decimal" value="' +
              esc(v.max ?? "") +
              '" placeholder="' +
              b[1] +
              '" aria-label="Maximum ' +
              esc(g.path) +
              '"></label>'
            );
          })
          .join("")
      : '<div class="cd-caption">No optimization objectives in this model. Add objectives in the source to optimize.</div>';
    $("#cd-use-cache").checked = st.cache;
    $("#cd-do-optimize").checked = st.optimize;
    $("#cd-front-status").textContent = r.outcome
      ? "UI scenario · " + r.outcome
      : r.imported
        ? "Imported · completeness unknown"
        : st.loadedWithoutRun
          ? "Model loaded · add .data"
          : "Recorded front · " + activeRows().length + " variants";
  }
  function renderComparison() {
    const rows = allRows().filter((d) => run().selected.includes(d.id)),
      fields = resultModel().fields || [];
    $("#cd-selected-count").textContent = rows.length + " selected";
    const outside = rows.filter(
      (d) => !matches(d) || run().removed.includes(d.id),
    );
    if (!rows.length) {
      $("#cd-comparison-content").innerHTML =
        '<div class="cd-empty">Select variants using graph points, matrix headers or parallel lines. Selections stay when filters change.</div>';
      return;
    }
    const common = fields.filter(
        (f) =>
          rows.every(
            (d) => String(d.values[f.path]) === String(rows[0].values[f.path]),
          ) && rows[0].values[f.path] !== undefined,
      ),
      different = fields.filter(
        (f) =>
          !common.includes(f) &&
          rows.some((d) => d.values[f.path] !== undefined),
      );
    let h =
      "<table><thead><tr><th>Different features & values</th>" +
      rows
        .map(
          (d) =>
            "<th>V" +
            d.id +
            (outside.includes(d) ? " · filtered" : "") +
            ' <button class="cd-link" data-select="' +
            d.id +
            '" aria-label="Unselect variant ' +
            d.id +
            '">×</button></th>',
        )
        .join("") +
      "</tr></thead><tbody>";
    for (const f of different)
      h +=
        '<tr><td style="text-align:left"><button class="cd-link" data-field="' +
        esc(f.path) +
        '">' +
        esc(f.path) +
        "</button></td>" +
        rows
          .map((d) => "<td>" + esc(displayValue(d.values[f.path])) + "</td>")
          .join("") +
        "</tr>";
    h +=
      '<tr><th colspan="' +
      (rows.length + 1) +
      '" style="text-align:left">Common structure · ' +
      common.length +
      " rows</th></tr>";
    for (const f of common)
      h +=
        '<tr><td style="text-align:left">' +
        esc(f.path) +
        '</td><td colspan="' +
        rows.length +
        '">' +
        esc(displayValue(rows[0].values[f.path])) +
        "</td></tr>";
    h += "</tbody></table>";
    $("#cd-comparison-content").innerHTML = h;
  }
  function svgText(x, y, s, anchor = "middle") {
    return (
      '<text x="' +
      x +
      '" y="' +
      y +
      '" text-anchor="' +
      anchor +
      '">' +
      esc(s) +
      "</text>"
    );
  }
  function axisLabel(g) {
    return g ? g.label.replace("total_", "") : "Variant";
  }
  function nfmt(n) {
    return Number.isInteger(n)
      ? String(n)
      : Number(n).toFixed(2).replace(/0$/, "");
  }
  function graphScales(goals, rows, w, h) {
    const left = 34,
      right = Math.max(60, w - 18),
      top = 10,
      bottom = Math.max(45, h - 30);
    const get = (g) =>
      g ? goalsBounds(g) : [1, Math.max(1, ...rows.map((d) => d.id))];
    const bx = get(goals[st.bindings.x]),
      by = get(goals[st.bindings.y]);
    return {
      left,
      right,
      top,
      bottom,
      x: (d) =>
        left +
        (((goals[st.bindings.x]
          ? C.approximate(d.values[goals[st.bindings.x].path])
          : d.id) -
          bx[0]) /
          (bx[1] - bx[0] || 1)) *
          (right - left),
      y: (d) =>
        bottom -
        (((goals[st.bindings.y]
          ? C.approximate(d.values[goals[st.bindings.y].path])
          : d.id) -
          by[0]) /
          (by[1] - by[0] || 1)) *
          (bottom - top),
      bx,
      by,
    };
  }
  function drawCharts() {
    if (st.mode !== "opt") return;
    const m = resultModel(),
      rows = matchingRows(),
      r = run(),
      goals = m.goals || [];
    if (!goals.length) {
      for (const id of ["scatter", "parallel", "spider"])
        $("#cd-" + id).innerHTML = '<div class="cd-empty">No objectives</div>';
      return;
    }
    if (st.bindings.x >= goals.length) st.bindings.x = 0;
    if (st.bindings.y >= goals.length)
      st.bindings.y = goals.length > 1 ? 1 : -1;
    let plot = $("#cd-scatter"),
      w = plot.clientWidth,
      h = plot.clientHeight;
    if (w < 40 || h < 40) return;
    const a = graphScales(goals, rows, w, h);
    let s =
      '<svg viewBox="0 0 ' +
      w +
      " " +
      h +
      '" role="img" aria-label="Bubble front with assigned objective dimensions">';
    for (let i = 0; i < 3; i++) {
      const y = a.top + ((a.bottom - a.top) * i) / 2;
      s +=
        '<line x1="' +
        a.left +
        '" x2="' +
        a.right +
        '" y1="' +
        y +
        '" y2="' +
        y +
        '" stroke="var(--cd-line)"/>' +
        svgText(
          a.left - 5,
          y + 3,
          nfmt(a.by[1] - ((a.by[1] - a.by[0]) * i) / 2),
          "end",
        );
    }
    s +=
      svgText(a.left, h - 15, nfmt(a.bx[0]), "start") +
      svgText(a.right, h - 15, nfmt(a.bx[1]), "end") +
      svgText((a.left + a.right) / 2, h - 2, axisLabel(goals[st.bindings.x])) +
      "</svg>";
    const plotted = rows;
    s += plotted
      .map((d) => {
        const sz = goals[st.bindings.size],
          co = goals[st.bindings.color],
          sb = sz ? goalsBounds(sz) : [0, 1],
          cb = co ? goalsBounds(co) : [0, 1],
          radius = sz
            ? 17 +
              (10 * (C.approximate(d.values[sz.path]) - sb[0])) /
                (sb[1] - sb[0] || 1)
            : 18,
          t = co
            ? (C.approximate(d.values[co.path]) - cb[0]) / (cb[1] - cb[0] || 1)
            : 0;
        const tint = co
          ? "background:color-mix(in srgb,var(--cd-accent) " +
            Math.round(15 + t * 55) +
            "%,var(--cd-bg));"
          : "";
        return (
          '<button class="cd-dot" data-select="' +
          d.id +
          '" aria-pressed="' +
          r.selected.includes(d.id) +
          '" aria-label="Select variant ' +
          d.id +
          "; " +
          goals
            .map((g) => esc(g.label) + ": " + esc(d.values[g.path]))
            .join(", ") +
          '" style="left:' +
          a.x(d) +
          "px;top:" +
          a.y(d) +
          "px;width:" +
          radius +
          "px;height:" +
          radius +
          "px;" +
          (!r.selected.includes(d.id) ? tint : "") +
          '">' +
          d.id +
          "</button>"
        );
      })
      .join("");
    plot.innerHTML = s;
    $("#cd-axis-summary").textContent =
      "X " +
      axisLabel(goals[st.bindings.x]) +
      " · Y " +
      axisLabel(goals[st.bindings.y]) +
      (goals[st.bindings.color]
        ? " · color " + axisLabel(goals[st.bindings.color])
        : "") +
      (goals[st.bindings.size]
        ? " · size " + axisLabel(goals[st.bindings.size])
        : "") +
      " · " +
      rows.length +
      " plotted";
    $("#cd-axis-summary").insertAdjacentHTML(
      "beforeend",
      '<div class="cd-dimensions">' +
        ["x", "y", "color", "size"]
          .map((k) => '<span data-drop-axis="' + k + '">' + k + "</span>")
          .join("") +
        "</div>",
    );
    drawParallel(rows, goals);
    drawSpider(goals);
  }
  function drawParallel(rows, goals) {
    const plot = $("#cd-parallel"),
      w = plot.clientWidth,
      h = plot.clientHeight;
    if (w < 40 || h < 40) return;
    const order =
      st.axisOrder.length === goals.length
        ? st.axisOrder
        : goals.map((g, i) => i);
    const axes = [
      { path: "id", label: "#", op: "min" },
      ...order.map((i) => goals[i]),
    ];
    const top = 19,
      bottom = h - 24,
      left = 16,
      right = w - 16;
    const xx = (i) => left + (i * (right - left)) / (axes.length - 1 || 1);
    const boundsMap = new Map(
      axes.map((g) => [
        g.path,
        g.path === "id"
          ? [1, Math.max(1, ...activeRows().map((d) => d.id))]
          : goalsBounds(g),
      ]),
    );
    const bounds = (g) => boundsMap.get(g.path);
    const yy = (g, d) => {
      const b = bounds(g),
        min = st.scale === "zero" ? Math.min(0, b[0]) : b[0],
        n = g.path === "id" ? d.id : C.approximate(d.values[g.path]);
      return bottom - ((n - min) / (b[1] - min || 1)) * (bottom - top);
    };
    let s =
      '<svg viewBox="0 0 ' +
      w +
      " " +
      h +
      '" role="img" aria-label="Parallel coordinates. Use axis settings for keyboard range filtering.">';
    for (const d of rows) {
      const path = axes
        .map((g, i) => (i ? "L" : "M") + xx(i) + "," + yy(g, d))
        .join(" ");
      s +=
        '<path data-highlight-variant="' +
        d.id +
        '" d="' +
        path +
        '" fill="none" stroke="' +
        (run().selected.includes(d.id)
          ? "var(--cd-accent)"
          : "var(--cd-muted)") +
        '" stroke-width="' +
        (run().selected.includes(d.id) ? 2 : 1) +
        '" opacity="' +
        (run().selected.includes(d.id) ? 1 : 0.28) +
        '"/><path class="cd-chart-hit" d="' +
        path +
        '" data-line-select="' +
        d.id +
        '"><title>Variant ' +
        d.id +
        "</title></path>";
    }
    axes.forEach((g, i) => {
      const x = xx(i),
        b = bounds(g),
        filter = run().ranges[g.path];
      s +=
        '<line x1="' +
        x +
        '" x2="' +
        x +
        '" y1="' +
        top +
        '" y2="' +
        bottom +
        '" stroke="var(--cd-line)"/>' +
        (i
          ? '<text class="cd-axis-drag" data-axis-order="' +
            order[i - 1] +
            '" x="' +
            x +
            '" y="10" text-anchor="middle" aria-label="' +
            esc(g.label) +
            '">' +
            esc(
              axisLabel(g).length > (w - 32) / axes.length / 5
                ? axisLabel(g).slice(
                    0,
                    Math.max(3, Math.floor((w - 32) / axes.length / 5) - 1),
                  ) + "…"
                : axisLabel(g),
            ) +
            "</text>"
          : svgText(x, 10, "#")) +
        svgText(x, h - 4, nfmt(b[0]));
      if (filter && (filter.min !== undefined || filter.max !== undefined)) {
        const l =
            filter.min === "" || filter.min === undefined
              ? b[0]
              : Number(filter.min),
          u =
            filter.max === "" || filter.max === undefined
              ? b[1]
              : Number(filter.max);
        const y1 = yy(g, { id: u, values: { [g.path]: u } }),
          y2 = yy(g, { id: l, values: { [g.path]: l } });
        s +=
          '<rect x="' +
          (x - 5) +
          '" y="' +
          Math.min(y1, y2) +
          '" width="10" height="' +
          Math.max(3, Math.abs(y2 - y1)) +
          '" fill="var(--cd-tint)" stroke="var(--cd-accent)"/>';
      }
      if (i)
        s +=
          '<rect class="cd-brush-hit" data-brush="' +
          esc(g.path) +
          '" data-min="' +
          (st.scale === "zero" ? Math.min(0, b[0]) : b[0]) +
          '" data-max="' +
          b[1] +
          '" data-top="' +
          top +
          '" data-bottom="' +
          bottom +
          '" x="' +
          (x - 6) +
          '" y="' +
          top +
          '" width="12" height="' +
          (bottom - top) +
          '"/>';
    });
    plot.innerHTML = s + "</svg>";
  }
  // [impl->req~mock-chart-semantics~1]
  function spiderSVG(goals, w, h) {
    const selected = allRows().filter((d) => run().selected.includes(d.id));
    if (!selected.length)
      return '<div class="cd-empty">Select variants to compare.</div>';
    const cx = w / 2,
      cy = h / 2 - 8,
      r = Math.min(w * 0.29, h * 0.31),
      point = (i, t) => [
        cx + Math.sin((i * 2 * Math.PI) / goals.length) * r * t,
        cy - Math.cos((i * 2 * Math.PI) / goals.length) * r * t,
      ],
      scale = C.spiderScale(selected, goals);
    let s =
      '<svg viewBox="0 0 ' +
      w +
      " " +
      h +
      '" role="img" aria-label="Selected variants on the legacy common raw scale">';
    for (const t of [0.5, 1])
      s +=
        '<polygon points="' +
        goals.map((g, i) => point(i, t).join(",")).join(" ") +
        '" fill="none" stroke="var(--cd-line)"/>';
    goals.forEach((g, i) => {
      const [x, y] = point(i, 1),
        [tx, ty] = point(i, 1.2);
      s +=
        '<line x1="' +
        cx +
        '" x2="' +
        x +
        '" y1="' +
        cy +
        '" y2="' +
        y +
        '" stroke="var(--cd-line)"/>' +
        svgText(tx, ty, axisLabel(g));
    });
    selected.forEach((d, j) => {
      const points = goals
          .map((g, i) => point(i, scale.ratio(d.values[g.path])).join(","))
          .join(" "),
        color = ["--cd-accent", "--cd-sel2", "--cd-purple", "--cd-danger"][
          j % 4
        ];
      s +=
        '<polygon data-highlight-variant="' +
        d.id +
        '" data-line-select="' +
        d.id +
        '" points="' +
        points +
        '" fill="none" stroke="var(' +
        color +
        ')" stroke-dasharray="' +
        (j >= 4 ? "5 3" : "") +
        '" stroke-width="2"><title>V' +
        d.id +
        " · " +
        goals.map((g) => g.label + ": " + d.values[g.path]).join(", ") +
        "</title></polygon>";
    });
    s +=
      svgText(cx, h - 5, "Raw scale 0–" + nfmt(scale.max)) +
      '</svg><div class="cd-spider-legend">' +
      selected
        .map(
          (d, j) =>
            '<button data-select="' +
            d.id +
            '" aria-pressed="true" style="border-left:3px solid var(' +
            ["--cd-accent", "--cd-sel2", "--cd-purple", "--cd-danger"][j % 4] +
            ')">V' +
            d.id +
            "</button>",
        )
        .join("") +
      "</div>";
    return s;
  }

  function drawSpider(goals) {
    const p = $("#cd-spider");
    p.innerHTML = spiderSVG(goals, p.clientWidth || 230, p.clientHeight || 160);
  }
  function rawInstance(d) {
    return d?.raw || "No recorded instance is available.";
  }
  function diffInstance(d, prev) {
    if (!prev) return rawInstance(d);
    let lines = ["Instance " + d.id + " · changes from instance " + prev.id];
    const keys = [
      ...new Set([...Object.keys(prev.values), ...Object.keys(d.values)]),
    ];
    for (const k of keys) {
      const a = prev.values[k],
        b = d.values[k];
      if (a === b) continue;
      lines.push(
        (a === undefined ? "+ " : b === undefined ? "− " : "~ ") +
          k +
          "  " +
          displayValue(a) +
          " → " +
          displayValue(b),
      );
    }
    return lines.length > 1
      ? lines.join("\n")
      : "No differences in displayed fields.";
  }
  function renderIDE() {
    const m = resultModel(),
      container = $("#cd-solution-content"),
      temporal = m.temporal;
    $$("[data-result-view]").forEach((b) =>
      b.setAttribute(
        "aria-pressed",
        String(b.dataset.resultView === st.resultView),
      ),
    );
    $("#cd-trace-nav").hidden = !temporal || st.resultView === "assertions";
    let body = "";
    if (temporal) {
      const t = m.traces?.[Math.min(st.trace, m.traces.length - 1)];
      $("#cd-solution-title").textContent = t
        ? "Trace " + t.id + " · " + t.states.length + " states"
        : "Trace";
      $("#cd-trace-nav").innerHTML = t
        ? '<button data-state="-1" aria-pressed="' +
          (st.traceState === -1) +
          '">All states</button>' +
          t.states
            .map(
              (s) =>
                '<button data-state="' +
                s.index +
                '" aria-pressed="' +
                (st.traceState === s.index) +
                '">' +
                s.index +
                "</button>",
            )
            .join("") +
          '<span class="cd-muted">Loop → ' +
          t.loop +
          "</span>"
        : "";
      if (st.resultView === "graph")
        body = (st.diff ? t?.graphDiff || t?.graph : t?.graph)
          ? '<iframe sandbox="" aria-label="Recorded solution graph" srcdoc="' +
            esc(st.diff ? t.graphDiff || t.graph : t.graph) +
            '"></iframe>'
          : '<div class="cd-empty">No graph captured for this trace.</div>';
      else if (st.traceState >= 0 && t) {
        const s = t.states[st.traceState];
        body = s?.raw
          ? "<pre>" + esc(s.raw) + "</pre>"
          : s
            ? '<dl class="cd-state-card"><dt>State</dt><dd>' +
              s.index +
              "</dd><dt>machine</dt><dd>" +
              esc(s.machine) +
              "</dd><dt>temperature</dt><dd>" +
              s.temperature +
              "</dd><dt>coin</dt><dd>" +
              displayValue(s.coin) +
              "</dd><dt>milk · final</dt><dd>" +
              displayValue(s.milk) +
              "</dd></dl>" +
              (st.diff ? "<pre>" + esc(s.diff) + "</pre>" : "")
            : "";
      } else if (t)
        body =
          "<pre>" +
          esc(
            st.diff || t.states[0]?.raw
              ? t.raw
              : t.states
                  .map(
                    (s) =>
                      "State " +
                      s.index +
                      "\n  machine." +
                      s.machine +
                      "\n  temperature -> " +
                      s.temperature +
                      "\n  milk: " +
                      displayValue(s.milk) +
                      "\n  coin: " +
                      displayValue(s.coin),
                  )
                  .join("\n\n") +
                  "\n\nLoop back to state " +
                  t.loop,
          ) +
          "</pre>";
    } else {
      const rows = allRows(),
        d = rows[st.instance] || rows[0];
      $("#cd-solution-title").textContent = d
        ? "Instance " +
          d.id +
          " · " +
          (m.kind === "layout" ? "layout fixture" : "recorded")
        : "No instance";
      if (st.resultView === "graph") {
        const graph =
          (st.diff ? m.graphsDiff?.[d?.id] : m.graphs?.[d?.id]) ||
          m.graphs?.[d?.id] ||
          ((m.name === "BikeChecks.cfr" ? 3 : 1) === d?.id
            ? m.views?.solution_graph_format
            : null);
        const at = d?.id;
        body = graph
          ? '<iframe sandbox="" aria-label="Recorded solution graph" srcdoc="' +
            esc(graph) +
            '"></iframe>'
          : '<div class="cd-empty"><strong>Recorded graph: instance ' +
            at +
            "</strong>This instance has no captured graph. Its full text and output remain available; no other instance is substituted.</div>";
      } else
        body =
          "<pre>" +
          esc(
            st.diff ? diffInstance(d, rows[st.instance - 1]) : rawInstance(d),
          ) +
          "</pre>";
    }
    if (st.resultView === "assertions") {
      const assertions = m.assertions || [];
      body = assertions.length
        ? assertions
            .map((a) => {
              const checked =
                st.checked &&
                (!st.checkLine ||
                  Number(st.checkLine) <= 0 ||
                  Number(st.checkLine) === a.line);
              const status = checked ? a.outcome : "Not checked";
              return (
                '<div class="cd-assertion"><button class="cd-link" data-line="' +
                a.line +
                '">Line ' +
                a.line +
                "</button><code>" +
                esc(a.expr) +
                '</code><span class="cd-badge ' +
                (status === "Counterexample" ? "cd-bad" : "") +
                '">' +
                esc(status) +
                "</span>" +
                (checked && a.counterexample
                  ? '<button data-counterexample="' +
                    a.counterexample +
                    '">View counterexample</button>'
                  : "") +
                "</div>"
              );
            })
            .join("") +
          '<div class="cd-caption">Bounded checks · recorded scope ' +
          m.recordedScope +
          (m.temporal ? " · maximum trace length 10" : "") +
          ". “No counterexample” is not an unbounded proof.</div>"
        : '<div class="cd-empty">This model declares no assertions. Use “Bike · assertion checks” to review passing and failing outcomes.</div>';
    }
    container.innerHTML =
      body ||
      '<div class="cd-empty">No recorded solution for this source.</div>';
    renderArtifact();
  }
  function renderArtifact() {
    const m = resultModel(),
      f = m.formats?.[st.format];
    $("#cd-format").value = st.format;
    let content = "";
    if (!f || f.message !== "OK") {
      content =
        '<div class="cd-empty"><strong>' +
        (!f ? "No recorded representation" : "Representation unavailable") +
        "</strong>" +
        (st.format === "alloy" && m.name.startsWith("Bike")
          ? "Alloy generation does not support a reference to a decimal. Other compilation outputs and Choco solving remain available."
          : "This representation has not been captured for the selected review example.") +
        "</div>";
    } else if (st.format === "html" || st.format === "graph") {
      const colors = getComputedStyle(app);
      const html =
        st.format === "html"
          ? f.result +
            "<style>body{font:12px/1.7 ui-monospace,monospace;color:" +
            colors.getPropertyValue("--cd-ink") +
            ";background:" +
            colors.getPropertyValue("--cd-bg") +
            ";margin:12px}h1,h2,h3{font:600 13px/1.5 ui-sans-serif,system-ui}a{color:" +
            colors.getPropertyValue("--cd-accent") +
            "}.standalonecomment,.inlinecomment{color:" +
            colors.getPropertyValue("--cd-muted") +
            "}.code{background:" +
            colors.getPropertyValue("--cd-panel") +
            ";border-color:" +
            colors.getPropertyValue("--cd-line") +
            "}</style>"
          : m.views?.graph_format;
      content = html
        ? '<iframe sandbox="" aria-label="' +
          esc(st.format) +
          ' compiler output" srcdoc="' +
          esc(html) +
          '"></iframe>'
        : "<pre>" + esc(f.result) + "</pre>";
    } else content = "<pre>" + esc(f.result) + "</pre>";
    $("#cd-artifact-content").innerHTML = content;
    $('[data-act="download-format"]').disabled = !f || f.message !== "OK";
  }
  // [impl->req~mock-visible-anchors~1]
  function renderOutput() {
    if (renderingSuspended) return;
    const e = $("#cd-output-log"),
      top = e.scrollTop;
    $$("[data-output]").forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.output === st.output)),
    );
    e.hidden = false;
    $("#cd-problems").hidden = st.output !== "problems";
    const text = st.logs.join("\n");
    if (text !== e.textContent) {
      if (text.startsWith(e.textContent))
        e.append(document.createTextNode(text.slice(e.textContent.length)));
      else e.textContent = text;
    }
    if (st.follow) e.scrollTop = e.scrollHeight;
    else e.scrollTop = top;
    $("#cd-follow").checked = st.follow;
    $("#cd-problem-count").textContent = st.problems.length;
    $("#cd-problems").innerHTML = st.problems.length
      ? st.problems
          .map(
            (p) =>
              '<div class="cd-problem"><span class="cd-badge ' +
              (p.severity === "Error" ? "cd-bad" : "") +
              '">' +
              p.severity +
              "</span>" +
              (p.line
                ? '<button class="cd-link" data-line="' +
                  p.line +
                  '">' +
                  esc(model().name) +
                  ":" +
                  p.line +
                  "</button>"
                : "") +
              "<span>" +
              esc(p.message) +
              "</span>" +
              (p.retry ? '<button data-act="retry">Retry</button>' : "") +
              "</div>",
          )
          .join("")
      : '<div class="cd-caption">No compiler diagnostics in the current recorded example.</div>';
  }
  function renderResults() {
    if (renderingSuspended) return;
    if (st.mode === "ide") renderIDE();
    else {
      renderMatrix();
      if (st.mode === "opt") {
        renderGoals();
        renderComparison();
        drawCharts();
      }
    }
  }
  function render() {
    if (renderingSuspended) return;
    notice(st.notice);
    renderHeader();
    renderResults();
    renderOutput();
    editor?.resize();
  }
  function loadModel(key, replace = true) {
    if (st.job) {
      st.pendingLoad = { key, replace };
      dialog(
        "Replace model during a run?",
        '<p>The active session belongs to this document. Replacing it stops that session; completed results stay in its output history.</p><div class="cd-dialog-actions"><button data-act="close">Keep running</button><button data-act="confirm-load">Stop and load</button></div>',
      );
      return;
    }
    cancelJob(false);
    if (!models[key]) return;
    if (!replace && st.draft === null) st.draft = currentSource();
    if (replace) {
      st.draft = null;
      documentContexts = {};
    } else documentContexts.draft = captureDocument();
    st.named = {};
    if (replace) st.generation = (st.generation || 0) + 1;
    else
      editorSessions.delete(
        st.mode + ":" + (st.generation || 0) + ":reference",
      );
    st.key = key;
    st.exampleChoice = key;
    st.source = models[key].source;
    st.localFilename = null;
    st.sourceTab = st.draft === null ? "draft" : "reference";
    if (["error", "uncaptured"].includes(models[key].kind)) {
      st.revision++;
      st.problems = [];
      setEditor(currentSource());
      notice(
        models[key].kind === "error"
          ? "Invalid source loaded. Compile to review recovery; the last valid result remains visible."
          : "Catalogue source loaded. No recorded solve is available; previous results remain explicitly attached to their original source.",
      );
      log("Opened invalid-source example. Last compiled model retained.");
      render();
      persist();
      return;
    }
    if (models[key].kind !== "error") {
      st.compiledKey = key;
      st.compiled = st.source;
    }
    st.revision++;
    st.runRevision = st.revision;
    st.trace = 0;
    st.traceState = -1;
    st.instance = 0;
    st.checked = false;
    st.checkLine = "";
    st.problems = [];
    st.loadedWithoutRun = false;
    st.axisOrder = [];
    st.bindings = {
      x: 0,
      y: models[key].goals.length > 1 ? 1 : -1,
      color: models[key].goals.length > 2 ? 2 : -1,
      size: models[key].goals.length > 3 ? 3 : -1,
    };
    for (const mode of ["ide", "config", "opt"]) st.runs[mode] = newRun(mode);
    if (models[key].temporal) {
      st.runs.config.backend = "alloy";
      st.runs.config.maxint = 31;
    }
    st.runs.config.generated = Math.min(
      10,
      (models[key].configRows || models[key].rows || []).length,
    );
    setEditor(currentSource());
    notice(
      models[key].kind === "layout"
        ? models[key].provenance ||
            "Layout fixture · 553 declarations, 12 levels; values illustrate layout, not a solver result."
        : models[key].temporal && st.mode === "config"
          ? models[key].configOutcome ||
            "Recorded Alloy configurations at trace length 1. Full trace exploration remains in IDE."
          : "",
    );
    log(
      "Opened " +
        models[key].name +
        (st.draft !== null ? " as a reference. The draft is retained." : "."),
    );
    logRecord();
    render();
    persist();
  }
  function compile(after) {
    const source = currentSource(),
      targetTab = st.sourceTab,
      revision = st.revision;
    startJob(
      "compile",
      "Compiling " +
        (st.draft !== null ? targetTab + " · " : "") +
        model().name,
      () => {
        const exact = Object.entries(models).find(
          ([, m]) => norm(m.source) === norm(source),
        );
        if (exact && exact[1].kind === "uncaptured") {
          notice(
            "Source loaded. This catalogue example has no recorded compilation or solve in the mock; existing results are retained.",
          );
          log("Preview> No compiler connected for this catalogue source.");
          return;
        }
        if (exact && exact[1].kind === "error") {
          st.problems = [
            { severity: "Error", line: 33, message: exact[1].diagnostic },
          ];
          st.output = "output";
          notice(
            "Compilation failed. The last successfully compiled result remains available.",
          );
          log("Compiler> model.cfr:33:3: " + exact[1].diagnostic);
          return;
        }
        if (!exact) {
          const base = models.bike.source,
            tail = norm(source).startsWith(norm(base))
              ? norm(source).slice(norm(base).length).trim()
              : "";
          const choices = [
            ...tail.matchAll(
              /\[\s*(some|no)?\s*(aBike\.(?:Light|Rack|Bell))\s*\]/g,
            ),
          ];
          const remainder = tail
            .replace(/\[\s*(some|no)?\s*(aBike\.(?:Light|Rack|Bell))\s*\]/g, "")
            .trim();
          if (choices.length && !remainder) {
            const derived = structuredClone(models.bike);
            derived.name = "BikeConfigured.cfr";
            derived.label = "Bike · copied constraints";
            derived.source = source;
            derived.formats = {};
            derived.views = {};
            derived.rows = derived.rows.filter((d) =>
              choices.every((c) =>
                c[1] === "no" ? !d.values[c[2]] : !!d.values[c[2]],
              ),
            );
            derived.kind = "derived";
            models.configured = derived;
            st.compiledKey = "configured";
            st.compiled = source;
            st.runRevision = revision;
            st.instance = 0;
            st.problems = [];
            notice(
              "Review result: recorded Bike instances filtered by the copied feature constraints. No new solver execution.",
            );
            log(
              "Preview> " +
                derived.rows.length +
                " recorded instances satisfy the copied feature choices.",
            );
            if (after) after();
            return;
          }
          notice(
            "Draft retained. This review cannot compile arbitrary edits; displayed results belong to the last recorded source.",
          );
          log(
            "Preview> No compiler connected. Load a recorded example or restore its source to replay this workflow.",
          );
          return;
        }
        st.key = exact[0];
        st.compiledKey = exact[0];
        st.compiled = source;
        st.runRevision = revision;
        st.problems = [];
        st.connected = true;
        notice("");
        log(
          "Compiler> Recorded compilation succeeded. Existing session settings retained.",
        );
        if (exact[0].startsWith("bike") || exact[0] === "checks") {
          st.problems = [
            {
              severity: "Output unavailable",
              line: 7,
              message:
                "Alloy export does not support decimal references; Choco results remain usable.",
            },
          ];
        }
        if (st.mode === "config") run().generated = 0;
        if (after) after();
      },
    );
  }
  function runModel() {
    if (st.job) {
      cancelJob();
      return;
    }
    if (!st.connected) {
      toast("Reconnect using the Output / Problems recovery action.");
      return;
    }
    if (st.mode === "opt" && (model().temporal || !model().goals.length)) {
      toast(
        model().temporal
          ? "Temporal optimization is outside current web-tool parity."
          : "No optimization objectives in this model.",
      );
      return;
    }
    if (isDirty()) {
      compile(() => runModel());
      return;
    }
    if (model().kind === "error") {
      compile();
      return;
    }
    const mode = st.mode,
      m = resultModel();
    startJob(
      "run",
      mode === "opt"
        ? st.optimize
          ? "Optimizing " + m.name
          : "Loading model without optimization"
        : "Starting " + resolved(),
      () => {
        run().active = true;
        st.instance = 0;
        st.trace = 0;
        st.checked = false;
        st.loadedWithoutRun = mode === "opt" && !st.optimize;
        if (mode === "opt") {
          run().baseCleared = st.loadedWithoutRun;
          run().extra = [];
          run().selected = [];
        }
        if (mode === "config")
          run().generated = Math.min(st.batch, allRows().length);
        if (mode === "opt") {
          run().removed = [];
          run().complete = false;
          notice(
            st.loadedWithoutRun
              ? "Model loaded. Add a .data file to explore saved instances."
              : st.cache
                ? "Replayed cached example results. Recorded settings remain attached to this dataset."
                : "Replayed the recorded front. No live optimization was performed.",
          );
        }
        log(
          st.loadedWithoutRun
            ? "Model loaded. No optimization requested."
            : "Recorded result ready · " +
                (m.temporal && mode === "ide"
                  ? m.traces.length + " captured traces"
                  : activeRows().length + " variants") +
                " · original scope " +
                m.recordedScope +
                ".",
        );
        if (!st.loadedWithoutRun) logRecord();
      },
    );
  }
  function nextInstance() {
    if (!run().active) {
      toast("Session closed. Run to start another session.");
      return;
    }
    if (resultModel().temporal) {
      if (st.trace + 1 < (resultModel().traces?.length || 0)) {
        st.trace++;
        st.traceState = -1;
        renderIDE();
        log("Showing recorded trace " + (st.trace + 1) + ".");
        logRecord();
      } else
        toast(
          "No further trace is captured in this preview; this is not solver exhaustion.",
        );
    } else {
      if (st.instance + 1 < allRows().length) {
        st.instance++;
        renderIDE();
        log("Showing recorded instance " + allRows()[st.instance].id + ".");
        logRecord();
      } else {
        log(
          "End of recorded instances. Adjust scopes or start a new run to review that workflow.",
        );
        toast("End of recorded result set");
      }
    }
  }
  function checkAssertions() {
    if (isDirty()) {
      compile(() => checkAssertions());
      return;
    }
    st.resultView = "assertions";
    st.checkLine = $("#cd-check-line").value;
    startJob("check", "Checking assertions", () => {
      st.checked = true;
      const a = resultModel().assertions || [];
      if (!a.length) log("No assertions declared in this model.");
      else
        for (const x of a) {
          if (
            !st.checkLine ||
            Number(st.checkLine) <= 0 ||
            Number(st.checkLine) === x.line
          )
            log(
              (x.outcome === "Not recorded"
                ? "Preview> No check outcome captured for"
                : x.outcome + ":") +
                " " +
                x.expr +
                " · line " +
                x.line,
            );
        }
      if (a.some((x) => x.outcome === "Not recorded"))
        notice(
          "Coffee Machine check outcomes were not captured. “Bike · assertion checks” contains real passing and failing results.",
        );
    });
  }
  function forkTrace() {
    if (!run().active) {
      toast("Start a session first.");
      return;
    }
    const m = resultModel(),
      old = m.traces[st.trace],
      k = Math.max(0, Number($("#cd-fork-state").value) || 0);
    const same = (a, b) =>
      a.machine === b.machine &&
      a.temperature === b.temperature &&
      a.coin === b.coin &&
      a.milk === b.milk;
    const target = m.traces.findIndex(
      (t, i) =>
        i !== st.trace &&
        t.states.length > k &&
        old.states
          .slice(0, k)
          .every((s, j) => t.states[j] && same(s, t.states[j])),
    );
    if (target < 0) {
      toast(
        "No captured alternate trace preserves this prefix. Try state 5 on trace 2.",
      );
      return;
    }
    st.trace = target;
    st.traceState = k;
    renderIDE();
    log(
      "Recorded alternate trace " +
        m.traces[target].id +
        " preserves states before " +
        k +
        ".",
    );
  }
  function nextConfiguration() {
    if (!run().active) {
      toast("Start a session first.");
      return;
    }
    const m = resultModel(),
      old = m.traces[st.trace];
    const i = m.traces.findIndex(
      (t) =>
        (t.finalKey ?? t.states[0].milk) !==
        (old.finalKey ?? old.states[0].milk),
    );
    if (i < 0) {
      toast("No other final configuration captured.");
      return;
    }
    st.trace = i;
    st.traceState = -1;
    renderIDE();
    log(
      "Next recorded configuration · " +
        (m.traces[i].finalKey ??
          "milk " + (m.traces[i].states[0].milk ? "present" : "absent")) +
        ".",
    );
  }
  function getBatch() {
    if (!run().active) {
      toast("Start a session first.");
      return;
    }
    const before = generatedRows().length;
    startJob("batch", "Getting " + st.batch + " more instances", () => {
      run().generated = Math.min(allRows().length, before + st.batch);
      const got = generatedRows().length - before;
      log(
        got
          ? "Generated " +
              got +
              " of " +
              st.batch +
              " requested from the recorded set."
          : "No additional recorded instances. Existing filters and results remain available.",
      );
      if (got)
        log(
          generatedRows()
            .slice(before)
            .map((d) => d.raw)
            .join("\n"),
        );
      if (got < st.batch)
        notice(
          resultModel().configOutcome ||
            "Recorded capture ends here. " +
              generatedRows().length +
              " instances remain available; this alone does not prove solver exhaustion.",
        );
    });
  }
  function dialog(title, body) {
    closeDialog(false);
    returnFocus = document.activeElement;
    const slot = $("#cd-overlay-slot");
    slot.innerHTML =
      '<div class="cd-overlay"><section class="cd-dialog" role="dialog" aria-modal="true" aria-label="' +
      esc(title) +
      '"><div class="cd-dialog-head"><h2>' +
      esc(title) +
      '</h2><button data-act="close" aria-label="Close dialog">×</button></div><div class="cd-dialog-body">' +
      body +
      "</div></section></div>";
    Array.from(app.children).forEach((e) => {
      if (e !== slot && e.id !== "cd-toast") e.inert = true;
    });
    $('[data-act="close"]').focus();
    slot.querySelector(".cd-overlay").addEventListener("click", (e) => {
      if (e.target.classList.contains("cd-overlay")) closeDialog();
    });
  }
  function closeDialog(focus = true) {
    $("#cd-overlay-slot").innerHTML = "";
    Array.from(app.children).forEach((e) => (e.inert = false));
    if (focus && returnFocus?.isConnected) returnFocus.focus();
  }
  function settings() {
    const r = run(),
      fields =
        resultModel().declarations ||
        (resultModel().fields || []).filter((f) => !f.numeric);
    dialog(
      "Scopes & run settings",
      '<div class="cd-field-grid"><label>Scope inference<select id="cd-setting-inference"><option value="simple">Fast</option><option value="none">Disable</option></select></label><label>Default scope<input id="cd-setting-scope" type="number" min="0" value="' +
        r.scope +
        '"></label></div><div class="cd-setting-row"><label>Increase all scopes by <input id="cd-setting-delta" type="number" min="1" value="1"></label><button data-act="dialog-inc-scopes">Increase all</button></div><h3>Named clafer scopes</h3><div class="cd-setting-row"><input id="cd-named-path" type="text" list="cd-names" placeholder="Full clafer path" aria-label="Clafer name or full path"><datalist id="cd-names">' +
        fields
          .map((f) => '<option value="' + esc(f.uid || f.path) + '">')
          .join("") +
        '</datalist><input id="cd-named-value" type="number" min="0" value="1" aria-label="Named scope value"><button data-act="named-set">Set</button><button data-act="named-inc">Inc</button></div><div id="cd-named-scopes"></div>' +
        (st.mode === "opt"
          ? '<div class="cd-setting-row"><label class="cd-check"><input id="cd-scope-override" type="checkbox" ' +
            (st.scopeOverride ? "checked" : "") +
            ">Override inferred scope</label>" +
            (r.backend !== "z3"
              ? '<label class="cd-check"><input id="cd-int-override" type="checkbox" ' +
                (st.intOverride ? "checked" : "") +
                ">Override max integer</label>"
              : "") +
            "</div>"
          : "") +
        '<div class="cd-setting-row"><button data-act="force-kill">Force kill session…</button></div><p>Settings changes are retained for review. Recorded results keep their original backend and scope; this mock does not re-solve them.</p><div class="cd-dialog-actions"><button data-act="settings-save" class="cd-primary">Apply settings</button></div>',
    );
    $("#cd-setting-inference").value = st.inference;
    renderNamed();
  }
  function renderNamed() {
    const e = $("#cd-named-scopes");
    if (e)
      e.innerHTML = Object.keys(st.named).length
        ? "<table><thead><tr><th>Clafer path</th><th>Scope</th></tr></thead><tbody>" +
          Object.entries(st.named)
            .map(
              ([p, v]) =>
                '<tr><td style="text-align:left">' +
                esc(p) +
                "</td><td>" +
                v +
                "</td></tr>",
            )
            .join("") +
          "</tbody></table>"
        : '<div class="cd-caption">No individual overrides. Use compiler UIDs to distinguish repeated names.</div>';
  }
  function openDialog() {
    dialog(
      "Open model or saved results",
      '<div class="cd-setting-row"><button data-act="choose-model" class="cd-primary">Choose .cfr file</button><button data-act="load-data">Add .data instances</button></div><label class="cd-check"><input id="cd-open-replace" type="checkbox" checked>Replace editor; uncheck to keep the current draft</label><hr><label>Model URL<input id="cd-model-url" type="url" placeholder="https://…/model.cfr"></label><div class="cd-setting-row"><button data-act="open-url">Open URL</button><span class="cd-muted">Bundled example URLs can be opened locally.</span></div><p>Bundled catalogue URLs open here. Other URLs retain the draft and show the network-loading boundary of this mock.</p>',
    );
  }
  function dataDialog() {
    dialog(
      "Load saved instances",
      '<p>Load the matching model first. Adding records does not certify feasibility or Pareto optimality.</p><div class="cd-setting-row"><button data-act="choose-data" class="cd-primary">Choose .data file</button><button data-act="load-recorded-data">Use recorded .data example</button></div><label>Or paste .data records<textarea id="cd-data-text" placeholder="=== Instance 1 Begin ==="></textarea></label><div class="cd-dialog-actions"><button data-act="append-pasted-data">Append records</button></div>',
    );
  }
  function parseData(text) {
    return C.parseData(
      text,
      (resultModel().fields || []).map((f) => f.path),
    );
  }

  function appendData(text) {
    try {
      const incoming = parseData(text),
        r = run();
      const start = Math.max(0, ...allRows().map((d) => d.id));
      r.extra = r.extra.concat(
        incoming.map((d, i) => ({ ...d, id: start + i + 1, originalId: d.id })),
      );
      r.imported = true;
      r.complete = false;
      st.loadedWithoutRun = false;
      r.generated = Infinity;
      closeDialog();
      notice(
        "Imported records · model association checked against known fields; feasibility and optimality were not checked. Original records are preserved for export.",
      );
      log(
        "Loaded " +
          incoming.length +
          " saved records. Display IDs assigned after existing variants.",
      );
      render();
    } catch (e) {
      log("Data import> " + e.message);
      toast(e.message);
    }
  }
  function exportDialog(selectedOnly = false) {
    const r = run(),
      a = generatedRows(),
      working = activeRows(),
      matching = matchingRows(),
      selected = a.filter((d) => r.selected.includes(d.id));
    dialog(
      "Export variants",
      '<p>Export retains the original .data records and exact numeric values.</p><label><input name="cd-export-set" type="radio" value="all" ' +
        (!selectedOnly ? "checked" : "") +
        ">All generated / loaded records (" +
        a.length +
        ')</label><label><input name="cd-export-set" type="radio" value="working">Working set, excluding removed variants (' +
        working.length +
        ')</label><label><input name="cd-export-set" type="radio" value="matching">Matching current filters (' +
        matching.length +
        ')</label><label><input name="cd-export-set" type="radio" value="selected" ' +
        (selectedOnly ? "checked" : "") +
        ">Selected for comparison (" +
        selected.length +
        ')</label><div class="cd-dialog-actions"><button data-act="export-save" class="cd-primary">Save .data</button></div>',
    );
  }
  function axesDialog() {
    const goals = resultModel().goals;
    const options = goals
      .map(
        (g, i) =>
          '<option value="' + i + '">' + esc(g.op + " " + g.path) + "</option>",
      )
      .join("");
    dialog(
      "Bubble front dimensions",
      '<div class="cd-field-grid">' +
        [
          ["x", "X axis"],
          ["y", "Y axis"],
          ["color", "Color"],
          ["size", "Bubble size"],
        ]
          .map(
            ([id, label]) =>
              "<label>" +
              label +
              '<select id="cd-axis-' +
              id +
              '"><option value="-1">' +
              (["x", "y"].includes(id) ? "Variant index" : "None") +
              "</option>" +
              options +
              "</select></label>",
          )
          .join("") +
        '</div><p>Axis assignment changes the view, not the model’s optimization objectives.</p><div class="cd-dialog-actions"><button data-act="axes-save" class="cd-primary">Apply</button></div>',
    );
    for (const k of ["x", "y", "color", "size"])
      $("#cd-axis-" + k).value = st.bindings[k];
  }
  function parallelOptions() {
    const goals = resultModel().goals,
      order =
        st.axisOrder.length === goals.length
          ? st.axisOrder
          : goals.map((g, i) => i);
    dialog(
      "Parallel axes & scale",
      '<label>Scale<select id="cd-pc-scale"><option value="minmax">Min–Max</option><option value="zero">0–Max (including negative values)</option></select></label><h3>Axis order</h3><div id="cd-axis-order">' +
        order
          .map(
            (n, i) =>
              '<div class="cd-setting-row"><span>' +
              esc(goals[n].path) +
              '</span><span class="cd-spacer"></span><button data-order="' +
              i +
              '" data-dir="-1" ' +
              (!i ? "disabled" : "") +
              ' aria-label="Move ' +
              esc(goals[n].label) +
              ' left">←</button><button data-order="' +
              i +
              '" data-dir="1" ' +
              (i === order.length - 1 ? "disabled" : "") +
              ' aria-label="Move ' +
              esc(goals[n].label) +
              ' right">→</button></div>',
          )
          .join("") +
        '</div><p>Use the numeric objective ranges for precise keyboard filtering. Brush along chart axes with a pointer; click an axis to clear its brush.</p><div class="cd-dialog-actions"><button data-act="parallel-save" class="cd-primary">Apply scale</button></div>',
    );
    $("#cd-pc-scale").value = st.scale;
  }
  function symbolRows() {
    const lines = currentSource().split("\n"),
      stack = [],
      out = [];
    lines.forEach((line, i) => {
      const m = line.match(
        /^(\s*)(?:abstract\s+|final\s+|initial\s+|xor\s+)?([A-Za-z_]\w*)(?:\s|$)/,
      );
      if (!m || /^\s*(assert|if|then|else)\b/.test(line)) return;
      const depth = m[1].length;
      while (stack.length && stack.at(-1).depth >= depth) stack.pop();
      stack.push({ name: m[2], depth });
      out.push({
        line: i + 1,
        name: m[2],
        path: stack.map((s) => s.name).join(" / "),
      });
    });
    return out;
  }
  function renderSymbols(q = "") {
    const e = $("#cd-symbol-list");
    if (e)
      e.innerHTML =
        symbolRows()
          .filter((s) =>
            (s.name + " " + s.path).toLowerCase().includes(q.toLowerCase()),
          )
          .slice(0, 100)
          .map(
            (s) =>
              '<button data-line="' +
              s.line +
              '">' +
              esc(s.name) +
              "<small>" +
              esc(s.path) +
              " · line " +
              s.line +
              "</small></button>",
          )
          .join("") ||
        '<div class="cd-caption">No matching declarations.</div>';
  }
  function fieldDialog(path, id) {
    const f = resultModel().fields.find((f) => f.path === path),
      d = allRows().find((d) => d.id === Number(id));
    dialog(
      d ? "Variant " + d.id + " · " + f.name : f.name,
      "<h3>" +
        esc(path) +
        "</h3>" +
        (d
          ? "<label>Value<textarea readonly>" +
            esc(displayValue(d.values[path])) +
            '</textarea></label><div class="cd-caption">Original token: ' +
            esc(d.tokens?.[path] || "Layout fixture") +
            "</div>"
          : "<p>Type: " +
            esc(f.type) +
            " · nesting depth " +
            f.depth +
            "</p>") +
        '<label>Match value (case-sensitive regex; semicolon OR)<input id="cd-field-value-filter" type="text" value="' +
        esc(run().valueFilters[path] || "") +
        '" placeholder="Alternatives separated by ;"></label><input id="cd-field-path" type="hidden" value="' +
        esc(path) +
        '"><div class="cd-dialog-actions"><button data-act="field-filter-clear">Clear value filter</button><button data-act="field-filter-save" class="cd-primary">Filter generated variants</button></div>',
    );
  }
  function reviewDialog() {
    dialog(
      "Review complete workflows",
      '<p>Interactions use recorded examples. Source edits, settings and recovery states are local to this review.</p><div class="cd-review-routes">' +
        [
          [
            "bike",
            "ide",
            "Static instance exploration",
            "Next, Diff, scopes, compiler outputs",
          ],
          [
            "coffee",
            "ide",
            "Temporal exploration",
            "States, loop, Fork, Next configuration",
          ],
          [
            "checks",
            "ide",
            "Assertion counterexample",
            "Check all or a line; inspect the witness",
          ],
          [
            "bike",
            "config",
            "Configure and copy constraints",
            "Generate batches, filter, copy and export",
          ],
          [
            "car",
            "opt",
            "Four-objective tradeoffs",
            "Axes, range filters, brushing, comparison",
          ],
          [
            "car",
            "data",
            "Saved-result workflow",
            "Load model without optimizing; add .data",
          ],
          [
            "deep",
            "config",
            "Deep model navigation",
            "553 declarations; bounded indentation",
          ],
          [
            "error",
            "ide",
            "Compile-error recovery",
            "Keep the last valid result and repair source",
          ],
        ]
          .map(
            ([k, mode, title, desc]) =>
              '<button data-route="' +
              k +
              '" data-route-mode="' +
              mode +
              '"><strong>' +
              title +
              "</strong><span>" +
              desc +
              "</span></button>",
          )
          .join("") +
        '</div><div class="cd-setting-row"><button data-act="review-cancel">Review cancellation</button><button data-act="review-connection">Review connection loss</button></div>',
    );
  }
  function help() {
    dialog(
      "Using " +
        { ide: "IDE", config: "Configurator", opt: "Optimization" }[st.mode],
      "<p>" +
        esc(
          fixtures.help[
            { ide: "IDE", config: "Configurator", opt: "Optimization" }[st.mode]
          ],
        ) +
        '</p><h3>Keep the operations distinct</h3><p>Filter changes what is shown. Select chooses comparison variants. Remove changes the working set. Get instances appends a batch. Reload resets generation while preserving settings.</p><h3>Review boundaries</h3><p>The examples and diagrams are recorded from the current 0.6.1 tools. The target is 0.6.2. Arbitrary edits and changed bounds require a connected compiler/solver; the mock never treats replayed data as a new solve.</p><div class="cd-setting-row"><a href="https://gsdlab.github.io/clafer-website/" target="_blank" rel="noopener">Language & tools</a><a href="https://github.com/gsdlab/ClaferIDE" target="_blank" rel="noopener">Current IDE</a><a href="https://wiselab.uwaterloo.ca/modelwiki/" target="_blank" rel="noopener">Model Wiki</a></div>',
    );
  }
  function layoutDialog() {
    dialog(
      "Workspace layout",
      '<label>Source width<input id="cd-layout-source" type="range" min="27" max="48" value="' +
        st.sourceWidth +
        '"><output id="cd-layout-source-value">' +
        st.sourceWidth +
        '%</output></label><label>Output height<input id="cd-layout-output" type="range" min="125" max="360" value="' +
        st.outputHeight +
        '"><output id="cd-layout-output-value">' +
        st.outputHeight +
        ' px</output></label><p>Drag the dividers, or focus them and use arrow keys. Source and output stay visible when widening a result view.</p><div class="cd-dialog-actions"><button data-act="reset-layout">Restore default layout</button><button data-act="close" class="cd-primary">Done</button></div>',
    );
  }
  function validateNumber(el, min = 0) {
    const n = Number(el.value);
    if (!Number.isFinite(n) || n < min) {
      toast("Enter a number of at least " + min + ".");
      return null;
    }
    return n;
  }
  app.addEventListener("click", (e) => {
    const b = e.target.closest("button,a,[data-line-select]");
    if (!b || !app.contains(b)) return;
    if (b.dataset.mode) {
      switchMode(b.dataset.mode);
      return;
    }
    if (b.dataset.sourceTab) {
      switchDocument(b.dataset.sourceTab);
      return;
    }
    if (b.dataset.resultView) {
      st.resultView = b.dataset.resultView;
      renderIDE();
      return;
    }
    if (b.dataset.output) {
      st.output = b.dataset.output;
      renderOutput();
      return;
    }
    if (b.dataset.state) {
      st.traceState = Number(b.dataset.state);
      renderIDE();
      return;
    }
    if (b.dataset.line) {
      lineJump(Number(b.dataset.line));
      return;
    }
    if (b.dataset.select || b.dataset.lineSelect) {
      setSelection(Number(b.dataset.select || b.dataset.lineSelect));
      return;
    }
    if (b.dataset.counterexample) {
      st.instance = allRows().findIndex(
        (d) => d.id === Number(b.dataset.counterexample),
      );
      st.resultView = "text";
      st.diff = false;
      render();
      log("Showing the recorded counterexample for the failed assertion.");
      return;
    }
    if (b.dataset.collapse) {
      const p = b.dataset.collapse,
        r = run();
      r.collapsed = r.collapsed.includes(p)
        ? r.collapsed.filter((x) => x !== p)
        : r.collapsed.concat(p);
      renderMatrix();
      return;
    }
    if (b.dataset.sort) {
      const p = b.dataset.sort,
        r = run();
      r.sort =
        r.sort?.path === p
          ? r.sort.dir === 1
            ? { path: p, dir: -1 }
            : null
          : { path: p, dir: 1 };
      r.colPage = 0;
      renderResults();
      return;
    }
    if (b.dataset.remove) {
      const id = Number(b.dataset.remove);
      run().removed.push(id);
      run().selected = run().selected.filter((x) => x !== id);
      st.lastRemoved.push({ mode: st.mode, id });
      renderResults();
      toast("Variant removed from working set. Undo is available.");
      return;
    }
    if (b.dataset.cell || b.dataset.field) {
      fieldDialog(b.dataset.cell || b.dataset.field, b.dataset.variant);
      return;
    }
    if (b.dataset.inspectVariant) {
      const d = allRows().find(
        (x) => x.id === Number(b.dataset.inspectVariant),
      );
      dialog(
        "Variant " + d.id,
        '<textarea readonly style="min-height:330px">' +
          esc(d.raw) +
          '</textarea><div class="cd-dialog-actions"><button data-copy-variant="' +
          d.id +
          '">Copy record</button></div>',
      );
      return;
    }
    if (b.dataset.copyVariant) {
      copy(allRows().find((x) => x.id === Number(b.dataset.copyVariant)).raw);
      return;
    }
    if (b.dataset.order) {
      const goals = resultModel().goals;
      if (st.axisOrder.length !== goals.length)
        st.axisOrder = goals.map((g, i) => i);
      const at = Number(b.dataset.order),
        to = at + Number(b.dataset.dir);
      [st.axisOrder[at], st.axisOrder[to]] = [
        st.axisOrder[to],
        st.axisOrder[at],
      ];
      parallelOptions();
      drawCharts();
      return;
    }
    if (b.dataset.route) {
      const mode = b.dataset.routeMode;
      closeDialog();
      st.mode = mode === "data" ? "opt" : mode;
      loadModel(b.dataset.route, true);
      if (mode === "data") {
        st.optimize = false;
        st.loadedWithoutRun = true;
        run().baseCleared = true;
        run().selected = [];
        notice(
          "Model loaded without optimization. Add a .data file or use the recorded .data example.",
        );
        render();
        dataDialog();
      }
      if (b.dataset.route === "checks") {
        st.checked = false;
        st.resultView = "assertions";
        renderIDE();
      }
      return;
    }
    const act = b.dataset.act;
    if (!act) return;
    if (act === "close") {
      closeDialog();
      return;
    }
    if (act === "confirm-load") {
      const p = st.pendingLoad;
      closeDialog();
      cancelJob();
      loadModel(p.key, p.replace);
      return;
    }
    if (act === "stop-switch") {
      closeDialog();
      cancelJob();
      switchMode(st.pendingMode);
      return;
    }
    if (act === "open") openDialog();
    else if (act === "save-source")
      download(
        currentSource(),
        st.draft !== null && st.sourceTab === "draft"
          ? "Draft.cfr"
          : st.localFilename || model().name,
      );
    else if (act === "load-example") submitExample();
    else if (act === "copy-url") {
      const m = catalogueSelection();
      m?.publicURL
        ? copy(m.publicURL)
        : toast("This review fixture has no published URL.");
    } else if (act === "copy-import") {
      const m = catalogueSelection();
      if (m) copy("//# OPTIONS --import=Examples/" + m.url);
    } else if (act === "find") {
      if (editor) {
        editor.execCommand("find");
      } else {
        $("#cd-source-fallback").focus();
        toast("Use the browser or editor text search.");
      }
    } else if (act === "fold") {
      if (editor) {
        folded = !folded;
        folded ? editor.session.foldAll() : editor.session.unfold();
      } else toast("Folding becomes available when the code editor loads.");
    } else if (act === "symbols") {
      dialog(
        "Go to declaration",
        '<input id="cd-symbol-search" type="search" placeholder="Name or full path…" aria-label="Find declaration"><div id="cd-symbol-list" class="cd-symbol-list"></div><div class="cd-caption">Source-text navigation in this preview; no permanent outline.</div>',
      );
      renderSymbols();
      $("#cd-symbol-search").focus();
    } else if (act === "compile") compile();
    else if (act === "run") runModel();
    else if (act === "quit") {
      cancelJob(false);
      run().active = false;
      log(
        "Session closed. Source, output and existing results remain available.",
      );
      renderHeader();
    } else if (act === "cancel") cancelJob();
    else if (act === "force-kill")
      dialog(
        "Force kill solver session?",
        '<p>Terminate the session immediately. Completed results, source and output remain available.</p><div class="cd-dialog-actions"><button data-act="close">Keep session</button><button data-act="kill-confirm">Force kill</button></div>',
      );
    else if (act === "kill-confirm") {
      cancelJob(false);
      run().active = false;
      closeDialog();
      log(
        "Solver session force-killed in the preview. Completed results retained.",
      );
      renderHeader();
    } else if (act === "settings") settings();
    else if (act === "set-scope") {
      const n = validateNumber($("#cd-scope"));
      if (n !== null) {
        run().scope = n;
        log(
          "Requested default scope: " +
            n +
            ". Recorded result scopes are unchanged.",
        );
        toast("Default scope setting saved");
      }
    } else if (act === "inc-scopes") {
      const n = validateNumber($("#cd-scope-delta"), 1);
      if (n !== null) {
        run().scope += n;
        for (const p in st.named) st.named[p] += n;
        renderHeader();
        log("Requested: increase all scopes by " + n + ".");
      }
    } else if (act === "set-int") {
      const n = validateNumber($("#cd-maxint"));
      if (n !== null) {
        run().maxint = n;
        log("Requested maximum integer: " + n + ".");
      }
    } else if (act === "dialog-inc-scopes") {
      const n = validateNumber($("#cd-setting-delta"), 1);
      if (n !== null) {
        run().scope += n;
        $("#cd-setting-scope").value = run().scope;
        for (const p in st.named) st.named[p] += n;
        renderNamed();
      }
    } else if (act === "named-set" || act === "named-inc") {
      const path = $("#cd-named-path").value.trim(),
        n = validateNumber($("#cd-named-value"));
      if (!path || n === null) {
        toast("Choose a compiler identifier and scope.");
        return;
      }
      const known = resultModel().declarations || resultModel().fields || [];
      if (!known.some((f) => (f.uid || f.path) === path)) {
        toast(
          "Choose a declared compiler UID; ambiguous short names are not accepted.",
        );
        return;
      }
      st.named[path] =
        act === "named-set" ? n : (st.named[path] ?? run().scope) + n;
      renderNamed();
    } else if (act === "settings-save") {
      const n = validateNumber($("#cd-setting-scope"));
      if (n === null) return;
      run().scope = n;
      st.inference = $("#cd-setting-inference").value;
      if ($("#cd-scope-override"))
        st.scopeOverride = $("#cd-scope-override").checked;
      if ($("#cd-int-override")) st.intOverride = $("#cd-int-override").checked;
      closeDialog();
      renderHeader();
      log(
        "Run settings saved for review. Recorded dataset retains original effective settings.",
      );
    } else if (act === "next") nextInstance();
    else if (act === "check") checkAssertions();
    else if (act === "fork") forkTrace();
    else if (act === "next-config") nextConfiguration();
    else if (act === "trace-length") {
      const n = validateNumber($("#cd-trace-length"), 1);
      if (n !== null) {
        log(
          "Requested maximum trace length: " +
            n +
            ". Recorded traces retain their original bound of 10.",
        );
        toast("Trace length setting saved");
      }
    } else if (act === "model-info") {
      st.output = "output";
      log(
        resultModel().modelInfo ||
          "Clafer Model · compiler UID mapping\n" +
            (resultModel().formats?.rich_explicit_clafer?.result ||
              "No recorded mapping for this source.") +
            "\nRequested scope: " +
            run().scope +
            "\nRequested overrides: " +
            JSON.stringify(st.named),
      );
    } else if (act === "reload") {
      startJob("reload", "Reloading model with retained settings", () => {
        st.instance = 0;
        st.trace = 0;
        if (st.mode === "config") {
          run().generated = 0;
          run().filters = {};
          run().removed = [];
        }
        log(
          "Reloaded recorded model. Scopes/settings retained" +
            (st.mode === "config" ? "; generation reset." : "."),
        );
      });
    } else if (act === "show-graph-instance") {
      st.instance = Math.max(
        0,
        allRows().findIndex((d) => d.id === Number(b.dataset.id)),
      );
      renderIDE();
    } else if (act === "download-solution") {
      const m = resultModel(),
        graph = m.temporal
          ? st.diff
            ? m.traces[st.trace]?.graphDiff || m.traces[st.trace]?.graph
            : m.traces[st.trace]?.graph
          : (st.diff
              ? m.graphsDiff?.[allRows()[st.instance]?.id]
              : m.graphs?.[allRows()[st.instance]?.id]) ||
            m.graphs?.[allRows()[st.instance]?.id] ||
            ((m.name === "BikeChecks.cfr" ? 3 : 1) ===
            allRows()[st.instance]?.id
              ? m.views?.solution_graph_format
              : null);
      if (graph)
        download(
          graph,
          m.name.replace(".cfr", "-recorded-solution.svg"),
          "image/svg+xml",
        );
      else toast("No recorded graph available.");
    } else if (act === "download-format") {
      const f = resultModel().formats[st.format];
      if (f?.message === "OK")
        download(
          f.result,
          resultModel().name.replace(".cfr", f.fileSuffix || ".txt"),
        );
    } else if (act === "batch") getBatch();
    else if (act === "reset-filters") resetFilters();
    else if (act === "distinct") {
      run().distinct = !run().distinct;
      renderMatrix();
    } else if (act === "row-prev" || act === "row-next") {
      run().rowPage += act === "row-next" ? 1 : -1;
      renderMatrix();
    } else if (act === "col-prev" || act === "col-next") {
      run().colPage += act === "col-next" ? 1 : -1;
      renderMatrix();
    } else if (act === "undo-remove") {
      const last = st.lastRemoved.pop();
      if (last) {
        st.runs[last.mode].removed = st.runs[last.mode].removed.filter(
          (id) => id !== last.id,
        );
        renderResults();
      }
    } else if (act === "copy-constraints") copy(constraintText());
    else if (act === "export") exportDialog();
    else if (act === "save-selected") exportDialog(true);
    else if (act === "export-save") {
      const choice = $('input[name="cd-export-set"]:checked').value,
        rows =
          choice === "matching"
            ? matchingRows()
            : choice === "working"
              ? activeRows()
              : choice === "selected"
                ? allRows().filter((d) => run().selected.includes(d.id))
                : generatedRows();
      if (!rows.length) {
        toast("This export set is empty.");
        return;
      }
      closeDialog();
      download(
        rows.map((d) => d.raw).join("\n"),
        resultModel().name.replace(".cfr", "-" + choice + ".data"),
      );
    } else if (act === "clear-selection") {
      run().selected = [];
      renderResults();
    } else if (act === "spider") {
      dialog(
        "Spider chart · selected variants",
        '<div id="cd-spider-expanded" class="cd-plot" style="height:340px;flex:none"></div><p>Legacy common raw scale: negative values clamp to zero; the shared maximum is at least 10. No objective is reversed. Exact values remain in the comparison table.</p>',
      );
      const p = $("#cd-spider-expanded");
      p.innerHTML = spiderSVG(resultModel().goals, p.clientWidth, 340);
    } else if (act === "axes") axesDialog();
    else if (act === "axes-save") {
      for (const k of ["x", "y", "color", "size"])
        st.bindings[k] = Number($("#cd-axis-" + k).value);
      closeDialog();
      drawCharts();
    } else if (act === "parallel-options") parallelOptions();
    else if (act === "parallel-save") {
      st.scale = $("#cd-pc-scale").value;
      closeDialog();
      drawCharts();
    } else if (act === "load-data") dataDialog();
    else if (act === "choose-model") {
      st.pendingFile = "model";
      st.fileReplace = $("#cd-open-replace")?.checked ?? true;
      $("#cd-file-input").accept = ".cfr,text/plain";
      $("#cd-file-input").click();
    } else if (act === "choose-data") {
      st.pendingFile = "data";
      $("#cd-file-input").accept = ".data,text/plain";
      $("#cd-file-input").click();
    } else if (act === "append-pasted-data")
      appendData($("#cd-data-text").value);
    else if (act === "load-recorded-data") {
      const raw = resultModel()
        .rows.map((d) => d.raw)
        .join("\n");
      appendData(raw);
    } else if (act === "open-url")
      openModelURL(
        $("#cd-model-url").value.trim(),
        $("#cd-open-replace").checked,
      );
    else if (act === "field-filter-clear" || act === "field-filter-save") {
      const path = $("#cd-field-path").value;
      if (act === "field-filter-clear") delete run().valueFilters[path];
      else {
        const value = $("#cd-field-value-filter").value;
        try {
          C.valueMatches("", value);
        } catch {
          toast("Invalid regular expression. The previous filter is retained.");
          return;
        }
        run().valueFilters[path] = value;
      }
      closeDialog();
      renderResults();
    } else if (act === "copy-export") copy(st.preparedExport.text);
    else if (act === "select-export") $("#cd-export-preview").select();
    else if (act === "copy-output") copy(st.logs.join("\n"));
    else if (act === "save-output")
      download(st.logs.join("\n"), "clafer-output.txt");
    else if (act === "clear-output")
      dialog(
        "Clear output?",
        '<p>Clear the console text. Source and generated results remain available.</p><div class="cd-dialog-actions"><button data-act="close">Keep output</button><button data-act="clear-output-confirm" class="cd-primary">Clear output</button></div>',
      );
    else if (act === "clear-output-confirm") {
      st.logs = [];
      closeDialog();
      renderOutput();
    } else if (act === "expand-output") {
      st.outputHeight = st.outputHeight < 300 ? 330 : 180;
      renderHeader();
    } else if (act === "focus-result") {
      st.sourceWidth = st.sourceWidth > 28 ? 28 : 34;
      renderHeader();
      requestAnimationFrame(drawCharts);
    } else if (act === "layout") layoutDialog();
    else if (act === "reset-layout") {
      st.sourceWidth = 34;
      st.outputHeight = 180;
      closeDialog();
      render();
    } else if (act === "review") reviewDialog();
    else if (act === "help") help();
    else if (act === "review-cancel") {
      closeDialog();
      startJob(
        "run",
        "Long-running example operation",
        () => log("Example operation completed."),
        12000,
      );
    } else if (act === "review-connection") {
      closeDialog();
      cancelJob(false);
      st.connected = false;
      st.problems = [
        {
          severity: "Connection",
          message:
            "Connection interrupted. The draft and completed results were retained.",
          retry: true,
        },
      ];
      st.output = "output";
      render();
    } else if (act === "retry") {
      st.connected = true;
      st.problems = st.problems.filter((p) => !p.retry);
      st.output = "output";
      log(
        "Preview connection restored. Previous results remain; rerun explicitly when ready.",
      );
      render();
    }
    persist();
  });
  app.addEventListener("change", (e) => {
    const t = e.target;
    if (t.id === "cd-example") st.exampleChoice = t.value;
    if (t.id === "cd-backend") {
      run().backend = t.value;
      run().maxint = t.value === "alloy" ? 31 : 127;
      if (model().temporal && st.mode === "config") run().backend = "alloy";
      renderHeader();
      notice(
        "Requested backend changed. Recorded data remains associated with its original solver.",
      );
    }
    if (t.id === "cd-diff") {
      st.diff = t.checked;
      renderIDE();
    }
    if (t.id === "cd-format") {
      st.format = t.value;
      renderArtifact();
    }
    if (t.id === "cd-batch") {
      st.batch = Math.max(1, Math.floor(Number(t.value) || 1));
    }
    if (t.id === "cd-use-cache") st.cache = t.checked;
    if (t.id === "cd-do-optimize") {
      st.optimize = t.checked;
      renderHeader();
    }
    if (t.id === "cd-follow") st.follow = t.checked;
    if (t.dataset.presence) {
      if (t.value === "any") delete run().filters[t.dataset.presence];
      else run().filters[t.dataset.presence] = t.value;
      run().colPage = 0;
      renderResults();
    }
    if (t.dataset.change === "qualities") {
      run().qualities = t.checked;
      run().rowPage = 0;
      renderMatrix();
    }
    if (t.dataset.range) {
      const v = t.value.trim();
      if (v !== "" && !C.rational(v)) {
        toast("Enter a numeric range bound or leave it blank.");
        return;
      }
      const path = t.dataset.range;
      run().ranges[path] ??= {};
      run().ranges[path][t.dataset.bound] = v;
      run().colPage = 0;
      renderMatrix();
      renderComparison();
      drawCharts();
    }
    if (t.id === "cd-file-input" && t.files[0]) {
      const file = t.files[0];
      file.text().then((text) => {
        if (st.pendingFile === "data") appendData(text);
        else {
          const known = Object.entries(models).find(
            ([, m]) => norm(m.source) === norm(text),
          );
          if (known) {
            closeDialog();
            loadModel(known[0], st.fileReplace);
          } else {
            if (!st.fileReplace) st.draft = currentSource();
            st.source = text;
            st.localFilename = file.name;
            st.sourceTab = st.draft === null ? "draft" : "reference";
            st.revision++;
            closeDialog();
            setEditor(currentSource());
            notice(
              "Local source opened. Previous recorded results remain; arbitrary compilation is unavailable in this review.",
            );
            renderSourceStatus();
            renderHeader();
            $("#cd-filename").textContent = file.name;
            log("Opened local source " + file.name + ".");
          }
        }
        t.value = "";
      });
    }
    persist();
  });
  app.addEventListener("input", (e) => {
    const t = e.target;
    if (t.dataset.change === "row-search") {
      const pos = t.selectionStart;
      run().search = t.value;
      run().rowPage = 0;
      renderMatrix();
      const n = $(
        st.mode === "config"
          ? '#cd-config-matrix [data-change="row-search"]'
          : '#cd-opt-matrix [data-change="row-search"]',
      );
      n.focus();
      n.setSelectionRange(pos, pos);
    }
    if (t.id === "cd-symbol-search") renderSymbols(t.value);
    if (t.id === "cd-layout-source") {
      st.sourceWidth = Number(t.value);
      $("#cd-layout-source-value").textContent = t.value + "%";
      renderHeader();
      drawCharts();
    }
    if (t.id === "cd-layout-output") {
      st.outputHeight = Number(t.value);
      $("#cd-layout-output-value").textContent = t.value + " px";
      renderHeader();
      drawCharts();
    }
  });
  app.addEventListener("keydown", (e) => {
    const d = $(".cd-dialog");
    if (d) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeDialog();
        return;
      }
      if (e.key === "Tab") {
        const list = [
          ...d.querySelectorAll("button,input,select,textarea,a[href]"),
        ].filter((e) => !e.disabled && e.type !== "hidden");
        if (e.shiftKey && document.activeElement === list[0]) {
          e.preventDefault();
          list.at(-1).focus();
        } else if (!e.shiftKey && document.activeElement === list.at(-1)) {
          e.preventDefault();
          list[0].focus();
        }
      }
    }
    if (e.target.dataset.resize) {
      if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
        e.preventDefault();
        if (e.target.dataset.resize === "source")
          st.sourceWidth = Math.max(
            27,
            Math.min(48, st.sourceWidth + (e.key === "ArrowLeft" ? -2 : 2)),
          );
        else
          st.outputHeight = Math.max(
            125,
            Math.min(360, st.outputHeight + (e.key === "ArrowUp" ? 20 : -20)),
          );
        render();
        persist();
      }
    }
  });
  app.addEventListener("pointerdown", (e) => {
    const handle = e.target.closest("[data-resize]");
    if (handle) {
      const rect = $(".cd-workspace").getBoundingClientRect(),
        y = e.clientY,
        start = st.outputHeight;
      handle.setPointerCapture(e.pointerId);
      const move = (ev) => {
        if (handle.dataset.resize === "source")
          st.sourceWidth = Math.max(
            27,
            Math.min(48, ((ev.clientX - rect.left) / rect.width) * 100),
          );
        else
          st.outputHeight = Math.max(
            125,
            Math.min(360, start + y - ev.clientY),
          );
        renderHeader();
        drawCharts();
      };
      const up = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        persist();
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      return;
    }
    const brush = e.target.closest("[data-brush]");
    if (brush) {
      const svg = brush.closest("svg"),
        rect = svg.getBoundingClientRect(),
        start = e.clientY,
        top = Number(brush.dataset.top),
        bottom = Number(brush.dataset.bottom),
        min = Number(brush.dataset.min),
        max = Number(brush.dataset.max),
        path = brush.dataset.brush;
      brush.setPointerCapture(e.pointerId);
      const finish = (ev) => {
        brush.removeEventListener("pointerup", finish);
        const toValue = (y) =>
          max -
          Math.max(0, Math.min(1, (y - rect.top - top) / (bottom - top))) *
            (max - min);
        if (Math.abs(ev.clientY - start) < 4) delete run().ranges[path];
        else
          run().ranges[path] = {
            min: Math.min(toValue(start), toValue(ev.clientY)).toFixed(2),
            max: Math.max(toValue(start), toValue(ev.clientY)).toFixed(2),
          };
        renderResults();
        persist();
      };
      brush.addEventListener("pointerup", finish);
    }
  });
  app.addEventListener("pointerover", (e) => {
    const t = e.target.closest(
      "[data-select],[data-line-select],[data-variant]",
    );
    if (!t) return;
    const id = t.dataset.select || t.dataset.lineSelect || t.dataset.variant;
    $$("[data-select],[data-highlight-variant],[data-variant]").forEach((n) =>
      n.classList.toggle(
        "cd-hovered",
        (n.dataset.select ||
          n.dataset.highlightVariant ||
          n.dataset.variant) === id,
      ),
    );
  });
  app.addEventListener("pointerout", (e) => {
    if (!e.target.closest("[data-select],[data-line-select],[data-variant]"))
      return;
    $$(".cd-hovered").forEach((n) => n.classList.remove("cd-hovered"));
  });
  $("#cd-output-log").addEventListener(
    "wheel",
    (e) => {
      if (e.deltaY < 0) {
        st.follow = false;
        $("#cd-follow").checked = false;
      }
    },
    { passive: true },
  );
  let lastSize = "";
  if (window.ResizeObserver)
    new ResizeObserver(async () => {
      const p = $("#cd-scatter"),
        size = p.clientWidth + ":" + p.clientHeight;
      if (size !== lastSize) {
        lastSize = size;
        requestAnimationFrame(drawCharts);
      }
      editor?.resize();
    }).observe($(".cd-workspace"));
  __ENHANCEMENTS__;
  setEditor(currentSource());
  render();
  logRecord();
  initEditor();
  if (st.showWelcome) help();
  let attempts = 0;
  const initTimer = setInterval(async () => {
    initEditor();
    if (editor || ++attempts > 40) clearInterval(initTimer);
  }, 200);
  window.addEventListener("openai:set_globals", (e) => {
    if (e.detail?.globals?.widgetState) {
      if (
        writtenStates.has(
          JSON.stringify(e.detail.globals.widgetState.privateContent),
        )
      )
        return;
      restore(e.detail.globals.widgetState);
      setEditor(currentSource());
      render();
    }
  });
  if (globalThis.Tweak) {
    const layout = {
      source: st.sourceWidth,
      output: st.outputHeight,
      height: st.height,
    };
    const tweak = new Tweak({
      container: app,
      onChange: () => {
        st.sourceWidth = layout.source;
        st.outputHeight = layout.output;
        st.height = layout.height;
        render();
      },
    });
    tweak.addSlider(layout, "source", {
      min: 27,
      max: 48,
      unit: "%",
      label: "Source width",
    });
    tweak.addSlider(layout, "output", {
      min: 125,
      max: 360,
      unit: "px",
      label: "Output height",
    });
    tweak.addSlider(layout, "height", {
      min: 850,
      max: 1200,
      unit: "px",
      label: "Workspace height",
    });
  }
})();
