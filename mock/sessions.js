// [impl->req~mock-document-target~1]
// [impl->req~mock-session-isolation~1]
let documentContexts = {},
  modeContexts = {},
  editorSessions = new Map(),
  generation = 0;
const documentFields = [
  "compiled",
  "compiledKey",
  "runRevision",
  "instance",
  "trace",
  "traceState",
  "checked",
  "checkLine",
  "problems",
  "runs",
  "named",
  "logs",
  "job",
  "connected",
  "resultView",
  "format",
  "loadedWithoutRun",
  "revision",
  "inference",
  "scopeOverride",
  "intOverride",
  "cache",
  "optimize",
  "bindings",
  "axisOrder",
  "scale",
  "batch",
];
function captureDocument() {
  return Object.fromEntries(
    documentFields.map((k) => [
      k,
      k === "job" ? st[k] : structuredClone(st[k]),
    ]),
  );
}
function captureMode() {
  const { job, ...plain } = st;
  return {
    state: { ...structuredClone(plain), job },
    documents: documentContexts,
  };
}
function activateMode(mode) {
  modeContexts[st.mode] = captureMode();
  const next = modeContexts[mode];
  if (next) {
    Object.assign(st, next.state);
    documentContexts = next.documents;
  } else {
    const { job, ...plain } = initialMode;
    Object.assign(st, structuredClone(plain), { mode, job: null });
    documentContexts = {};
  }
  st.mode = mode;
}
function switchMode(mode) {
  if (mode === st.mode) return;
  activateMode(mode);
  setEditor(currentSource());
  render();
  persist();
}
function switchDocument(tab) {
  if (tab === st.sourceTab) return;
  documentContexts[st.sourceTab] = captureDocument();
  const next = documentContexts[tab];
  st.sourceTab = tab;
  if (next) Object.assign(st, next);
  else {
    st.job = null;
    st.named = {};
    st.problems = [];
    st.logs = ["Target: " + tab + " · retained source"];
    st.compiled = "";
    st.compiledKey = st.key;
    for (const m of ["ide", "config", "opt"]) st.runs[m] = newRun(m);
  }
  setEditor(currentSource());
  render();
}
function setEditor(value) {
  settingEditor = true;
  if (editor) {
    const id = st.mode + ":" + (st.generation || 0) + ":" + st.sourceTab;
    let session = editorSessions.get(id);
    if (!session) {
      session = ace.createEditSession(value);
      session.setMode(editor.session.getMode());
      session.on("change", () => {
        if (!settingEditor && editor.session === session)
          sourceChanged(session.getValue());
      });
      editorSessions.set(id, session);
    }
    editor.setSession(session);
    if (session.getValue() !== value) session.setValue(value);
    editor.setReadOnly(false);
  } else $("#cd-source-fallback").value = value;
  settingEditor = false;
}
const initialMode = structuredClone({ ...st, job: null });
function startJob(type, label, fn, delay = 1400) {
  if (st.job) return;
  const token = { type, label, mode: st.mode, tab: st.sourceTab };
  st.job = token;
  renderHeader();
  log(label + " · preview playback");
  token.timer = setTimeout(() => {
    const visibleMode = st.mode,
      visibleTab = st.sourceTab;
    renderingSuspended = true;
    if (token.mode !== st.mode) activateMode(token.mode);
    if (token.tab !== st.sourceTab) switchDocument(token.tab);
    if (st.job === token) {
      st.job = null;
      fn();
    }
    if (token.tab !== visibleTab && token.mode === visibleMode)
      switchDocument(visibleTab);
    if (token.mode !== visibleMode) activateMode(visibleMode);
    renderingSuspended = false;
    setEditor(currentSource());
    render();
  }, delay);
}
function cancelJob(announce = true) {
  if (!st.job) return;
  clearTimeout(st.job.timer);
  const label = st.job.label;
  st.job = null;
  if (announce) {
    log(label + " cancelled. Completed results retained.");
    toast("Cancelled");
  }
  renderHeader();
}

// [impl->req~mock-visible-anchors~1]
function pauseFollow() {
  st.follow = false;
  $("#cd-follow").checked = false;
}
$("#cd-output-log").addEventListener("pointerdown", pauseFollow);
$("#cd-output-log").addEventListener("keydown", (e) => {
  if (["ArrowUp", "PageUp", "Home"].includes(e.key)) pauseFollow();
});
document.addEventListener("selectionchange", () => {
  const selection = document.getSelection();
  if (
    selection &&
    !selection.isCollapsed &&
    $("#cd-output-log").contains(selection.anchorNode)
  )
    pauseFollow();
});

// [impl->req~mock-chart-semantics~1]
app.addEventListener("dragstart", (e) => {
  const t = e.target.closest("[data-goal-drag]");
  if (t) e.dataTransfer.setData("text/plain", t.dataset.goalDrag);
});
app.addEventListener("dragover", (e) => {
  if (e.target.closest("[data-drop-axis]")) e.preventDefault();
});
app.addEventListener("drop", (e) => {
  const t = e.target.closest("[data-drop-axis]");
  if (!t) return;
  e.preventDefault();
  const index = Number(e.dataTransfer.getData("text/plain"));
  if (!Number.isInteger(index) || !resultModel().goals[index]) return;
  st.bindings[t.dataset.dropAxis] = index;
  if (
    resultModel().goals.length === 1 &&
    ["x", "y"].includes(t.dataset.dropAxis)
  ) {
    st.bindings[t.dataset.dropAxis === "x" ? "y" : "x"] = -1;
  }
  drawCharts();
});
app.addEventListener("pointerdown", (e) => {
  const axis = e.target.closest("[data-axis-order]");
  if (!axis) return;
  const index = Number(axis.dataset.axisOrder),
    svg = axis.closest("svg"),
    rect = svg.getBoundingClientRect(),
    goals = resultModel().goals;
  axis.setPointerCapture(e.pointerId);
  axis.addEventListener(
    "pointerup",
    (ev) => {
      const order =
        st.axisOrder.length === goals.length
          ? st.axisOrder.slice()
          : goals.map((_, i) => i);
      const from = order.indexOf(index),
        to = Math.max(
          0,
          Math.min(
            goals.length - 1,
            Math.round(
              ((ev.clientX - rect.left - 16) / (rect.width - 32)) *
                goals.length,
            ) - 1,
          ),
        );
      order.splice(from, 1);
      order.splice(to, 0, index);
      st.axisOrder = order;
      drawCharts();
    },
    { once: true },
  );
});

// These are interface outcome fixtures, never solver evidence.
const outcomeCases = {
  infeasible: [
    "Bounded infeasible",
    "No instance within the specified scope. This is not global inconsistency.",
  ],
  exhausted: [
    "Enumeration exhausted",
    "The solver exhausted this finite search; completed instances remain available.",
  ],
  vacuity: [
    "Vacuous assertion",
    "No premise witness within these bounds. The assertion is not labelled a substantive success.",
  ],
  inconclusive: [
    "Inconclusive",
    "The solver did not establish the requested result. Retain the diagnostic and partial records.",
  ],
  partial: [
    "Partial Pareto front",
    "Optimization stopped before completeness was established. These are candidates, not a certified complete front.",
  ],
  timeout: [
    "Solver timeout",
    "The solving time limit expired. Completed records remain available; no unsatisfiable conclusion.",
  ],
  encoding: [
    "Encoding timeout",
    "Encoding exceeded its budget before solving completed. No feasibility conclusion.",
  ],
  cachemiss: [
    "Cache miss",
    "No matching source, options and tool-version key. A fresh run is required.",
  ],
  stalecache: [
    "Stale cache",
    "Cached data belongs to different source or settings. It is not substituted for this run.",
  ],
  backend: [
    "Backend error",
    "The solver process failed. Source, output and completed records are retained.",
  ],
  upload: [
    "Upload error",
    "The model could not be loaded. The existing document and results are retained.",
  ],
};
function showOutcome(key) {
  const [title, message] = outcomeCases[key];
  closeDialog();
  run().complete = false;
  run().outcome = title;
  if (key === "infeasible") {
    run().baseCleared = true;
    run().extra = [];
  }
  if (key === "partial") run().selected = [];
  st.problems = [{ severity: title, message: "UI scenario: " + message }];
  notice("UI scenario · " + title + " · " + message);
  log("Simulated outcome> " + title + "\n" + message);
  render();
}
app.addEventListener("click", (e) => {
  const b = e.target.closest("[data-outcome]");
  if (b) showOutcome(b.dataset.outcome);
});

function caseRoutes() {
  return Object.entries(models)
    .filter(
      ([k, m]) =>
        m.kind !== "uncaptured" &&
        !["bike", "car", "checks", "error", "coffee", "deep"].includes(k),
    )
    .map(
      ([key, m]) =>
        '<button data-route="' +
        key +
        '" data-route-mode="' +
        (m.goals.length ? "opt" : "config") +
        '"><strong>' +
        esc(m.label) +
        "</strong><span>" +
        esc(m.provenance || "UI fixture") +
        "</span></button>",
    )
    .join("");
}
const originalReview = reviewDialog;
reviewDialog = function () {
  originalReview();
  $(".cd-review-routes").insertAdjacentHTML("beforeend", caseRoutes());
  $(".cd-dialog-body").insertAdjacentHTML(
    "beforeend",
    '<h3>Incomplete and failure outcomes · simulated UI cases</h3><div class="cd-review-routes">' +
      Object.entries(outcomeCases)
        .map(
          ([key, [title]]) =>
            '<button data-outcome="' + key + '">' + esc(title) + "</button>",
        )
        .join("") +
      "</div>",
  );
};

// Review harness observes the same actions and data used by the UI.
globalThis.workbenchReview = {
  get state() {
    return st;
  },
  models,
  currentSource,
  compile,
  runModel,
  loadModel,
  switchMode,
  switchDocument,
  nextInstance,
  getBatch,
  parseData,
  appendData,
  matchingRows,
  allRows,
  render,
  drawCharts,
  showOutcome,
};

function catalogueSelection() {
  const value = $("#cd-example").value;
  if (value.startsWith("catalogue:"))
    return fixtures.catalogues[st.mode][Number(value.split(":").at(-1))];
  const m = models[value];
  return m
    ? { key: value, url: m.name, publicURL: m.url, label: m.label }
    : null;
}
function renderCatalogue() {
  const selected = st.exampleChoice || st.key;
  $("#cd-example").innerHTML =
    '<optgroup label="Parity review cases">' +
    Object.entries(models)
      .filter(([, m]) => m.kind !== "uncaptured")
      .map(
        ([k, m]) => '<option value="' + k + '">' + esc(m.label) + "</option>",
      )
      .join("") +
    '</optgroup><optgroup label="Current tool catalogue">' +
    (fixtures.catalogues?.[st.mode] || [])
      .map(
        (m, i) =>
          '<option value="catalogue:' +
          st.mode +
          ":" +
          i +
          '">' +
          esc(m.label) +
          "</option>",
      )
      .join("") +
    "</optgroup>";
  $("#cd-example").value = selected;
}
function submitExample() {
  const chosen = catalogueSelection();
  if (!chosen) return;
  if (chosen.count) {
    if (st.compiledKey !== "performance") {
      toast("Load the PT1 model before adding its saved instances.");
      return;
    }
    appendData(
      models.performance.rows
        .slice(0, chosen.count)
        .map((d) => d.raw)
        .join("\n"),
    );
  } else loadModel(chosen.key, $("#cd-replace").checked);
}
function openModelURL(url, replace = true) {
  let parsed;
  try {
    parsed = new URL(url);
    if (!["https:", "http:"].includes(parsed.protocol)) throw Error();
  } catch {
    toast("Enter an HTTP or HTTPS model URL.");
    return;
  }
  const all = Object.entries(fixtures.catalogues || {}).flatMap(
    ([mode, items]) => items.map((item) => ({ ...item, mode })),
  );
  const known =
    all.find((item) => item.publicURL === url) ||
    Object.entries(models)
      .map(([key, m]) => ({ key, publicURL: m.url }))
      .find((item) => item.publicURL === url);
  closeDialog();
  if (known && !known.count) {
    loadModel(known.key, replace);
    log("Opened model link in this workspace.");
  } else {
    notice(
      "URL load is not connected in this mock. The current source and results are retained.",
    );
    log("Preview> URL loading requires the production model loader: " + url);
  }
}
function moduleHelp(title) {
  dialog(
    title,
    "<p>" +
      ({
        Source:
          "Open a file, choose an example, or keep a draft while reviewing a reference. Compile, Run and Save target the active source tab.",
        Output:
          "Raw compiler and solver output remains visible. Problems opens beside it. Selecting text or scrolling back suspends Follow. Copy and Save retain the full console.",
        Matrix:
          "Any/Required/Excluded filters generated variants. Value filters are case-sensitive regular expressions, with semicolon alternatives. Distinct compares all matching variants. Full paths and concrete tokens are available from cells.",
        Charts:
          "Drag an objective onto X, Y, color or size. Drag a parallel-axis label to reorder; brush its body to filter. Axes dialogs provide keyboard alternatives. Spider preserves the common raw scale.",
      }[title] ||
        "Settings are requested inputs. Captured results retain their original effective bounds.") +
      '</p><label class="cd-check"><input id="cd-welcome-pref" type="checkbox" ' +
      (st.showWelcome ? "checked" : "") +
      ">Show welcome on next visit</label>",
  );
}
app.addEventListener("click", (e) => {
  const t = e.target.closest("[data-help-module]");
  if (t) moduleHelp(t.dataset.helpModule);
});
app.addEventListener("change", (e) => {
  if (e.target.id === "cd-welcome-pref") {
    st.showWelcome = e.target.checked;
    persist();
  }
});
const incoming = new URL(location.href).searchParams.get("claferFileURL");
if (incoming) openModelURL(incoming, true);

app.addEventListener("click", (e) => {
  const b = e.target.closest("[data-pane]");
  if (!b) return;
  const panel = $(".cd-analysis");
  panel.dataset.expanded =
    panel.dataset.expanded === b.dataset.pane ? "" : b.dataset.pane;
  requestAnimationFrame(drawCharts);
});
