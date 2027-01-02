# Design mapping

The implemented workbench spans `src/toolchain`, `src/workspace`, `src/sessions`, `src/results`, `src/compat`, `src/client`, `src/editor`, `src/shell`, `server/`, `examples/` and `Dockerfile` (see the implementation map in `README.md`). The GitHub Project tracks accepted delivery sequencing.

### Review Compact Dock parity before production
`dsn~review~1`

An item-by-item parity audit records existing behavior, acceptance checks, deliberate differences and source citations. Historical prototype findings do not establish production coverage.

Covers:
- `req~review~1`

### Bind operations to explicit documents
`dsn~documents~1`

`src/workspace/workspace.ts` owns independent document histories, immutable operation captures, correlated output and replacement proposals. `src/workspace/operations.ts` connects those captures to the native adapter through a narrow client interface. Source edits retain older runs with their original revision; a fresh action in the same lane supersedes only that lane. Hash routes select an existing tool/document without loading or running it. Browser events and editor widgets are connected by the shell.

Covers:
- `req~documents~1`
- `req~workspace-state~1`
- `req~workspace-operations~1`
- `req~workspace-handoff~1`
- `req~native-source-identity~1`

### Keep source and raw output visible
`dsn~layout~1`

`src/shell` implements the Compact Dock layout, per-document editor/console views and accessible ARIA dialog overlays with `Tab`/`Shift+Tab` focus trapping, stacked-confirmation Escape guards and trigger focus restoration. `src/client` streams native operation events from the loopback service in `server/http.ts`; cancellation preserves the terminal response, and transport loss exposes explicit reconnect/recovery without discarding Source, Output or retained results. Native output is appended without replacing existing nodes while selection or reading pauses Follow. Source/output anchors remain present during pane emphasis, overlays and 1024×720 desktop layouts, while narrow viewports stack panes and charts cleanly. `src/results/json.ts`, `src/results/schema.ts`, `src/results/store.ts`, `src/shell/bubble-view.ts` and `src/shell/parallel-view.ts` keep lossless parsing, schema projection and 10,000-variant chart rendering/hover responsive using indexed lookups, `DocumentFragment` batches, delegated SVG listeners and O(1) incremental hover/selection updates without silent caps.

Covers:
- `req~layout~1`
- `req~shell-layout~1`
- `req~shell-editor~1`
- `req~shell-console~1`
- `req~shell-transport~1`
- `req~scale-accessibility~1`

### Respect toolchain capabilities and defaults
`dsn~capabilities~1`

`src/toolchain/commands.ts` defines supported commands and defaults; `server/toolchain.ts` stages source bundles and invokes the pinned Java tools. `src/toolchain/protocol.ts` preserves record text and interprets native completion conservatively. Auto remains native; requested settings and observed backend remain separate.

Covers:
- `req~capabilities~1`
- `req~native-commands~1`

### Preserve solver lifecycle and outcome meaning
`dsn~lifecycle~1`

Typed lifecycle events and outcomes; cancellation keyed by run identity. Planned module: src/runs.

Covers:
- `req~lifecycle~1`
- `req~native-process~1`
- `req~native-outcomes~1`

### Preserve instance and temporal analysis
`dsn~ide~1`

IDE panels consume captured records and native solution artifacts. `server/solution-view.ts` validates typed records and adapts them to the pinned native SolutionView library through a small binary bridge. `src/shell/solution-view.ts` owns per-run result selection and cached full/Diff text and graph views. Rendering has its own cancellable HTTP operation and does not touch solver state. Decimal plain-text expansion is budgeted across the complete request before Java starts; the native bridge enforces the aggregate UTF-8 output budget before each artifact write. Typed temporal actions in the session service validate the active retained trace and bounds revision before native commands; the solution panel binds its controls to that exact selection. Alloy temporal capability comes from the pinned native translation and session APIs, including static reductions of temporal source syntax. Trace bounds use captured native options and command acknowledgements, with restoration during reload. Assertion metadata comes from the captured native frontend. The session check adapter correlates native per-assertion diagnostics and witnesses with that catalogue; retained check events keep bounds and feasibility independent from enumeration. The Assertions panel selects matching retained witnesses through the same native solution views. Runtime Clafer Model inspection occupies the same serialized session slot and retains exact native reports separately from solutions. Its analysis panel browses captured bounds/source reports without issuing another command.

Covers:
- `req~ide~1`
- `req~solution-render~1`
- `req~ide-views~1`
- `req~temporal-controls~1`
- `req~temporal-dock~1`
- `req~assertion-checks~1`
- `req~assertion-dock~1`
- `req~runtime-model~1`

### Preserve typed identities and exact data
`dsn~data~1`

`src/results` interprets native v1 and `formatVersion: 2` (`declarationUid`) records against an immutable declaration graph captured by `WorkbenchDeclarations` from the same import closure as solving. Declaration UIDs, projected inheritance paths and concrete identities remain separate. Schema construction indexes direct children once and charges aggregate containment, inheritance and projected-child work before expansion, preserving direct-before-inherited order within the explicit relationship budget. Strict JSON parsing keeps number lexemes; exact comparisons use integer/rational arithmetic, explicit binary64 decoding (including finite `{ type: "double", value }` objects) and exact unsigned bitvector values (deriving `unsigned` from validated `hex` when omitted). The dataset retains original records, ordered trace states and working membership. `src/results/matrix.ts` owns projected rows, name/path/UID/cell-value search, bitvector numeric classification/unsigned display, shared `parseExactBound()` exact range filtering, exact sorting and explicit `all`/`working`/`matching`/`selected` export membership; `src/shell/matrix-view.ts` binds per-run matrix controls, variant column hover across tools, active feature-choice count on Constraints, hidden single-state Configure trace pickers, hexadecimal/width inspection for bitvectors and the Export overlay to the Compact Dock analysis pane. `src/results/saved-data.ts` imports native lossless JSON `.data` (v1/v2 and losslessly unwrapped single-state traces), legacy text `.data` (pre-0.6 Choco `=`, 0.6.x Choco/Z3 `--moo` `-> <type> =` and 0.6.2 `SolutionView` `->`), mixed JSON/text streams, line-leading REPL prompts and compatible paired saved-run bundles atomically; full captured schemas are compared before extracting paired records, including absent declarations, with metadata ordering ignored; legacy real conversion checks exponent and cumulative expansion budgets before allocating powers of ten. String text requires JSON quotes in legacy `=` syntax; ambiguous `->` and `-> <type> =` string text is rejected with directions to use lossless JSON or paired runs. `src/results/saved-run.ts` encodes and atomically decodes self-contained paired source/import/schema/record bundles (`.clafer-run.json`) preserving exact original tokens and provenance. Cell and filter details use the existing overlay so source/output geometry stays stable. Row/column windows bound rendering without limiting the retained set. Quality attributes come from the native compiler JSON metadata.

Covers:
- `req~data~1`
- `req~native-results~1`
- `req~result-schema~1`
- `req~result-values~1`
- `req~result-store~1`
- `req~matrix-rows~1`
- `req~matrix-filters~1`
- `req~matrix-dock~1`
- `req~saved-results~1`

### Preserve configuration exploration
`dsn~configure~1`

Configurator batches use the persistent session service and shared matrix. Native frontend/Alloy capability determines whether launch needs a length-one trace bound. Request-local completed counts remain separate from cumulative records and filtered matrix membership. The feature-constraint exporter reads captured matrix projection identities and feature choices, checks captured namespaces against pinned 0.6.2 `ClaferLexer.Keywords` plus built-in special/primitive names, avoids reference traversal, and produces root-qualified presence constraints. The matrix overlay captures its source/revision and copy/download text together; value filters and working membership do not enter generation. Configure reload stops after native restoration/readback and resets to an empty generation; Get instances starts enumeration explicitly. The workspace captures the loaded source/import closure for Reload, while Compile captures edited source. Matrix value-filter transfer follows unique declaration projections and primitive reference compatibility, with explicit omissions. Failed preparation leaves the previous run and matrix intact.

Covers:
- `req~configure~1`
- `req~configuration-batches~1`
- `req~feature-constraints~1`
- `req~configuration-reset~1`

### Preserve optimization and chart semantics
`dsn~optimize~1`

The retained session service enumerates static objective-aware native results to exhaustion and preserves deliberately stopped fronts for Continue. Optimization fixes bounds for each run and does not use Compile reload. Native frontend metadata carries every objective with its source and direction, plus a typed projection for supported value/navigation/aggregation forms (including fixed-width bitvector and binary64 literals). The analysis evaluates those projections against captured typed records using exact rational/integer arithmetic, width-exact wrapping bitvector arithmetic and IEEE-754 binary64 operation rounding for double subexpressions promoted into real objectives, while rejecting top-level double objectives and unsupported/unavailable values explicitly to match native Z3. It retains inferred numeric types for every evaluated expression, promoting empty scalar/aggregate identities and selected branch/set values before their enclosing arithmetic while preserving integer-only intermediate operations and enforcing single-value scalar extraction for bitvector and binary64 expressions. A run-local objective model caches exact values and observed retained domains; independently validated ranges feed the shared matrix matching predicate, and Objectives table headers show each goal's native expression inline. Range edits preserve selection, removals and export membership, while invalid input keeps the last accepted predicate. Separate requested Z3 check/encoding limits from service deadlines; structured interruption metadata identifies native diagnostics and command context while retained runs keep their original settings. Model-only loading uses a separate source-bound analysis context without a solver session. Saved-data append validates complete files against that captured schema, keeps original records and marks imported provenance unknown; active solver enumeration cannot mix with appends. The bounded service cache stores only complete native fronts under full computational identities. Cache hits use a new target association with explicit original solver provenance and replay exact records/output without a native process. A run-local selection controller shares the matrix dataset and filters with comparison, and an optional desktop Split View in `src/shell/main.ts` mounts two coordinated Optimize views side by side with live hover, selection and filter synchronization while collapsing cleanly on narrow viewports. Stable retained IDs keep selection distinct from working removals, while typed multiset comparison and exact selected-record export cover every selected page. Bubble rendering uses the same selection/filter state with run-local four-dimensional assignments, translucent ghost circles for filtered-out working variants, a concentric size legend graphic, intermediate axis ticks, exact inline hover tooltips and exact-to-screen linear scaling. Working domains stay fixed under filters, tied points retain their identities, and unsupported coordinates remain inspectable. Direct drag/drop on SVG axes, legend items and assignment controls retains keyboard alternatives and linked selection/hover. A run-local normalized viewport transforms positions and exact raw axis labels without changing analysis state or encodings; stable point nodes and pointer capture preserve focus and distinguish panning from selection. Parallel consumes the same matching and selection state, with uncapped grey working context, intermediate axis ticks, hover dimming of non-hovered foreground polylines and explicit gaps for unavailable coordinates. Its raw domain mode and reordered axes remain local view settings. A shared chart inspector retains exact original records and provenance. Parallel brush commits use the shared exact objective ranges, supporting box dragging to slide the window and top/bottom handle dragging to resize one bound independently, with a separate stable-ID interval in matrix matching. Captured gesture domains/revisions prevent stale commits; keyboard bounds and clearing use the same predicate. `src/results/spider.ts` and `src/shell/spider-view.ts` render all selected retained variants on a single common raw scale (0 to at least 10) with exact negative clamping, explicit gaps for unavailable values, an unlimited scrollable legend and linked hover/focus across every analysis view.

Covers:
- `req~optimize~1`
- `req~optimization-session~1`
- `req~model-data~1`
- `req~search-limits~1`
- `req~optimization-cache~1`
- `req~analysis-selection~1`
- `req~objective-values~1`
- `req~objective-ranges~1`
- `req~bubble-chart~1`
- `req~bubble-viewport~1`
- `req~parallel-chart~1`
- `req~parallel-brushing~1`
- `req~spider-chart~1`

### Preserve entry points and authoring choices
`dsn~compatibility~1`

`src/compat/catalogues.ts` and `examples/{ide,configure,optimize}` own the complete tool-specific example catalogues (including gzip-stored PT1 datasets inflated verbatim on demand by `server/examples.ts`), deployment-prefix-aware example URLs and legacy `//# OPTIONS --import=Examples/<file>` directives. `server/toolchain.ts` stages bundled `Examples/` files into run workspaces whenever referenced so copied directives compile natively for the active tool without overwriting user files. `src/compat/routes.ts`, `server/config.ts`, `server/url-policy.ts`, `server/http.ts`, `server/sessions.ts` and `server/main.ts` validate deployment settings, serve `GET`/`HEAD` `/api/health` and `/api/version` with verified 0.6.2 compiler/solver versions, enforce strict host/origin allowlists for loopback or reverse-proxy deployments, carry optional `WORKBENCH_ALLOWED_MODEL_URLS` prefix policies through URL loading and native import capture (Compile, Run and model-only loading), and resolve optional base paths, legacy tool aliases (`/ClaferIDE`, `/ClaferConfigurator`, `/ClaferMooVisualizer`, `/ide`, `/config`, `/moo`), `/Examples/...` endpoints and incoming `?claferFileURL=` Wiki/bookmark handoffs into the intended tool without overwriting edited drafts. `Dockerfile`, `.dockerignore`, `docs/deployment.md` and `docs/suite-boundary.md` provide reproducible container packaging, rollout validation, rollback procedures and complementary tool boundaries.

The container keeps the pinned checkout root-owned and grants Git trust only to that checkout for the existing startup revision/cleanliness checks. `scripts/container-smoke.ts` builds and starts the actual image; `tests/container/smoke.js` checks the non-root runtime, health/version, legacy pages/assets and native compilation/solving in default and read-only deployments. CI runs this packaging check separately from the native/browser IntentBond suite.

Covers:
- `req~compatibility~1`
- `req~catalogues-routes~1`
- `req~deployment-rollout~1`

### Maintain intent-to-code links
`dsn~traceability~1`

External pinned IntentBond and OFT with requirement/design/code/test links. Native Node and Playwright Chromium tests exercise the adapter, service and complete browser workflows against real 0.6.2 compiler/solver processes. The initial scope and native CI were adopted through merged #18; subsequent checks use the target baseline’s scope. `README.md`, `CONTRIBUTING.md` and `docs/parity/current-review.md` publish the implementation map, contributor map and closed parity ledger. Semantic review remains separate from automation.

Covers:
- `req~traceability~1`

### Inspect native compiler representations and diagnostics
`dsn~compiler-artifacts~1`

`src/toolchain/commands.ts` supplies representation-specific flags and captures scope inference. `server/compiler.ts` reads native metadata before workspace cleanup, retains raw artifacts and renders DOT through Graphviz. `src/shell/compiler-view.ts` provides exact artifact downloads and isolated HTML/SVG previews. The shell selects the last successful result for the requested format, retaining older results through errors. Diagnostic links use the captured file bundle and revision; current-file annotations are cleared on edits, and older sources are read-only.

Covers:
- `req~compiler-artifacts~1`
- `req~compiler-diagnostics~1`

### Compile and solve over captured native imports
`dsn~compiler-workflow~1`

`server/native/org/clafer/frontend/WorkbenchImports.java` is a small adapter over the pinned frontend APIs, built against its prepared JAR. It delegates import discovery, option tokenization and resolution to the native implementation, keeping public-only HTTP fetching by default and enforcing optional `WORKBENCH_ALLOWED_MODEL_URLS` prefixes with per-hop redirect, `.cfr` path, media-type and size validation when configured. It captures original text and identities, and rewrites only import arguments in private staging copies so later native passes cannot refetch remote content. `server/imports.ts` binds that closure to the editable-source snapshot, forwards normalized URL policy files when configured and verifies cached reuse. `server/toolchain.ts` runs the representation passes independently over that staging directory, retaining diagnostic HTML separately from successful artifacts and stopping remaining passes on interruption.

The workspace captures the latest successful compilation closure only for a matching source revision. `server/import-cache.ts` retains bounded, tab-scoped closures; the HTTP client sends a source/capture reference instead of retransmitting all remote text on every Run. Missing references fail explicitly and require Compile. The server retains at most 64 captures and 128 MiB of capture data, evicting least recently used entries. This does not establish persistent solver sessions or portable saved analysis.

`src/shell/source-bundle.ts` exports editable files and small entry/base metadata in a ZIP; folder loading restores that metadata. The editor owns one Ace session per document/file. File, bundle and URL actions preserve asynchronous Draft/Reference targeting. The compiler selector chooses captured views without submitting another job; failure labels distinguish diagnostic HTML, unavailable outputs and older valid artifacts.

Covers:
- `req~compiler-workflow~1`
- `req~source-imports~1`

### Frame the unchanged native interactive solver
`dsn~session-process~1`

`server/native/org/clafer/workbench/WorkbenchRepl.java` delegates to the pinned clafersg entry point and frames its raw output separately from actual stdin-read boundaries. It does not recognize completion by matching prompt text or implement solver commands. `server/repl-process.ts` owns the single process, serial input, output decoding and process-group termination. Ready replies have no invented exit status or solver outcome. This is the transport foundation for the service-owned session and browser lifecycle work in #7.

Covers:
- `req~session-process~1`

### Own source staging for the native session lifetime
`dsn~session-source~1`

`ClaferToolchain.openSession` captures the source/settings, verifies the installation, reuses the native import capture and launches the framed REPL. `server/native-session.ts` keeps the captured identity on command replies and owns workspace cleanup after process closure. The finite-operation staging helper shares the same allocation/cleanup behavior. Batch size is captured for the service controller but is removed from the native REPL argv. The internal raw-command API is not an HTTP interface.

Covers:
- `req~session-source~1`

### Control and recover service-owned sessions
`dsn~session-controls~1`

`src/sessions/contract.ts` defines typed actions, actual bounds, immutable generation identity and replay events. `src/sessions/protocol.ts` validates actions, reads pinned native diagnostics and preserves exact solution records. `server/sessions.ts` serializes native work while keeping control requests and transport connections separate; request IDs prevent duplicate execution, and cursors page retained events. Native scopes are read using their backend's scope/options commands and saved scope metadata. `server/http.ts` exposes only typed actions under the loopback origin and tab identity; HTTP disconnection does not abort these service-owned sessions. The browser validates source/run identity and ordered event pages before accepting any output. Service epoch checks prevent retries against a restarted service.

Covers:
- `req~session-controls~1`
- `req~session-recovery~1`

### Bind session controls to the captured document
`dsn~session-dock~1`

`src/client/solver-session.ts` owns each browser session's service epoch, pending request identities and replay cursor. `Workspace` accepts ordered events only for the captured document/revision/run and retains exact records with their effective bounds. Compact Dock exposes lifecycle actions and native bounds without changing source/output placement. The bounds overlay uses a flat searchable declaration-path/native-UID table, so nesting does not consume horizontal space. A lost transport preserves the run and reconnect retries only the original request identities; a new service epoch requires a new explicit Run.

Covers:
- `req~session-dock~1`

### Keep native declaration identities and restore applicable scopes
`dsn~session-scope-transfer~1`

A small native frontend adapter exports each declaration's UID, containment path segments and kind from the same captured source used by the solver. Native metadata failures remain explicit; ordinary solver startup can still report its own supported outcome. The service includes immutable declaration metadata with the generation; the bounds overlay searches paths and UIDs and keeps its existing pagination.

`src/sessions/scope-transfer.ts` matches unique structured path/kind keys, preserving unmatched and ambiguous cases as report entries. `server/session-transfer.ts` prepares fresh-session launch settings and applies the mapping through native scope-file/reload commands in the candidate's private workspace. It reads effective bounds back and obtains a new solution only after restoration, leaving provisional startup solutions out of the returned records. The small `WorkbenchZ3` bridge calls the pinned native Z3 entry point to retain either source-domain or Choco-range semantics after Auto fallback; it does not reselect a backend from the edited model. Alloy restoration includes newly inferred abstract bounds so loading a sidecar agrees with native reload merging rather than raising unlisted abstract bounds. The old session remains independently owned and usable. The owned replacement workflow below consumes this internal contract; the adapter alone does not retire or promote sessions.

Covers:
- `req~session-declarations~1`
- `req~session-scope-transfer~1`

### Commit native reload as an owned session replacement
`dsn~session-reload~1`

`SolverSessions` reserves the exact old session for one candidate. It pauses the remainder of the old batch, captures acknowledged native settings, and uses the transfer adapter over the compiled source closure. A committed reload snapshot is published only after restoration and a ready search; the old session then quits. Failed preparation releases the old session and closes the candidate. Request identity, owner and service epoch govern acceptance/replay, including acknowledgements after compilation-cache eviction.

`Workspace` records the target when Compile begins and keeps the active and candidate lanes distinct. It creates a candidate from the completed compile operation's captured source/settings/imports, validates its ordered event pages and promotes only after replay reaches the committed snapshot. `SolverSessionClient` sends the captured replacement relation with its existing retry identity. Compact Dock retains old results during preparation, labels provisional raw output, changes Stop batch to Cancel reload within the same fixed-width control and reports the transfer in details without moving source/output.

Covers:
- `req~session-reload~1`
