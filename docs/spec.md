# Behavioral requirements

The product obligations below retain design coverage while their full UI and service behavior is being implemented. The native adapter and workspace foundation requirements have implementation and test obligations. Completing an adapter requirement does not establish the broader workflow or UI parity.

### Review Compact Dock parity before production
`req~review~1`

Review the sourced feature and workflow audit, record deliberate differences and acceptance criteria, and retain unresolved decisions in the linked tickets before production work. Historical prototype observations do not establish implementation coverage or connected solver behavior.

Parity: S01–S24, I01–I19, M01–M14, C01–C07, O01–O21, W01–W05, N01–N10, L01–L05.

Covers:
- `intent~workflow-parity~1`

Needs: dsn

### Bind operations to explicit documents
`req~documents~1`

Compile, Run, Check and Save target the active document. Retained draft and loaded reference have separate editor histories and source/result identities; switching modes preserves sessions and settings. Source replacement during work is explicit.

Parity: S01–S08, S15–S16, S23, N01, N10.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn

### Keep source and raw output visible
`req~layout~1`

At supported desktop sizes the source editor and raw output remain visible through tool switches, errors, settings and analysis expansion. Notifications do not move the workspace. Reading or selecting output suspends following new output.

Parity: S19–S22, L01–L05.

Covers:
- `intent~human-workspace~1`

Needs: dsn

### Respect toolchain capabilities and defaults
`req~capabilities~1`

Use the 0.7.0 capability contract to offer supported backends and controls. Preserve legacy default scopes, batch size, per-backend integer controls, named scopes, reload and separate compilation. Real/double models resolve to Z3 in Auto; temporal behavior follows documented capabilities.

Parity: S09–S18, I08, I12–I19, O02, N02.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn

### Preserve solver lifecycle and outcome meaning
`req~lifecycle~1`

Quit, forced Kill and cancellation are distinct. Commands cannot continue in a closed session. Disconnection, startup failure, input errors, infeasibility within bounds, finite exhaustion, vacuity, unknown, partial fronts and timeout stages have distinct outcomes. Completed results survive interruption.

Parity: S16–S18, S23–S24, C02, N03–N05.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn

### Preserve instance and temporal analysis
`req~ide~1`

Enumerate static solutions and temporal traces; Diff affects the displayed text/graph for the same instance. Preserve state/loop navigation, Fork prefixes, next configuration, maximum trace length, assertion selection and witnesses, compiler representations and downloads. No state UI for a static model.

Parity: I01–I19, L04.

Covers:
- `intent~workflow-parity~1`

Needs: dsn

### Preserve typed identities and exact data
`req~data~1`

Keep compiler UIDs, inheritance, declaration paths, multiplicity and concrete instance IDs distinct. Retain exact integers, decimals, rational values, strings and references through inspect, filter, sort and export. Comparisons distinguish adjacent large integers and exact fractions. Text filters use case-sensitive regular expressions with semicolon OR; invalid expressions retain the previous filter. Distinct considers every matching variant, independent of the displayed page. Reject malformed tails and unknown declaration paths atomically; require matching declaration/schema association without claiming feasibility.

Parity: M01, M05–M10, M14, O05, N06.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn

### Preserve configuration exploration
`req~configure~1`

Generate requested batches, retain partial results, distinguish empty filters from exhausted search, and preserve reload behavior. Feature decisions produce copyable constraints. Temporal configuration uses the existing Alloy length-1 workflow.

Parity: C01–C07, M01–M14.

Covers:
- `intent~workflow-parity~1`

Needs: dsn

### Preserve optimization and chart semantics
`req~optimize~1`

Retain model-only load, cache choice, objective direction, numeric ranges, four bubble dimensions, one-objective fallback, linked hover/selection, parallel brushing/reordering/scaling and common/different comparison. Spider uses the legacy common raw scale (maximum at least 10, negatives clamped at zero), without preference reversal. No silent result or selection caps.

Parity: O01–O21, M07, M10–M14, L02.

Covers:
- `intent~workflow-parity~1`

Needs: dsn

### Preserve entry points and authoring choices
`req~compatibility~1`

Keep tool-specific catalogues, selected-example URL/import actions, incoming model links and Wiki handoffs. Maintain existing deployment routes during migration. VS Code and agent/CLI workflows stay complementary; new UI does not replace their authoring tools.

Parity: S02, S05–S07, S22, W01–W05.

Covers:
- `intent~workflow-parity~1`

Needs: dsn

### Maintain intent-to-code links
`req~traceability~1`

Declare accepted behavior independently of its implementation, link actual implementations and meaningful assertions, and retain planned gaps. Every production change identifies its affected requirements and parity rows. Automated checks do not substitute for semantic review.

Parity: All implementation issues.

Covers:
- `intent~traceable-delivery~1`

Needs: dsn

## Native toolchain adapter

These requirements refine the document, capability, lifecycle and data obligations for the first production slice. The adapter invokes trusted, pinned Java tools; it is not a public execution sandbox. Deployment isolation and admission controls remain part of release packaging. Persistent REPL commands, assertion outcome presentation and structured compiler diagnostics belong to their respective implementation slices.

### Preserve supported native commands
`req~native-commands~1`

Compile `.cfr` source directly with the Java compiler and solve it with clafersg from the pinned 0.7.0 build. Validate the installed source revision, unchanged source checkout and reported compiler/solver versions before operations; the build must have produced the jars from that checkout. Installations are immutable for the lifetime of an adapter instance. Pass argv without a shell. Preserve the IDE/Configurator scope default of 1, optimizer scope default of 25, Configurator batch default of 10, Choco max integer 127 and Alloy max integer 31. Z3 has no UI integer-bound control. Keep requested settings separate from the backend observed in native diagnostics.

Auto selection belongs to the native tool, including numeric fallback; do not infer capabilities by scanning source text. Until its backend is resolved, IDE/Configure Auto has no guessed max-integer default. Optimize preserves the legacy enabled Auto/Choco maximum-integer override of 127. Reject Alloy optimization, Choco trace bounds, unsupported solver-specific timeouts and invalid numeric settings before launching. Configurator requests length-1 temporal configurations, using native frontend and Alloy translated-model capability to omit injected trace limits for static models and static reductions; this does not imply full temporal exploration. Finite command requests always name an instance limit; the optimizer UI's complete-front operation uses its persistent-session adapter.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Bind native operations to a source snapshot
`req~native-source-identity~1`

Snapshot the document ID, source revision, entry file, companion file contents and import base before asynchronous work. Each operation receives a distinct run ID and a digest of that supplied bundle. Every output event and result carries that identity. Later document edits cannot change a running operation. Stage relative `.cfr` paths in a fresh workspace, reject missing entries and path traversal, and remove the workspace after the process closes. Pass the workspace import root and public-URL import restriction to the native importer. Preserve compiler failures and their raw diagnostics instead of returning an artifact as successful.

The bundle digest covers supplied files, not remote imports fetched by the native tool. URL imports retain their base identity but cannot be cached as an immutable complete source closure until the connected import loader captures them. Native escape blocks are executable tool input; workspace path validation is not a sandbox for them.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Retain exact native result records
`req~native-results~1`

Keep instance and trace JSON records as their original text, together with raw stdout and stderr. Envelope detection may parse JSON but must never round or reserialize result values. Preserve repeated instance identities, exact large integers, decimals, rational payloads, trace states and loop fields. Unknown or malformed record envelopes prevent a successful complete-result claim. Schema association, arbitrary imported-data validation and typed matrix decoding remain obligations of the result-store slice.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Control native process lifetime
`req~native-process~1`

Invoke processes without shell expansion, decode UTF-8 across chunk boundaries and emit each observed stdout/stderr chunk with its stream and receive-order sequence. Preserve accumulated output on failure or interruption. A pre-aborted invocation must not start its process. Cancellation sends termination and escalates to forced termination after a grace interval; the Linux service also terminates its process group. Wait for process closure before reporting completion or removing its workspace.

Distinguish normal exit, spawn failure, cancellation, process deadline, explicit output-budget exhaustion and output-subscriber failure. A process deadline is separate from a solver's own timeout. Output limits may end a run only with an explicit incomplete outcome; no silent truncation or success claim. Cross-stream ordering reflects receipt by the host, not a claim about the solver's internal write order.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Interpret completion conservatively
`req~native-outcomes~1`

For finite batch commands, a successful exit and a recognized native completion summary must agree with the number of complete result records. Reaching the requested limit means limited search, even if the final record happened to be the last possible solution. Fewer records than the limit plus a valid completion summary establish exhaustion within the effective bounds; zero records establish infeasibility within those bounds. Do not turn missing output, a malformed record, an unfamiliar summary, a compile error, signal termination or a nonzero exit into UNSAT or completion.

Recognize native Z3 inconclusive diagnostics and keep encoding versus solver-search interruption distinguishable. Retain any complete records received before failure or cancellation; their presence does not establish a complete Pareto front. Diagnostic-looking text inside a model's JSON value must not control outcome or backend classification. Interactive session closure, assertion pass/fail/undefined/vacuous outcomes and reconnect state will be specified and checked with the session/assertion implementations rather than inferred from this batch adapter.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

Sources: [0.6.2 CLI and backend selection](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/solver/src/main/java/org/clafer/cli/Main.java), [finite Choco enumeration](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/solver/src/main/java/org/clafer/cli/Normal.java), [Z3 completion](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/solver/src/main/java/org/clafer/cli/Z3Cli.java), [native result JSON](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/frontend/src/main/java/org/clafer/ig/JsonGenerator.java). Legacy UI defaults and workflow citations remain in the parity document.

## Document and session foundation

These requirements refine `req~documents~1` for the application state and native-operation boundary. Browser editor wiring, unload prompts and URL events are implemented with the shell; persistent solver sessions and assertion commands remain separate slices.

### Keep tool and document state independent
`req~workspace-state~1`

Each workbench instance has a fresh session identity. IDE, Configure and Optimize each retain a Draft and an optional Reference with distinct document identities, edit/undo/redo histories, editor view positions, settings, output and run records. Selecting a tool or source does not copy, replace or run it. Edits, undo and redo advance a monotonically increasing revision; restoring equal text never reuses an earlier revision. Settings changes affect subsequent requests. Saving captures the active source and marks only that captured content as saved, so later edits remain unsaved. Reloading creates a new session; no shared browser storage may transfer a running session to another tab.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Route asynchronous work to its captured source
`req~workspace-operations~1`

Capture the session, tool, Draft/Reference slot, document identity, source revision, source bundle and settings before starting compile or solve. Output and completion must match that operation and its native run identity. A newer operation supersedes the previous operation in the same lane; compile and solve have separate lanes so failed compilation cannot erase the last solver results. Reject duplicate/out-of-order output, wrong identities and responses to superseded or replaced documents. A running operation may finish after its source is edited: retain it against its captured revision and expose that it differs from the current source, never relabel it as a current-source result. Keep completed results and raw output when another operation fails or is cancelled. Switching tools does not cancel background work. Cancellation targets the captured operation, not whichever tool is now selected.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Make source replacement and handoff explicit
`req~workspace-handoff~1`

Loading a Reference preserves the Draft. Opening a source or copying it into another tool stages a proposal naming its exact destination. Replacing a nonempty source, unsaved history, results or active work requires explicit confirmation. Confirmation applies only to the destination state inspected by the proposal; edits, changed settings or a newly started/completed operation invalidate an older proposal. A handoff copies source and import provenance, never editor history or analysis results. Replacing a confirmed destination cancels its active operations, gives the replacement a fresh document identity and retains that destination's solver settings. Streaming output alone does not invalidate a confirmation that already warns about active work. Cancelling a proposal changes nothing. Tool/source routes restore existing local workspaces without replacing source or starting work; a missing Reference or unknown route is reported without silently selecting another document. Browser refresh does not imply restoration of native processes.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

## Compact Dock browser shell

The shell connects native compilation and retained solver sessions. IDE and Configure generate explicit batches; Optimize searches a static front to exhaustion or interruption. Catalogues and chart workflows retain their own implementation tickets; a finite adapter batch is never presented as a complete Pareto front.

### Preserve stable visible workspace anchors
`req~shell-layout~1`

At desktop viewports of at least 1024 by 720 CSS pixels, keep the source editor, primary compiler/solver controls and raw output visible through tool switches, errors, help, settings and run-detail expansion. Reserve notice space so status changes do not shift working panes. Provide pointer and keyboard resizing, source/analysis/output emphasis and restore without hiding source or output. Narrow layouts stack usable panes. Explicit IDE, Configure and Optimize navigation remains visible. Static models have no state controls. Settings and details preserve workspace dimensions and scroll positions; dismissal restores keyboard focus.

Covers:
- `intent~human-workspace~1`

Needs: dsn, impl, utest

### Connect independent browser authoring workflows
`req~shell-editor~1`

Use a real Clafer editor with syntax highlighting, indentation folding, search and independent undo/redo sessions per document. Tool/source switches preserve text, selection, scroll and folds. File opening captures its destination before asynchronous reading; intervening destination changes or a newer load request for that destination reject the stale load. Load into Reference preserves Draft. Source download targets the active captured source. Cross-tool copies require explicit destination choice and use the foundation's replacement confirmation. Back/forward navigation selects existing local workspaces without copying or running them. Register a leave warning for unsaved source or active work, and create a fresh session on refresh. Welcome suppression is a local preference, not stored model/session state.

Covers:
- `intent~workflow-parity~1`
- `intent~human-workspace~1`

Needs: dsn, impl, utest

### Preserve the console as readable working output
`req~shell-console~1`

Append raw stdout/stderr without replacing existing text nodes in the active output view. Reading, scrolling back or selecting text pauses Follow; only explicit re-enabling resumes it. Keep each document's output and reading position across switches. Clear requires confirmation and affects the displayed console, not retained run evidence. Copy and download preserve displayed text. Errors appear alongside raw output, never instead of it. Results and output identify their source revision; source edits do not relabel old results. Show incomplete, cancelled, limited and failed outcomes explicitly. Page large result batches with explicit ranges and total counts; every returned record remains reachable. Run details expose the captured source and retained raw output after the visible console is cleared.

Covers:
- `intent~human-workspace~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Connect browser operations without losing run identity
`req~shell-transport~1`

Stream native output and the terminal result through an operation-specific request. Every browser tab uses a fresh opaque session identity. Cancel targets that session's exact operation and preserves the terminal native response and completed records; closing the response aborts its native process. Reject foreign-origin requests, malformed requests and explicit input/concurrency limit violations without launching a solver. This development service binds only to loopback; public execution isolation, deployment authentication and recovery remain release-packaging obligations. Never infer successful completion from a connection ending without a terminal result.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

## Compiler representations and diagnostics

These requirements refine the compiler portion of `req~ide~1`, `req~capabilities~1` and `req~documents~1`. The complete compiler action, source bundles and import capture are implemented separately from persistent solver reload and catalogue/route integration, specified in #7 and #14.

### Preserve native compiler artifacts and options
`req~compiler-artifacts~1`

Compile the captured document independently from solving. Retain distinct Rich Explicit Clafer, Core Explicit Clafer with provenance, Alloy with unused abstract declarations, JSON IR, self-contained HTML with comments, and native model/CVL graphs. Capture requested scope inference with the operation and pass it to the compiler; native source OPTIONS retain their documented effect. When source options cause core lowering of a Rich request, label the resulting artifact as Core.

Retain the exact primary text and available native UID maps, scope sidecars and Alloy mappings with the same compilation. Offer each artifact for inspection and download with its native extension. Scope metadata describes the compiler, not an acknowledgement of a running solver's bounds. HTML and SVG previews are isolated from the workspace; raw HTML/DOT remains downloadable. A missing or failed graph renderer preserves the DOT and reports that preview failure. Select previously generated representations without recompiling or relabeling their source revision. Failed compilation leaves earlier successful artifacts and solver results available.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Link compiler diagnostics to their captured source
`req~compiler-diagnostics~1`

Present native parse/resolver locations with their file, line and column beside the visible raw output. Diagnostics for an editable entry or companion file may select, navigate and annotate that file only while its document identity and revision match the run. Older revisions and captured remote imports open a read-only captured source with the reported line highlighted. Do not fetch a changed remote file and present it as the source used by a completed run; identify uncaptured imports explicitly. Unrecognized diagnostic formats remain available in raw output without invented source locations. Problem details must not resize the workspace or hide source/output.

Covers:
- `intent~trusted-analysis~1`
- `intent~human-workspace~1`

Needs: dsn, impl, utest

### Compile the complete representation set as one action
`req~compiler-workflow~1`

One Compile captures the targeted source, compiler settings and native import closure, then prepares JSON IR, diagnostic/model HTML, Rich Explicit Clafer, native model/CVL graphs, Core Explicit Clafer and Alloy. All outputs belong to that captured operation. Switching the selected representation only changes the view. Preserve native representation-specific flags and independent Core/Alloy failure behavior; an unsupported optional export does not invalidate the successful primary compilation or prevent solving. After a primary compilation failure, still attempt the native diagnostic HTML, but never treat error HTML as a valid model artifact.

Show unavailable current representations and earlier successful artifacts distinctly. Cancellation stops remaining passes and keeps completed artifacts and raw output. Single-format and complete compilations share the compile lane; neither supersedes a solve. Reject nested representation responses from another source, run or requested compiler settings.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Author source bundles and capture native imports
`req~source-imports~1`

Allow opening a local source folder, choosing its entry file, adding/editing/removing companion files and setting the original model URL used for relative imports. Each editable file retains independent editor history. Save the active file without marking other unsaved files or source options as saved. A downloadable source bundle preserves all editable files, entry and URL base; extracting it and opening its folder restores those values. Public HTTP(S) URL loading retains the original URL as its base. Folder/URL loading captures its active Draft or Reference destination before asynchronous work starts, rejects changes to that destination, and offers opening into Reference when replacing a non-empty Draft.

Use the pinned native importer for path resolution, OPTIONS interpretation, dependency order, shared imports, cycle detection and import-root/public-URL restrictions (or the explicitly configured `WORKBENCH_ALLOWED_MODEL_URLS` prefix allowlist with per-hop redirect validation when set, preserving public-only fetching when unset). Each Compile refreshes and captures the complete transitive import text and original identities once. Generate every representation from that capture; solve the same unchanged source revision using its latest successful compilation capture. Never silently refetch missing captured imports. Edits invalidate reuse. Capture the original texts for read-only inspection and diagnostic navigation, with original local paths/URLs distinct from temporary staging names. Import failure leaves prior results intact and explains the native failure in output.

The editable bundle is bounded to 2 MiB and the complete captured import text to 64 MiB. Retained service captures are bounded and scoped to the browser session. If a capture is unavailable after eviction or service restart, require an explicit Compile before reuse rather than substituting fresh remote contents. Source-bundle exports preserve editable sources and URL base; portable analysis snapshots and cached optimization results remain separate workflows.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`
- `intent~human-workspace~1`

Needs: dsn, impl, utest

## Persistent native sessions

### Preserve native REPL command boundaries and process lifetime
`req~session-process~1`

A persistent session runs one unchanged pinned native REPL. Startup includes its initial solution search; a command completes only when the REPL asks for its next input or the process closes. Output that resembles a prompt or protocol message must not acknowledge a command. Preserve stdout/stderr and split UTF-8 text, with ordered output events attributed to the command boundary. A ready reply means the native command finished, not that it succeeded or that an echoed setting took effect. Native semantic errors and effective settings require separate interpretation.

Accept at most one bounded, single-line command while ready. Reject commands during startup, another command, termination or closure. Graceful Quit is the native `q` command and retains the actual process exit; forced Kill, cancellation, per-command deadline, lifetime output limit, startup failure and framing failure remain distinct. Idle time between commands does not consume a command deadline. Termination waits for process closure, preserves output already received, and stops the Linux process group; subscriber failures also terminate the session. Cross-stream ordering records host receipt, not an internal native write-order guarantee.

This requirement covers the native process boundary, not the HTTP session ownership, reconnect, scope controls, reload or browser workflow obligations in `req~lifecycle~1` and `req~capabilities~1`.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Bind persistent native sessions to captured source
`req~session-source~1`

Start IDE and Configurator sessions through the verified native toolchain over immutable source/settings snapshots and the same captured import mechanism as compilation and finite runs. Reuse a supplied compilation closure only when its source and import identities match. Changes to caller-owned source, settings or capture objects after submission must not affect the loaded session. Each command reply and output event retains the session's original run/document/revision identity; a ready reply does not acquire later editor text.

The native REPL generates its first solution at startup and further solutions per command; the configured UI batch size must not cap the process lifetime. Preserve backend selection, scope inference and Configurator's length-1 temporal setting. Explicit Z3 accepts a zero default scope; Choco, Alloy and unresolved Auto require a positive startup scope. Requested settings are not evidence that effective per-declaration bounds changed. Optimization's complete-front controller remains a separate workflow.

Retain the staged source and imports while the process is alive, including for native scope/reload commands. Remove its workspace only after actual process closure, and report cleanup failures alongside the actual exit and output. Failed or interrupted import capture creates no solver session and preserves its actual diagnostics/outcome. Native startup failures retain their output and source identity. This internal API does not expose arbitrary REPL commands over HTTP; typed actions, ownership, reload to a new revision and reconnect follow the service requirements below.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

Sources: [native REPL startup and input loop](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/frontend/src/main/java/org/clafer/ig/Repl.java), [Choco scope/reload commands](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/solver/src/main/java/org/clafer/cli/REPL.java), [Alloy scope and integer behavior](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/alloy/src/main/java/org/clafer/alloy/solve/AlloyBackend.java), [Z3 runtime scope overrides](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/solver/src/main/java/org/clafer/cli/ScopedRepl.java).

### Control sessions through native acknowledgements
`req~session-controls~1`

Expose typed enumeration, default/named scope Set/Inc, effective-bound refresh, backend-specific maximum integer, Stop, Quit and Kill actions. Validate action fields, exact loaded UIDs and native integer arithmetic before sending commands; reject unknown fields, line injection and overflowing increments. Delegate backend selection and command behavior to the native implementation. Read actual default/named scopes and reported integer settings after startup and changes. Requested settings, unknown metadata and effective values remain distinct; Choco's unreported lower integer endpoint must not be guessed. Native readback failures keep raw output and require refresh before another scope mutation.

Enumeration preserves exact native records and identifies exhaustion or infeasibility only from recognized native diagnostics in the current bounds revision. A setting change starts a new bounds revision; earlier records retain their original revision and bounds. Native errors, malformed records and Z3 inconclusive search do not become exhaustion. Stop retains the live solver after the current search and skips remaining batch requests. Quit during work waits for that command then sends native Quit; Kill interrupts immediately. Completed records survive interruption.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Recover a session without repeating its commands
`req~session-recovery~1`

The local service owns persistent solver sessions independently of HTTP connections. Tab/session ownership and immutable source identity apply to every action and poll. A repeated request ID with identical content returns the existing request; reuse with changed content fails without running it. Reject ordinary commands during another command or after closure, while retaining explicit Stop/Quit/Kill controls during work. A dropped response or disconnected poll must not cancel or repeat a solver command. Reconnect resumes ordered, paged events from an explicit cursor; completed output and records remain available within the service's stated retention period.

Bound active sessions, retained history and disconnected leases explicitly. Expiry stops the native process and reports closure; evicted or unknown sessions fail explicitly and must never start a replacement automatically. Shutdown closes every owned process before returning. Connection state is separate from solving state. These guarantees apply to the trusted loopback service; public execution isolation remains part of deployment.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Keep persistent solver work visible in Compact Dock
`req~session-dock~1`

IDE Run and Configure Generate batch load a captured source and retain their solver for Next/Get instances. Show Stop, Quit and Kill separately, with unavailable actions disabled according to the owned session state. Keep Compile cancellation separate from solver controls. Editing or switching Draft/Reference or tool does not redirect a command or relabel existing results. Result records retain their bounds revision, and run details retain the captured source/imports. Closing a session retains output and results. Source replacement relinquishes the exact previous process.

Display the resolved backend and effective scopes/integer settings separately from requested startup settings and pending changes. Expose default scope Set/Inc and named scope Set/Inc through a searchable flat, paginated declaration-path and native-UID list; long and deeply nested names must wrap without excessive indentation. The backend selector is locked while its session lives. Reconnect recovers retained events after a transport failure without creating a new solver or advancing twice. A restarted/expired service requires an explicit new Run. Source and raw output remain visible; append output without replacing a user's selection.

Automatic reload follows the replacement contract below. Temporal commands, structured configuration views and optimization fronts retain their existing acceptance obligations.

Covers:
- `intent~human-workspace~1`
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Identify loaded declarations without guessing their names
`req~session-declarations~1`

Obtain declaration UIDs and structured containment paths from the pinned native frontend over the session's captured imports. Keep each path as separate name segments; joining or splitting on a delimiter is not an identity function. Distinguish abstract and concrete declarations, repeated leaf names, relocated declarations and unknown native/internal scope entries. A scope action still targets the exact loaded UID. Search by path or UID without allocating horizontal indentation for deep nesting. Metadata failure must be explicit and must not prevent an otherwise supported native session from running.

Covers:
- `intent~human-workspace~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Prepare retained scopes for a new native session
`req~session-scope-transfer~1`

Prepare a replacement over its own captured source; never rewrite the old session's files. Match a scope only when both old and new native declaration metadata identify one declaration with the same structured containment path and abstract/concrete kind. UIDs, leaf names and joined display paths alone cannot establish a match. Preserve backend-specific behavior: Choco and Z3 carry matched explicit bounds; Alloy takes the larger of the retained and newly loaded bound and keeps native abstract/group adjustments. Unmatched new declarations retain native defaults/inference; removed, ambiguous or unavailable declarations are reported rather than silently retargeted. Do not copy unidentified internal entries across models.

Keep the actual backend and default scope, including Auto’s Choco-range fallback semantics when it selected Z3. Retain explicit startup options and acknowledged runtime integer overrides; Choco's unreported lower endpoint is not reconstructed from an upper endpoint alone. Native commands and readback establish the replacement's effective bounds. A failed load, scope restoration, interruption or metadata inspection cannot establish successful preparation. Startup records produced before scope restoration are provisional; return the first record or bounded outcome obtained after restoration separately. Report native adjustments to retained requests. Preserve raw output and the old session's results and lifetime throughout this preparation.

This internal preparation contract does not by itself implement Compile-triggered promotion, transport retry, cancellation or browser targeting. Those remain required by S15/F04 and #7.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

Sources: [Alloy reload and loadScopes](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/alloy/src/main/java/org/clafer/alloy/solve/AlloyBackend.java), [Choco scope-file precedence and runtime options](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/solver/src/main/java/org/clafer/cli/Utils.java), [Z3 reload overrides](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/solver/src/main/java/org/clafer/cli/Z3Cli.java).

### Replace only the session targeted by successful compilation
`req~session-reload~1`

Compile captures the active session identity along with its source, document revision, settings and import closure. A successful primary JSON compilation automatically prepares a replacement for that exact IDE/Configurator session. An unavailable optional export must not prevent reload; a failed/cancelled/superseded primary compilation must not initiate it. Compilation without a live target remains compile-only. Later edits, tool/slot switches or a new explicit Run cannot redirect a completed compilation to another session. The replacement loads the compiled snapshot, even if the editor already has newer edits, with its captured imports and inference strategy.

Reserve the old session, finish its current native command and stop the rest of its requested batch before capturing acknowledged scopes/settings. Permit only lifecycle controls while replacement is pending. Keep old source-bound results visible; show candidate output as reload preparation, including provisional startup output. Promote only after native restoration and effective readback. IDE additionally requires a ready post-restoration search; Configure preserves the reset-to-empty workflow below and waits for Get instances. Bounded infeasibility or a ready inconclusive result is a distinct loaded outcome, not a load failure. Then retire the old process through native Quit and retain its actual exit/output/history. Failed or cancelled preparation closes only the candidate and releases the old session; its records and enumeration remain usable.

Stop during preparation cancels reload while retaining the old process. Quit/Kill or expiry of the old session also cancels its candidate. Source replacement relinquishes both exact processes. Retried reload requests, lost acknowledgements and reconnect cannot allocate a second candidate or promote/advance twice. A restarted service requires explicit recovery; no replacement silently starts there. Capacity/capture failures are explicit and preserve old work. A retained accepted start can be acknowledged again even if its original compilation capture has since been evicted.

Keep requested operation settings distinct from the native launch settings retained during reload. Report matched/unmatched scope transfers and native adjustments in stable details. A pending replacement prevents overlapping Compile/Run operations in that document; source edits and other documents remain available. Reconnect and lifecycle controls target the pending or active session explicitly. Source and raw output remain visible throughout.

Covers:
- `intent~workflow-parity~1`
- `intent~human-workspace~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

## Shared result foundation

These requirements refine `req~data~1`. The shared matrix requirements below define its presentation and interaction obligations separately; preserving a record alone does not establish UI parity. Tool-specific generated constraints, temporal actions and coordinated chart selection remain in their respective requirements.

### Bind typed results to native declarations
`req~result-schema~1`

Capture semantic parents, supers, cardinalities, group cardinalities (including keyword versus explicit interval) and own reference types/targets from the pinned native frontend over the same import closure as solving. Keep the exact native JSON reference annotation separately: inherited and union references can omit it. Require complete metadata before interpreting records; failure leaves raw native output available. Bind each dataset to its run/source/toolchain identity and captured import digest. Validate declaration paths and inheritance without guessing from readable names; bound the combined containment visits, inheritance entries and projected child entries to 1,000,000 relationships, rejecting excessive expansion explicitly before publishing a dataset; accept both v1 concrete-UID records and `formatVersion: 2` records with explicit per-node `declarationUid` (validating any optional metadata fields when present and rejecting missing `declarationUid` in v2). Inherited children project under each concrete container while retaining their original declaration UID/path. References resolve to compatible concrete identities within the same instance or trace state. This is structural interpretation, not a proof of model feasibility.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Preserve values and exact comparisons
`req~result-values~1`

Retain each complete original record and numeric token, including adjacent large integers, decimals (whether emitted as JSON number tokens by Z3 or exact quoted decimal text by Choco), exact real fractions, strings, concrete references, binary64 doubles (as bare JSON numbers or typed `{ type: "double", value }` objects) and bitvectors (deriving exact unsigned decimal from validated `hex` when `unsigned` is omitted). Compare integers/decimals/reals as exact mathematical values; finite double comparisons use the represented binary64 value while inspection retains its emitted token. Preserve signed zero, NaN and infinities as typed values without claiming an order for NaN. Bitvectors retain width, hexadecimal and unsigned encodings without inventing signed arithmetic, ordering as exact unsigned integers. Native algebraic root expressions stay exact and opaque, without inventing a numerical ordering. An omitted value on a reference-bearing declaration is explicitly unavailable, not a missing feature. Reject duplicate JSON fields, malformed/trailing data, invalid typed encodings (including malformed quoted decimals and quoted non-decimal numbers), unsupported format versions and unknown declaration paths before publishing any part of an appended batch. An explicit JSON nesting limit of 512 reports a failure rather than truncating records.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Keep result membership and temporal identity
`req~result-store~1`

Append records with stable dataset-local IDs, preserving repeated concrete instances and the complete ordered states/loop of each trace. Concrete IDs are scoped to their instance/state; states are not separate variants. Reject foreign run/source/import associations atomically. Retain original records after working-set removal; Undo restores their original position and identity. Export explicitly chooses all retained or working records, preserving exact record text and order. Filtering or removal must not mutate declarations, source, bounds or raw records.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

## Shared feature matrix

### Navigate projected model rows
`req~matrix-rows~1`

Show concrete model rows and typed attributes against stable variant columns. Preserve direct-child-before-inherited-child ordering from the legacy matrix. Use structured projection paths, show full paths on inspection/search, and retain expansion across filtering and tool/document switches. Row search is case-insensitive OR across terms separated by whitespace/commas and searches names, full paths, UIDs and matching valued cells (excluding presence placeholders). Search exposes matching descendants without changing stored collapse state. Recursive projections stop automatic expansion at repeated declarations, include every observed concrete path, and allow explicit expansion one level at a time. Paginate rows without discarding declarations. The nested-quality toggle uses the native compiler's objective attribute UIDs, preserving the legacy exception for UIDs containing `total_`; it does not remove filters or variants.

Covers:
- `intent~workflow-parity~1`
- `intent~human-workspace~1`

Needs: dsn, impl, utest

### Filter and sort generated variants exactly
`req~matrix-filters~1`

Provide Any/Require/Exclude decisions based on actual feature presence, independent of values. Apply case-sensitive regular expressions to complete cell text with semicolon-separated OR alternatives. Combine active feature/value/range filters conjunctively across rows; reject invalid regex or range edits while preserving the last valid filters. Classify `int`, `integer`, `decimal`, `real`, `double` and `bv<N>` rows as numeric (displaying exact unsigned values in bitvector cells while preserving hexadecimal encoding and bit width on inspection). Inclusive numeric bounds share exact mathematical decimal/fraction parsing (including leading `+`, `.5`, `5.`, leading zeros, spaced fractions and explicit `±Infinity`), with no invented aggregate for repeated values: ranges accept only single numeric cells. Sort single numeric cells exactly ascending/descending and restore original ordinal order. Missing, multi-valued, unavailable and unordered cells retain original order in the legacy unsorted group (before numbers ascending, after numbers descending). Distinct dims rows with identical full cell text across every matching variant, irrespective of either page; it never deduplicates or removes variants. Reset filters clears decisions/value/ranges while leaving row search, expansion, sort, membership and selected state independent. These operations do not invoke the solver or edit source/bounds.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Use the matrix without losing source or result context
`req~matrix-dock~1`

Make Matrix directly available in IDE, Configure and Optimize, defaulting to it for new Configure/Optimize batches. Keep source and raw output visible, with raw Results and compiler representations separately accessible. Show matching, working, retained and displayed/page counts; display 100 variant columns per page with navigation to every result. Bound the rendered row window, keep row headers visible during horizontal scrolling, highlight hovered variant columns across IDE, Configure and Optimize, and provide keyboard-operable row/column paging, choices and inspection. Inspection overlays expose exact values, repeated concrete IDs, projected/declaration paths and resolved reference targets without shifting panes. Matrix state belongs to the captured run and stays separate between tools and Draft/Reference; appending completed results preserves filters, expansion, focus and scroll. Show state selection only for multi-state traces or IDE temporal runs (omitting the inert single-option picker for length-one Configure runs), retain whole traces as variants, and explicitly distinguish a missing selected state from an absent feature. Full temporal actions remain in the IDE requirement.

Undoable working-set removal is available in Configure and Optimize while retaining original records; Optimize keeps selection, comparison and chart membership separate in its coordinated-view requirements. Export explicitly names the working set and preserves all its original native JSON records, in original order, as newline-separated `.data` records. This is the pinned native JSON data representation, not a reconstructed legacy text serialization; paired-source and legacy-data import/export remain in the saved-run requirement.

Covers:
- `intent~human-workspace~1`
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

## IDE solution views

### Render retained solutions with native semantics
`req~solution-render~1`

Render full and Diff text/DOT from the same retained instance or complete trace and its captured predecessor using the pinned native SolutionView library. Validate the records against their captured declaration schema and preserve exact typed values, concrete IDs, containment order, all states and the zero-based loop. Native static Diff compares structures; trace Diff compares consecutive states by concrete identity. Produce both settings without compiling source, enumerating a solver or modifying records, bounds or working membership. Bind the response to the requested run/import association, record, predecessor and ordinal; this is rendering, not a new feasibility claim. Clafer text renders the native UID-named model, separately from unchanged raw output.

Keep full/Diff text and DOT downloadable. Graphviz previews retain the native one-box instance or state/next/loop graph meaning, use isolated frames, and cannot run model-supplied scripts or navigate the application. If preview fails, retain text and DOT with a visible error. Cancellation, malformed records, unavailable metadata, explicit rendering limits and conversion failures leave raw results available. Limit encoded input and aggregate native view output to 16 MiB, enforcing the output budget before writing each artifact. Reject decimal text expansion beyond one million exponent positions or a conservative cumulative 16 MiB of plain decimal text across all states of both current and previous records before launching the renderer. These limits report a failure without truncating values or records. Public process isolation remains a deployment requirement.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Inspect the same IDE result in full or Diff
`req~ide-views~1`

Expose Solution text and Solution graph alongside Matrix, raw Results and compiler views. Diff defaults on and can be set before Run. Toggling Diff switches the already displayed solution's text/graph without generating a new solution. Keep every retained solution reachable by stable ordinal, with source revision and bounds context. Preserve the selected result, Diff preference and view between tools and Draft/Reference. New results follow the latest only while the user has selected that behavior; inspecting an older result is not interrupted by an append. Rendering requests and late responses belong to their captured run and selected record; source edits or switching panels must not retarget them. Keep source and raw Output visible and pane geometry stable through rendering, failures and Diff changes. Full temporal commands and assertion presentation remain separate acceptance work in #9.

Covers:
- `intent~workflow-parity~1`
- `intent~human-workspace~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Control temporal searches without losing their target
`req~temporal-controls~1`

Expose typed Fork from zero-based state k, Next configuration and maximum trace length for loaded temporal IDE sessions. Fork and Next configuration carry the selected retained ordinal and bounds revision; reject a stale, older, static or unavailable target before native execution. Delegate trace/configuration enumeration to the pinned backend. Fork preserves states before k and native uniqueness rules: Alloy permits k up to min(current.states, traceLength - 1) so shorter looping traces can fork at their observed length, whereas Z3 requires 0 <= k < current.states; do not impose Z3's additional difference-at-k rule on Alloy. Keep every state and loop as one retained trace. Recognized absence of a Fork alternative or another configuration is distinct from ordinary trace exhaustion and model infeasibility. Unrecognized output, cancellation and inconclusive search must not become a no-alternative claim.

Determine the initial trace bound from the captured native model options and successful native launch overrides. Native Alloy translated-model capability and static results/exhaustion take precedence when Alloy lowers final-only temporal syntax to a static model; do not expose trace commands or invent a trace bound for that loaded backend. A runtime trace-length change requires a matching native acknowledgement, starts a new bounds revision, and invalidates the active action target until another trace is generated. Scopes and integer changes likewise invalidate that target while preserving earlier records and their original bounds. Unknown trace bounds remain unknown. Restore acknowledged trace length on Compile reload along with scopes; an incompatible replacement fails explicitly and leaves the previous session usable. Configure retains its length-one workflow. Preserve ownership, serialized commands, request replay, Stop/Quit/Kill and reconnect guarantees.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Make temporal controls explicit in the dock
`req~temporal-dock~1`

Provide an optional startup trace bound in IDE settings, with the native source default when blank. Show state/Fork, Next configuration and runtime trace-bound controls only for a detected temporal result/session. Use zero-based state labels consistent with native traces. Keep these commands bound to the selected active trace; when inspecting an older trace, disable them and offer an explicit return to the active trace. A bounds change keeps the old trace readable but requires Next before Fork/configuration. A user-requested temporal search follows its new result; ordinary background appends still respect Follow latest. Retain preferences independently across tools and Draft/Reference. Show captured trace bounds beside retained views, keep raw output, and preserve source/Output geometry through actions, settings, errors and downloads.

Covers:
- `intent~workflow-parity~1`
- `intent~human-workspace~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Preserve native assertion selection and bounded outcomes
`req~assertion-checks~1`

Check all assertions, or the native numeric line selection, in a loaded IDE session. Blank/non-positive line means all. Capture assertion identities, source expressions and file/local/combined-model locations from the pinned frontend and the same import closure as solving. Preserve native selection: Choco/Alloy match file-local spans across the imported files; Z3 matches the starting line in the combined model. Do not silently turn a native line into a file-qualified selection. An unavailable catalogue is not an empty assertion set.

Record each selected assertion's bounded no-counterexample, counterexample, undefined or unreported status, with matching complete instance/trace witnesses and the check's exact source, backend, bounds and bounds revision. Match native reports to captured metadata, including multiline expressions; source text or JSON string values cannot masquerade as another diagnostic. A complete check requires all selected outcomes, their required witnesses and the backend's completion evidence. Preserve completed outcomes and witnesses before interruption, while keeping incomplete, inconclusive, cancellation, timeout, output limit and protocol/tool errors explicit. A ready prompt alone does not prove that requested assertions were checked. Zero assertions is a separate result.

No-counterexample is a bounded claim, never an unbounded proof. Distinguish established feasible, infeasible/vacuous and unknown model feasibility: same-bounds enumeration results or witnesses establish feasibility; a native base-model vacuity report or a same-bounds empty initial base-model search establishes infeasibility. An empty Alloy search with raw escapes may reflect a restricted run command and cannot alone establish assertion vacuity. Enumeration exhaustion after valid solutions is not infeasibility. Unknown bounds or feasibility remain unknown. A bounds change cannot relabel earlier checks. Assertion witnesses do not advance the enumeration count or replace the native active Fork/configuration target. Preserve serialized requests, owner/source identity and replay; Quit waits for the current check, while Kill retains completed captured output. Optional k-induction is outside this bounded workflow.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Inspect assertion outcomes without losing the model
`req~assertion-dock~1`

Provide visible IDE Check all and native-line controls plus an Assertions view. Explain the loaded backend's line selection and show the actual captured source locations. Keep Check bound to its loaded Draft/Reference session even when the editor has newer edits or another document becomes active. Retain successive checks with their bounds and per-assertion outcomes; keep large lists usable through paging. Source links navigate only the matching current revision, otherwise show read-only captured source. Selecting a witness opens its matching native Text/Graph view with the complete trace and loop, without executing another search or changing the native action target. Keep source and Output visible, geometry stable, and preferences independent across documents/tools. Missing metadata, partial checks and unknown feasibility must not appear as a green successful check.

Covers:
- `intent~workflow-parity~1`
- `intent~human-workspace~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest


### Inspect the loaded Clafer Model without advancing search
`req~runtime-model~1`

Expose the existing Clafer Model operation for a loaded Alloy IDE or Configure session, including native Auto when it resolves to Alloy. Availability follows the resolved backend, not a guessed property of the source or the currently selected future backend. Reject this operation for Choco, Z3 and Optimize. Execute the native runtime command against the captured session; do not substitute a compiler export or reconstruct scopes and unsat markings in the browser.

Keep the exact native report in Output and a retained read-only analysis view, associated with its source, backend, bounds and bounds revision. Preserve native imported file headings, local line numbers, scope annotations, integer range and unsat markings. Absence of unsat markings does not prove feasibility or exhaustiveness of the explanation. A report is complete only with the native header and successful command completion; errors, unrecognized or interrupted output retain their captured text with an explicit incomplete outcome. Downloads preserve the selected captured stdout/stderr without HTML interpretation. The view remains separate from authored source and compiler representations.

Inspection does not enumerate, change bounds, replace the active trace/Fork target, update assertion feasibility or discard retained results. Preserve serialized ownership, replay and Quit/Kill behavior. Keep successive reports selectable after bounds/source edits or session closure; newer work cannot relabel an older report. A command started in Draft or Reference remains bound to that loaded session after navigation. Large reports scroll within their analysis pane; source and Output remain visible and their geometry does not shift.

Covers:
- `intent~workflow-parity~1`
- `intent~human-workspace~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

Sources: [legacy IDE Clafer Model operation](https://github.com/gsdlab/ClaferIDE/blob/e7f838556e64e3668876e8bb46e1cca77cb58a74/Server/Backends/backends.json), [legacy Configurator Clafer Model operation](https://github.com/gsdlab/ClaferConfigurator/blob/43dcc3176f/Server/Backends/backends.json), [pinned native report and unsat mapping](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/alloy/src/main/java/org/clafer/alloy/solve/AlloyBackend.java), [native core inspection](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/alloy/src/main/java/org/clafer/alloy/solve/AlloySession.java).

### Generate honest configuration batches
`req~configuration-batches~1`

Run starts a Configurator batch with the captured limit (default 10); Get instances requests that many additional configurations from the same loaded session. Retain each completed native record once, append rather than replace earlier results, and keep feature/value filters and working-set removals when a batch appends. Report completed and requested counts for the active/finished request separately from cumulative retained and currently matching variants. Stop waits for the current search and keeps its result; Quit/Kill and errors preserve completed results with their actual outcome. A batch limit, an empty filtered view, interrupted work and native search exhaustion are distinct. A requested count is never completion evidence. Request replay cannot generate or count a second batch.

Static configurations remain static instances, with no invented state controls. Do not inject a trace bound into known-static Choco/Alloy/Z3 or Auto models. Use the pinned native Alloy translated-model capability for final-only static reductions; source syntax alone does not determine that capability. Temporal configuration retains the native length-one workflow. A temporal model requiring a longer trace is bounded-infeasible at length one; do not substitute a longer trace, near-miss or relaxed instance. Imported options and actual backend/default/named/integer bounds remain captured. Keep source and Output visible through append, partial completion and failure.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`
- `intent~human-workspace~1`

Needs: dsn, impl, utest

Sources: [legacy batch controller](https://github.com/gsdlab/ClaferConfigurator/blob/d69c3b03994aa61583a0093e8cd17c6ea0f46072/Server/Client/utils/worker.js), [legacy length-one backend](https://github.com/gsdlab/ClaferConfigurator/blob/d69c3b03994aa61583a0093e8cd17c6ea0f46072/Server/Backends/backends.json), [native Alloy enumeration and near-miss explanations](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/alloy/src/main/java/org/clafer/alloy/solve/AlloyBackend.java).

### Reuse captured feature choices as constraints
`req~feature-constraints~1`

Configure exposes the current matrix's Require/Exclude decisions as copyable top-level Clafer presence constraints. Require means some occurrence along the full containment projection across all parent instances; Exclude means none. Inheritance, repeated names and deeply nested projections retain their captured declaration identity. Use native source names with an explicit root qualifier, never stripped compiler UIDs or concrete instance IDs. Check each path segment against the captured declaration namespace; report ambiguous, unrepresentable or reference-traversing paths and disable copying/downloading the incomplete set rather than silently omitting a decision or choosing another feature.

Export all feature decisions, including hidden/collapsed/off-page rows, regardless of matching variants, working removals, sorting or Distinct. Do not translate regex, numeric range or display filters. A presence choice on a valued feature remains a feature choice. Any removes its constraint. The view identifies the captured tool/source/revision and warns when the editor is newer; copy/download never edits source, executes a solver, changes bounds or targets another Draft/Reference. Keep text selectable when clipboard access fails. Users manually paste into the corresponding model at top level, Compile and Get instances; temporal constraints apply in every state, not only a selected state. Source and Output remain visible and stable. Empty choices and rejected paths have explicit messages.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`
- `intent~human-workspace~1`

Needs: dsn, impl, utest

Sources: [legacy feature constraints](https://github.com/gsdlab/ClaferConfigurator/blob/d69c3b03994aa61583a0093e8cd17c6ea0f46072/Server/Client/modules/md_constraints.js), [native root and inherited name resolution](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/frontend/src/main/java/org/clafer/frontend/Resolver.java).


### Reset Configurator generation without losing loaded settings
`req~configuration-reset~1`

Configure exposes Reload for the captured, ready session. Explicit Reload uses its loaded source and complete import closure, even if the editor has newer edits; Compile remains the operation that loads edited source. Keep the actual backend policy, acknowledged scopes, integer settings and length-one temporal bound through the existing atomic replacement contract. Captured imports can come from that same owned live session when the compiler capture cache is absent. Reject changed source/digests, another tab's session, stale targets and overlapping replacements. Reconnect/retry cannot reset or allocate twice.

Both explicit and Compile-triggered Configure reloads commit an empty generation after native restoration/readback, with no automatic batch and no exhaustion claim. Provisional startup records remain Output only. Get instances then generates the requested batch from the beginning of the restored search. Only successful replacement resets the matrix: clear prior variants, removals/Undo, feature choices, and display/navigation state. Failed or cancelled reload retains the old matrix, filters and usable session. Preserve raw output and prior run history; reset is not deletion of provenance. Keep source and Output visible and retain Draft/Reference/tool identity throughout.

Retain value regex/range filters only for uniquely matched full declaration projections whose effective primitive reference type and set/bag shape are unchanged. Carry exact patterns and range strings, never reinterpret numbers or concrete object identities. Report filters omitted for removed/renamed/ambiguous declarations, changed projection/type or object-reference values, and let users reapply them explicitly. Hidden/off-page filters participate; compatible filters may leave no matching variants. Reset feature choices to Any even when the same row retains a value filter. Carry transfer state through background reloads and later append; unrelated new Runs/documents start fresh.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`
- `intent~human-workspace~1`

Needs: dsn, impl, utest

Sources: [legacy reload/reset and Compile callback](https://github.com/gsdlab/ClaferConfigurator/blob/d69c3b03994aa61583a0093e8cd17c6ea0f46072/Server/Client/client.js), [legacy generation reset](https://github.com/gsdlab/ClaferConfigurator/blob/d69c3b03994aa61583a0093e8cd17c6ea0f46072/Server/Client/utils/worker.js), [legacy feature/value filtering](https://github.com/gsdlab/ClaferConfigurator/blob/d69c3b03994aa61583a0093e8cd17c6ea0f46072/Server/Client/controllers/filtering_controller.js). The old controller applied retained value filters before clearing its internal value map; the workbench keeps compatible values explicitly and reports omissions.

### Enumerate and retain static optimization fronts
`req~optimization-session~1`

Optimize uses the pinned objective-aware Choco/Z3 session, with Auto delegated to the native tool. Enumerate until native exhaustion, interruption or an explicit failure; do not apply the finite adapter's batch limit or an implicit Z3 enumeration cap. Preserve every emitted original instance, including distinct configurations with tied objective vectors. Mark a front complete only on recognized exhaustion in the captured bounds; report an empty infeasible search separately. Without objectives, describe feasible-instance enumeration rather than inventing a Pareto objective. Scope and integer override checkboxes are visible beside Optimize: enabled defaults are 25 and 127 for Auto/Choco; Z3 omits the integer control. Unchecking an override omits its launch argument and labels it native/source; report the native effective bounds separately. Scope/integer settings stay fixed within a front; runtime mutations and Compile-triggered replacement cannot mix bounds or edited sources into it.

Stop finishes the current native search, retains its completed record and leaves Continue available. Continue resumes the same search. Quit and Kill retain completed records with an explicit incomplete outcome unless exhaustion was already established. Completed searches retire their native process and permit a new optimization. Lost acknowledgement/reconnect cannot start or advance twice; source edits and Draft/Reference/tool switches retain captured targeting. A bounded native timeout, interrupted encoding, unknown response or malformed output must not establish a complete front. Such failures retire the search; Continue is reserved for deliberate Stop, so later exhaustion cannot hide a missing or invalid point. Keep native diagnostics and exact records available throughout.

Capture every objective's actual native order, min/max direction, source location, source syntax and resolved expression from the same imported model as the results. Preserve long/multiline expressions and distinguish objective definitions from the broader quality-attribute catalogue. Reject temporal models using native frontend metadata, including source syntax that another backend can reduce to static; temporal optimization policies remain outside this UI's parity scope. Finite adapter requests remain explicitly capped and distinguish their limit from exhaustion.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`
- `intent~human-workspace~1`

Needs: dsn, impl, utest

Sources: [legacy optimizer flags](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Backends/backends.json), [native Choco objective enumeration](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/solver/src/main/java/org/clafer/cli/REPL.java), [native Z3 certified points](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/z3/src/main/java/org/clafer/z3/ParetoSearch.java).


### Load models and append saved instances without inventing solver provenance
`req~model-data~1`

Optimize offers Run optimization, enabled by default. With it off, Load model captures the complete source/import closure and native static declarations/objectives without starting a solver search. Show an empty matrix and captured objective definitions; do not label model compilation feasible or infeasible. Report source errors and reject temporal models. Failed/cancelled replacement leaves the previous analysis usable. Later Run may reuse the captured imports only for the matching source revision. Starting a new optimization supersedes a pending model-only load, preventing its late response from replacing the newer analysis.

Add instances captures the established analysis identity before reading the file. Permit a successful model-only context or a closed optimization; do not append to an advancing or resumable solver. Edits and tool/Draft/Reference switches do not redirect the append. Reject a replaced model/result context. Validate the entire input and its native declaration/schema association before adding anything. A failed file leaves the current records, filters and selection unchanged. Repeated concrete IDs in different instances remain distinct variants.

For native JSON `.data`, retain each exact original record, all numeric tokens and the import filename. Accept whitespace-separated static instance objects, including multiline objects and braces in strings. Decode files as strict UTF-8, rejecting invalid bytes rather than replacing string data. Reject empty files, trailing garbage, incomplete final records, duplicate JSON fields, unknown declaration identities, invalid typed values and trace envelopes. Files and combined analysis data have an explicit 64 MiB limit; JSON nesting is limited to 512. Exceeding a limit reports an error and keeps previous data. Legacy text serialization and paired/export-set round trips remain separate saved-data acceptance work.

Imported batches have unknown provenance. Structural compatibility does not establish feasibility, optimality or completeness. Label model-only and mixed native/imported analysis accordingly, including inspection and raw-result views. Preserve source and Output, the original native front's records, current matrix filters and the independent Draft/Reference contexts while compatible files append. Raw-record downloads retain their current explicit working-set meaning.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`
- `intent~human-workspace~1`

Needs: dsn, impl, utest

Sources: [legacy model-only and Add Instances actions](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/client.js), [legacy append preprocessing](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/utils/utils.js).

### Distinguish optimizer time limits and preserve their captured settings
`req~search-limits~1`

Settings exposes independent optional Z3 Time per solver check and Encoding time limit in milliseconds, only for explicit Z3. Blank omits the command-line override and preserves native/source settings; positive supported integers set an override. Explain the native optimization default of 10,000 ms per check when not overridden by source, the default unlimited native encoding budget, and that cooperative encoding limits do not interrupt an active solver check. The service command deadline is a separate limit. Settings apply to the next Run, never mutate a loaded session or Continue, and keep the captured Draft/Reference destination. Run details retains the original requested values after settings change.

For interrupted optimization, retain a structured cause distinguishing Z3 encoding deadline, per-check timeout, other native unknown, service command deadline, output limit, cancellation and Kill when native evidence identifies it. Preserve whether the command was capturing imports, starting the model/first search, searching subsequently or closing the solver. A shutdown deadline after established exhaustion does not invalidate the completed front. Do not infer a precise internal solver stage from a host deadline. Classify the native diagnostic itself: incidental words in advice, model strings or raw JSON must not turn a solver-check timeout into an encoding timeout. Unknown/resource limits remain inconclusive rather than guessed timeouts.

Present the relevant recovery action in the optimizer status and retain the exact native diagnostic in Run details and Output. Encoding limits point to Encoding time limit, solver-check timeouts to Time per solver check, and host deadlines to reducing scope or operator configuration. Interrupted searches retain earlier points, never establish infeasibility or front completeness, and do not allow Continue to hide a gap. Source and Output stay visible and stationary throughout settings, failure and inspection.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`
- `intent~human-workspace~1`

Needs: dsn, impl, utest

Sources: [native timeout options](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/solver/src/main/java/org/clafer/cli/Main.java), [native solver-check timeout diagnostics](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/z3/src/main/java/org/clafer/z3/SolverSession.java), [cooperative encoding budget](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/z3/src/main/java/org/clafer/z3/EncodingBudget.java).

### Reuse complete optimization results with explicit provenance
`req~optimization-cache~1`

Optimize offers Use cached results, off by default and disabled for model-only loading or an active solver. Capture this choice with the operation before asynchronous work; a retry has the same choice and cannot solve or replay twice. A failed or cancelled lookup reports unavailable and does not silently launch a solver or substitute stale data. With caching off, always execute the native solver. With it on, establish the complete native static source/import capture before lookup. A miss starts a fresh optimization using exactly that capture, without refetching imports between lookup and solve. An explicit matching Compile/Load model capture stays frozen under the existing import contract; otherwise a changed remote import invalidates reuse even if editable source is identical.

Key entries by the complete editable bundle, entry/import base, complete captured import contents/identities, native declaration/objective metadata, all requested solver settings and the pinned compiler/solver versions. Requested Auto/Choco/Z3 policies remain distinct. UI document IDs, revisions and request IDs do not change computational meaning; a hit binds to the newly captured target identity and separately retains the original solver run identity and completion time, actual backend and effective bounds. Reusing identical source in Draft/Reference never redirects either workspace.

Only native, schema-valid complete static searches with known effective bounds and clean shutdown enter this cache. Preserve original exact records, tied configurations, bounded-infeasible outcomes and raw solver output. Interrupted, malformed, unknown, deliberately stopped or imported/mixed results cannot populate it. A hit starts no solver and cannot Continue; output and inspection explicitly identify the cached origin, rather than implying a new solver proof. During paged delivery, show Receiving retained results until all records are present. Appending imported data changes only that analysis; it cannot change the cached verified front.

The cache is owned by the current browser session and lives in the service, with at most 16 entries, 128 MiB overall, 64 MiB per entry and a 30-minute lifetime. Eviction, expiry and service restart produce a miss, never stale substitution. Oversized or failed cache storage leaves the fresh result intact and reports why it was not stored. Cache availability is separate from durable saved analysis. Source and Output stay visible, and original provenance, current target and hit/miss/bypass remain distinguishable.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`
- `intent~human-workspace~1`

Needs: dsn, impl, utest

Sources: [legacy opt-in cache and full-model lookup](https://github.com/gsdlab/ClaferMooVisualizer/blob/696f75a9e5fcd9c919b787c3cac6cf287f5ed329/Server/ClaferMooVisualizer.js), [legacy cache invalidation cases](https://github.com/gsdlab/ClaferMooVisualizer/blob/696f75a9e5fcd9c919b787c3cac6cf287f5ed329/Server/test/java-server.test.js).

### Keep analysis selection and comparison independent of filtering and removal
`req~analysis-selection~1`

Optimize exposes selection from matrix headers, a direct Compare view and an optional desktop Split View mounting two coordinated Optimize views side by side (collapsing cleanly at narrow viewports without horizontal overflow). Selection uses retained run-local variant identities and has no size cap. Selecting all matching variants includes every matching page and adds to the existing selection; clearing or unselecting changes only selection. Hover and keyboard focus share the same identities across connected analysis views, including live across side-by-side Split View panes. Draft/Reference and different runs keep independent analysis state.

Filters determine matching working variants. Removal changes only working membership and is undoable; neither removal nor filtering silently clears selection or alters retained records. Comparison includes all selected variants, explicitly marking filtered-out and removed ones. Save selected exports exactly those original native JSON records in original retained order, including selected records outside the current filter/page or removed from the working set. Save working retains its existing distinct meaning. Appending data preserves existing IDs, selection and filters without automatically selecting new records.

Compare common, different and unresolved cells using complete projected containment paths, independent of the matrix's Find, collapse, quality visibility, Distinct, sort and pagination settings. Compare typed value multisets, preserving occurrence counts; numeric equality uses exact values rather than rounded display numbers. Reference targets retain their native identities, and algebraic values are compared only by exact symbolic representation; comparison does not claim graph isomorphism or algebraic equivalence. Unavailable values cannot establish a common value. Cell inspection retains concrete paths, exact values and original provenance. Paginate both rows and selected columns without truncating comparison membership or exports. Source and Output remain visible and stationary.

Sources: [legacy comparison and selected export](https://github.com/gsdlab/ClaferMooVisualizer/blob/696f75a9e5fcd9c919b787c3cac6cf287f5ed329/Server/Client/modules/md_variant_comparer.js), [legacy comparison data](https://github.com/gsdlab/ClaferMooVisualizer/blob/696f75a9e5fcd9c919b787c3cac6cf287f5ed329/Server/commons/Client/model/data_table.js). This refines `req~optimize~1`; chart encodings and linked chart rendering remain separate work.

Covers:
- `intent~workflow-parity~1`
- `intent~human-workspace~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Bind objective values to captured native definitions
`req~objective-values~1`

Objective dimensions keep native source order, min/max direction and full source expressions. Resolve value projections from the native frontend's expression tree and declaration identities, never from labels or regular expressions over source. Bind them to the same captured schema and retained record as the analysis; edits, imports, source tabs and later runs cannot retarget a value.

Support numeric reference navigation, inherited declarations, object-reference navigation, parent navigation, constants (including fixed-width bitvector and binary64 literals), cardinality, addition, subtraction, negation, exact integer/real multiplication and division (truncated toward zero for integers, exact rational for reals), exact integer/bitvector remainder, width-exact wrapping unsigned bitvector arithmetic (`+`, `-`, `*`, unary `-`, unsigned `/` and `%`, wrapping `sum`/`product`, unsigned `min`/`max` and comparisons, rejecting implicit mixing across bit widths or with non-bitvector numeric types), explicit sums and integer/real/bitvector products, numeric min/max, set union/difference/intersection and conditionals (`if ... then ... else ...` with set quantifiers, boolean logic, set equality/membership and numeric comparisons). Numeric scalar extraction sums distinct integer/decimal/real values while requiring a single distinct value for scalar bitvector or binary64 extraction (matching native Z3); explicit sums and products count each distinct referenced head, retaining repeated head occurrences across union operands as the native frontend does (empty sum is zero; empty product is one). Preserve exact integer, decimal, rational and unsigned bitvector values. Numeric promotion follows the captured expression type, including empty numeric collections and aggregate identities, both conditional branches and mixed numeric set operands; deduplication, missing instances or an unchosen branch cannot turn real division into integer truncation. Integer-only subexpressions retain integer division before an enclosing real operation, and binary64 subexpressions inside a real objective retain IEEE-754 binary64 rounding before exact conversion to real (rejecting non-finite values); top-level double objectives remain explicitly unavailable to match native Z3 (`ParetoSearch` accepts only integer, decimal, real or bitvector objectives). Unavailable references, fixed-point decimal multiplication/division/product (which depend on solver decimal scale), non-integer/non-bitvector remainder, division/modulo by zero, nonnumeric or opaque algebraic results, context-relative local goals and unsupported expression operators (such as filtered aggregates) produce an explicit unavailable value; they never become zero or a guessed value. Empty numeric extraction/sum/min/max coerces to zero for integer/decimal/real expressions, whereas absent scalar bitvector or binary64 extraction stays unavailable. Exact arithmetic limits decimal expansion to exponents from −10,000 through 10,000; a calculation outside that bound is unavailable with an explanation, while individual original values remain inspectable. Unsupported expression shapes remain visible with their original source/direction and a reason, so chart rendering cannot silently omit an objective or fabricate its axis data. Comparison to compiler-derived helper values and native Choco/Z3 counterexamples must substantiate the supported semantics.

Expose per-variant objective values with inline goal expressions in table headers and exact inspection in the Objectives view. Page records without truncating the objective catalogue or stored results. Derived values are presentation of captured records, not a new solver proof; imported records retain unknown feasibility/optimality provenance. Source and Output remain fixed. This refines `req~optimize~1`.

Sources: [native numeric promotion and division](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/z3/src/main/java/org/clafer/z3/NumericEncoding.java), [native numeric extraction and explicit aggregation](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/z3/src/main/java/org/clafer/z3/ExpressionEncoder.java), [native expression tree](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/frontend/src/main/java/org/clafer/frontend/Ir.java), [legacy goal binding](https://github.com/gsdlab/ClaferMooVisualizer/blob/696f75a9e5fcd9c919b787c3cac6cf287f5ed329/Server/commons/Client/model/clafer_processor.js).

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest


### Coordinate exact objective ranges
`req~objective-ranges~1`

Each captured objective has independent minimum and maximum inputs. Blank means the observed retained bound, with exact values shown as placeholders; explicitly entered bounds remain stable when more records arrive. Compare integers, decimal/scientific input and rational fractions exactly, including values beyond binary64 precision. Never reverse bounds because an objective is minimized. Observed domains include all retained records and ignore filters/removal; they extend when compatible records are appended.

Range predicates combine by conjunction with all matrix feature/value filters. An unavailable objective value cannot satisfy an active range and is never substituted with zero; without a range that record remains available. Invalid numbers or minimum greater than maximum show an explicit error and keep the previously applied range. No matches is a filter result, not an infeasible-model claim. Clearing either bound leaves the other intact. Clear objective ranges leaves feature/value filters untouched; Matrix Reset filters clears both families.

Ranges belong to the captured analysis, independently for Draft/Reference and later runs. They change matching membership only: selected IDs, working removals/Undo, exact working/selected exports and the retained objective-value table keep their original membership. Active ranges and matching counts remain visible, including after navigation. Input focus, invalid drafts and open objective details survive unchanged polling and compatible append. Source and Output stay fixed. Chart rendering and brushing will consume the same matching state under `req~optimize~1`.

Sources: [legacy range inputs](https://github.com/gsdlab/ClaferMooVisualizer/blob/696f75a9e5fcd9c919b787c3cac6cf287f5ed329/Server/Client/modules/md_goals.js), [combined filtering](https://github.com/gsdlab/ClaferMooVisualizer/blob/696f75a9e5fcd9c919b787c3cac6cf287f5ed329/Server/Client/controllers/filtering_controller.js), [observed domains](https://github.com/gsdlab/ClaferMooVisualizer/blob/696f75a9e5fcd9c919b787c3cac6cf287f5ed329/Server/commons/Client/model/data_table.js).

Covers:
- `intent~workflow-parity~1`
- `intent~human-workspace~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest

### Render the linked bubble front
`req~bubble-chart~1`

The Optimize Bubble view assigns captured objectives to X, Y, color and radius through direct drag/drop (onto SVG X/Y axes, color/size legend items or assignment menus) and keyboard selects. Defaults use the first four native objectives in order. A single objective uses retained variant index for the other axis; moving it between X/Y also moves the index. Assignments and drag payloads are local to the captured run. Every objective remains available by full source/direction, including long expressions and unsupported projections. Models with no objectives have no fabricated front axes.

Use raw linear domains over the working dataset, independent of active filters, without minimize/maximize reversal. Filtered-out working variants render as translucent non-interactive ghost circles behind matching points without rescaling domains; working removal/Undo can change domains. Color runs red–yellow–green from raw low to high. Radius varies linearly from 8 to 16 pixels with a concentric circle-size legend graphic. A constant domain centers equal positions and uses a uniform middle color/radius, explicitly identified as constant; this replaces the legacy degenerate color/radius fallback that could extrapolate outside its legend. An unassigned color/radius is uniform.

Preserve exact values for bounds, inspection, filtering and exports. Subtract exact values before approximating their relative screen positions so adjacent large integers do not collapse merely through binary64 conversion. Relative decimal exponent expansion beyond 20,000 digits or otherwise unrenderable coordinates produce an explicit unplotted reason, with exact values still available. Unavailable assigned values cannot be invented or silently omitted: report unplotted counts and allow inspection of every matching record. There is no point cap or deduplication of tied configurations.

Point click and keyboard activation share stable selection with Matrix and Compare; hover/focus shares highlighting and includes exact assigned values in point tooltips. Intermediate exact axis ticks appear when space permits. Keyboard navigation and a matching-variant picker make overlapping/tied points reachable. Selection, working membership and filters remain separate. Exact inspection includes every goal, captured source/run provenance and original records, including imported/partial results without stronger proof claims. Unchanged updates preserve focused point/control DOM. Source and Output remain visible and stationary; charts resize within their pane.

Sources: [legacy assignments and one-goal fallback](https://github.com/gsdlab/ClaferMooVisualizer/blob/696f75a9e5fcd9c919b787c3cac6cf287f5ed329/Server/Client/modules/md_graph.js), [legacy raw scales and radius](https://github.com/gsdlab/ClaferMooVisualizer/blob/696f75a9e5fcd9c919b787c3cac6cf287f5ed329/Server/Client/visualizers/graph_visualizer.js). This refines `req~optimize~1`; parallel coordinates, spider scaling and brushing remain separate acceptance.

Covers:
- `intent~workflow-parity~1`
- `intent~human-workspace~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest


### Navigate the bubble viewport
`req~bubble-viewport~1`

Bubble supports wheel zoom anchored at the pointer, background dragging to pan, and explicit Zoom in, Zoom out and Reset view controls. Shift-drag also pans from a point. With the plot focused, plus/minus zoom, arrows pan and Home restores the full-domain view. Point arrow navigation remains independent; navigating to an offscreen point or choosing it in the matching picker brings it into view. Pointer drags cannot accidentally toggle point selection.

Zoom/pan changes only point positions and raw X/Y axes. It never changes working membership, filters, selection, exact values, color or radius. The viewport is local to the captured run, survives polling, filtering, data append and tab/target switches, and resizes with its pane. Changing X/Y assignment resets it to show the new dimensions; color/size changes preserve it. Reset view leaves every analysis setting intact. Unsupported/no-objective views retain their explicit unavailable state.

Use exact raw-domain interpolation for axis labels before any display abbreviation, preserving large adjacent integer distinctions. Abbreviated labels retain full values in their titles. Offscreen records remain available for exact inspection and keyboard navigation. Pointer zoom is bounded to 0.000001–1,000,000 times the full-domain scale for a finite screen transform, with the current factor exposed and controls disabled at the limits. Source and Output stay visible and stationary, including during drags and reset.

Source: [legacy graph viewport](https://github.com/gsdlab/ClaferMooVisualizer/blob/696f75a9e5fcd9c919b787c3cac6cf287f5ed329/Server/Client/visualizers/graph_visualizer.js). This completes O22; screen-space zoom does not change the legacy raw chart encodings.

Covers:
- `intent~workflow-parity~1`
- `intent~human-workspace~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest


### Render and reorder parallel coordinates
`req~parallel-chart~1`

Optimize Parallel includes retained variant ID and every captured objective, in native order by default. Native objective expressions and directions remain available in full. All working records provide grey context and numeric domains; every matching record has its own selectable foreground path without a rendering cap. Missing or unsupported values form explicit gaps with inspectable reasons, never invented coordinates or joined segments across unknown axes. With no objectives, no chart axes are inferred.

Min–Max uses each axis's raw working-data extent. 0–Max replaces only objective lower endpoints with zero; the variant-ID axis retains its observed bounds. Preserve this raw behavior for negative endpoints, reversed domains and offscreen extrapolation, without preference normalization or clamping to invent data. Zero-width domains use a centered display and explicit domain labels. Numeric coordinates and axis labels retain the same exact-before-screen-approximation rules as Bubble, with intermediate axis ticks when height permits. Filters hide foreground lines without shrinking working domains or context; removal/Undo may change domains.

Drag an axis label to reorder it, with an insertion guide and keyboard move controls. Reordering and scale choice are captured-run view settings: they survive filtering, append, updates and Draft/Reference changes, without altering ranges, selection, retained IDs or exports. Reset axes resets only order. Axis labels and reordered axes remain keyboard accessible; every axis is reachable through horizontal scrolling in the chart pane.

Pointer/keyboard activation shares selection with Bubble, Matrix and Compare. Hover/focus uses linked highlighting that emphasizes the active path and dims other foreground polylines without moving the clickable line. Keyboard navigation and a matching-variant picker reach overlapping or incomplete paths; exact inspection includes all goals and captured/native/cache/import provenance. Unchanged updates preserve focused DOM. Source and Output stay visible and stationary.

Sources: [legacy axes and scale choices](https://github.com/gsdlab/ClaferMooVisualizer/blob/696f75a9e5fcd9c919b787c3cac6cf287f5ed329/Server/Client/modules/md_parallel_coordinates.js), [legacy domain, context, reorder and selection behavior](https://github.com/gsdlab/ClaferMooVisualizer/blob/696f75a9e5fcd9c919b787c3cac6cf287f5ed329/Server/Client/custom_parallel_coordinates/parcoords.js). Brushing remains separate acceptance in O13.

Covers:
- `intent~workflow-parity~1`
- `intent~human-workspace~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest


### Coordinate exact parallel-axis brushes
`req~parallel-brushing~1`

Dragging a parallel objective axis commits an inclusive interval to the same exact per-objective range used by Objectives, Matrix, Bubble and comparison matching. Dragging inside an active brush box slides the window while preserving its span, and dragging its top or bottom handle resizes one bound independently. Clicking an axis clears only that axis's range. Axis labels still reorder separately. Explicit Range controls provide keyboard min/max editing and clearing; invalid input keeps the last valid interval and explains the error. Clear ranges clears objective and ID ranges while preserving feature/value filters, selection and working removals; Matrix Reset filters clears all filter kinds.

Retained variant ID has a separate range filter shared by these views, visibly distinguished from objectives. It uses stable ordinals without renumbering records or changing selection/export membership. This repairs the legacy ID-axis brush's attempted lookup in the objective-only range map, rather than reproducing that failure. Clearing objective ranges in Objectives preserves the independent ID range.

Brush endpoints interpolate exact raw values from the approximate pixel positions. No absolute-value binary64 conversion, snapping to selected records, preference reversal or silent dropping of fractional precision is allowed. Scientific fractions are valid exact bounds, so large exponent domains retain editable values without huge expansion. Reverse raw domains are sorted into mathematical min/max. Constant and unavailable domains have explicit behavior: a drag on a constant includes that value; an unavailable domain cannot invent an interval. Existing shared ranges are drawn on their axes after reorder, scale switches, filtering, append and target restoration.

A cancelled, disconnected, superseded or changed-data gesture does not commit a stale interval. Dragging an axis cannot select a line. Range edits remain bound to their captured run and cannot retarget Draft/Reference. Source and Output remain stationary; controls and chart stay inside the analysis pane.

Sources: [legacy brush events](https://github.com/gsdlab/ClaferMooVisualizer/blob/696f75a9e5fcd9c919b787c3cac6cf287f5ed329/Server/Client/custom_parallel_coordinates/parcoords.js), [legacy shared quality filter](https://github.com/gsdlab/ClaferMooVisualizer/blob/696f75a9e5fcd9c919b787c3cac6cf287f5ed329/Server/Client/controllers/filtering_controller.js).

Covers:
- `intent~workflow-parity~1`
- `intent~human-workspace~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest


### Render the linked spider chart for selected variants
`req~spider-chart~1`

Optimize Spider compares all currently selected retained variants from the shared selection across every captured objective in native order, with no three-variant cap. Filtered-out and working-removed selected variants remain plotted and explicitly labelled in the legend and variant picker, matching Compare membership. With no selected variants, show an explicit empty-selection prompt (`Select variants for comparison`) without inventing data; with no captured objectives, show an explicit no-objectives state without fabricating axes.

Use a single common raw scale across all objective axes: lower bound `0` and upper bound `max(10, observedMax)` computed with exact arithmetic across every numeric objective value of the selected variants. Four concentric grid levels carry exact raw interpolated labels (`1/4` through `4/4` of the common maximum) with full values in their titles. Negative objective values clamp to `0` for plotted radial position without reversing minimized objectives, while preserving exact original negative values and an explicit clamped-negative indication in tooltips, status and exact inspection.

Compute exact relative radial positions before screen approximation, with the same relative decimal expansion limit as Bubble and Parallel. Missing, unsupported or unrenderable objective values never plot as `0`: omit their vertices, avoid drawing filled areas or edges across missing axes, report incomplete series explicitly and keep every exact value and diagnostic inspectable. Support one, two, three and more objectives cleanly without degenerate geometry.

Hovering or focusing a variant's polygon, vertex, legend entry or picker shares linked highlighting with Matrix, Compare, Bubble and Parallel, emphasizing the active series and dimming other polygons while keeping controls clickable. Provide a bounded scrollable legend and keyboard controls for selecting matching variants, navigating selected variants, inspecting exact values/provenance and unselecting or clearing selection without resizing Compact Dock. Unchanged updates preserve focused DOM; Source and Output remain visible and stationary.

Sources: [legacy spider chart module](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/modules/md_spider_chart.js), [legacy radar visualizer](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/visualizers/spiderchart_visualizer.js).

Covers:
- `intent~workflow-parity~1`
- `intent~human-workspace~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest


### Complete saved-result round trips and explicit export membership
`req~saved-results~1`

Expose explicit export membership choices across all retained records (`all`), non-removed working records (`working`), currently matching working records across every page (`matching`), and in Optimize all selected retained records across every page including filtered-out and working-removed choices (`selected`). Display each set's exact definition and record count before export, and preserve original lossless native JSON record text, concrete identities and original retained order without rounding or renumbering.

Extend saved-data import to accept native lossless JSON `.data` records (v1 and `formatVersion: 2`), single-state trace JSON (`{"states":[{...}],"loop":0}`, unwrapped losslessly without rounding while rejecting multi-state or non-zero-loop traces), legacy text `.data` files (`=== Instance N Begin === ... --- Instance N End ---`, supporting pre-0.6 Choco `c0_... : ... = ...`, 0.6.x Choco/Z3 `--moo` `... -> <type> = ...` with schema type verification, and 0.6.2 `SolutionView` `... -> ...` encodings), mixed JSON/text files and line-leading REPL prompts (`Choco> `, `Alloy> `, `Z3> `, `ClaferChocoIG> `, `claferIG> `, `ClaferZ3IG> `) between records, all bound strictly to the captured declaration schema. Preserve integers beyond JavaScript's safe integer range, exact rationals, decimals, doubles (including nonfinite values), strings (with quotes, escapes, semicolons and Unicode), bitvectors, concrete references and repeated multiplicity. Atomically reject truncated blocks, mismatched instance markers, malformed indentation, unknown or ambiguous declarations, mismatched declared value types, duplicate concrete IDs, invalid typed values, unresolved or incompatible references and trailing data while leaving existing analysis intact.

Native SolutionView and Choco/Z3 `--moo` text do not escape string line breaks; a continuation can be indistinguishable from another declaration or instance marker. Reject string values using `->` or `-> <type> =` syntax (including apparently quoted payloads) and unquoted legacy `=` strings. Accept JSON-quoted legacy `=` strings with escaped newlines/CR. Explain that native JSON `.data` and paired saved runs preserve strings losslessly. This explicit rejection replaces unsafe reconstruction, while numeric/reference-only native text remains supported.

Before converting a legacy decimal/scientific real to a rational, bound its nonzero decimal exponent to −10,000 through 10,000 and cumulative expansion across the import to 64 MiB. Zero coefficients normalize directly to exact zero regardless of exponent. Reject excess expansion before exponentiation with a useful diagnostic and no partial append. Native JSON tokens remain lossless and retain their compact exponent representation where supported; this conversion limit does not round or truncate values.

Support exporting and reopening self-contained paired saved-run bundles (`.clafer-run.json`) that pair the editable source bundle, captured import closure, declaration metadata, backend/bounds/outcome/membership provenance and exact lossless original records (instances or traces). Reopening a paired saved-run bundle validates structure, schema and every record atomically before prompting to replace the chosen Draft or Reference slot, preserves unsaved drafts when loading into Reference, restores the analysis without invoking a solver, and labels its provenance explicitly. Appending a paired saved-run bundle to an existing analysis compares the complete captured declaration schema (UIDs, paths, abstractness, containment, inheritance, cardinalities and reference shapes, including declarations absent from records) independently of JSON property/declaration/target-set ordering, and rejects incompatible schemas atomically before adding static records with unknown solver-verification provenance.

Sources: [native SolutionView text rendering](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/frontend/src/main/java/org/clafer/ig/SolutionView.java), [legacy MOO data loader](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/utils/utils.js), [legacy instance text converter](https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/model/instance_converter.js), [legacy matrix/comparer exports](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/modules/md_variant_comparer.js).

Covers:
- `intent~workflow-parity~1`
- `intent~human-workspace~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest


### Preserve tool catalogues, example links, legacy routes and Wiki handoffs
`req~catalogues-routes~1`

Provide complete tool-specific example catalogues migrated from the pinned legacy web tools: eleven models in IDE, six models in Configure, and ten models plus four saved PT1 datasets (`pt2000.data`–`pt10000.data`) in Optimize, keeping identically named files with different per-tool contents (`Bike.cfr`, `BikeReal.cfr`) distinct by tool. Selecting an example exposes explicit Load, Copy URL and Copy import actions. Loading a `.cfr` example respects the active Draft/Reference destination without silently overwriting unsaved edits; loading a saved Optimize dataset opens its paired `pt.cfr` model with native model-only declaration capture and appends the dataset atomically with unknown solver-verification provenance without starting a solver.

Copy URL produces a deployment-prefix-aware URL identifying the selected tool example; Copy import produces the legacy `//# OPTIONS --import=Examples/<file>` directive. Local native compilation and solving stage the bundled `Examples/` catalogue inside the run workspace without overwriting user-supplied files so copied directives resolve and compile directly for the active tool.

Preserve legacy entry-point routes (`/ClaferIDE`, `/ClaferConfigurator`, `/ClaferMooVisualizer`, `/ide`, `/config`, `/moo`, with or without trailing slashes and under an optional deployment base path) and `?claferFileURL=<url>` handoffs (including ClaferWiki links) so incoming links select the intended tool and fetch the referenced model into the workspace without discarding an edited draft. Reject non-public external URLs through the existing URL loader while serving bundled same-origin `/Examples/...` paths directly. Keep ClaferWiki prose/fragment editing, VS Code language services and CLI/agent workflows complementary and documented in the suite boundary.

Sources: [legacy input example URL/import controls](https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/modules/md_input.js), [ClaferIDE examples](https://github.com/gsdlab/ClaferIDE/blob/e7f838556e64e3668876e8bb46e1cca77cb58a74/Server/Examples/examples.json), [ClaferConfigurator examples](https://github.com/gsdlab/ClaferConfigurator/blob/d69c3b03994aa61583a0093e8cd17c6ea0f46072/Server/Examples/examples.json), [ClaferMooVisualizer examples](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Examples/examples.json), [ClaferWiki tool links](https://github.com/gsdlab/claferwiki/blob/master/src/Network/Gitit/Plugin/ClaferWiki.hs).

Covers:
- `intent~workflow-parity~1`
- `intent~human-workspace~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest


### Validate scale, layout stability, accessibility and failure recovery
`req~scale-accessibility~1`

Keep large, deeply inherited and high-cardinality workflows responsive without silent result, selection or rendering caps. Models with hundreds of declarations, twelve or more levels of inheritance and nesting, repeated leaf names and long references must remain navigable across editor indentation folding, searchable paginated Scopes overlays with wrapped paths, and row-paged Matrix views with bounded indentation, full projected paths and exact reference inspection, without horizontal page overflow or geometry shift.

The bundled 10,000-record PT1 optimization dataset (`pt.cfr` with `pt10000.data`) must retain, filter, sort, page (beyond the first 100 variants through page 100), plot across Objectives, Bubble and Parallel coordinates, select four or more variants across pages for Compare and Spider, and export named memberships without silent caps or quadratic hover lag.

All core analysis workflows (`open → run → filter → select → compare → export`) must be operable by keyboard alone without requiring pointer drag or hover on charts. Modal workspace overlays expose dialog ARIA semantics (`role="dialog"`, `aria-modal="true"`, `aria-labelledby`), trap `Tab`/`Shift+Tab` focus while open, guard `Escape` when a confirmation dialog is stacked above them, and restore keyboard focus to their trigger on dismissal. Desktop viewports down to 1024×720 keep Source, controls, Analysis and Output visible and stationary; narrow viewports stack usable panes and charts without horizontal overflow. Reading or selecting Output suspends auto-scroll through live streaming chunks; compilation errors, transport disconnections and expired sessions retain Source, Output and prior results with explicit recovery actions.

Refines `req~layout~1`, `req~data~1` and `req~review~1`.

Covers:
- `intent~human-workspace~1`
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`

Needs: dsn, impl, utest


### Package, configure and roll out the shared workbench safely
`req~deployment-rollout~1`

Provide reproducible packaging (`Dockerfile` and `.dockerignore` pinned to the verified 0.6.2 toolchain) and strictly validated environment configuration (`WORKBENCH_HOST`, `WORKBENCH_PORT`, `WORKBENCH_BASE_PATH`, `WORKBENCH_ALLOWED_ORIGINS`, `WORKBENCH_ALLOWED_MODEL_URLS`, concurrency and persistent session bounds) with safe loopback defaults that fail fast on malformed settings.

Expose `GET`/`HEAD` health (`${basePath}/api/health`) and version (`${basePath}/api/version`) endpoints reporting live service epoch, session/job capacity, workbench version, active base path, pinned toolchain revision and verified compiler/solver `--version` output without relaxing origin checks for unconfigured external hosts.

Support reverse-proxy deployments with explicit allowed origins and optional prefix-checked `WORKBENCH_ALLOWED_MODEL_URLS` (validating every redirect hop against the configured prefixes across initial URL loading and captured remote/relative imports during Compile, Run and model-only loading while keeping public-only fetching by default when unset) so legacy entry routes (`/ClaferIDE`, `/ClaferConfigurator`, `/ClaferMooVisualizer`, `/ide`, `/config`, `/moo`), bundled `/Examples/...` paths and ClaferWiki `?claferFileURL=` handoffs remain compatible under `/` or a sub-path, alongside documented rollout validation, security isolation boundaries, an explicit rollback procedure, closed parity-ledger evidence and published implementation and contributor maps.

Refines `req~compatibility~1` and `req~traceability~1`.

Covers:
- `intent~workflow-parity~1`
- `intent~trusted-analysis~1`
- `intent~traceable-delivery~1`

Needs: dsn, impl, utest
