# Workflow parity and acceptance

This is the closed feature and workflow parity ledger for the Clafer IDE, Configurator and multi-objective visualizer (Optimize) targeting Clafer **0.6.2**. It records existing behavior, acceptance checks, validated implementation evidence, deliberate accepted differences, explicit out-of-baseline boundaries (`N07`–`N09`, `W01`–`W02`, `W04`–`W05`) and semantic source citations. The [GitHub Project](https://github.com/users/kbak/projects/6) tracks delivery tickets; [issue #1](https://github.com/kbak/clafer-workbench/issues/1) records the accepted parity decisions.

All baseline web-tool parity items across the shared workspace (`S01`–`S24`), IDE (`I01`–`I19`), shared matrix (`M01`–`M14`), Configurator (`C01`–`C07`), Optimization (`O01`–`O22`), adjacent Wiki handoff (`W03`), 0.6.2 core integration (`N01`–`N06`, `N10`) and scale/usability (`L01`–`L05`) are implemented and verified against the pinned 0.6.2 toolchain and Chromium. The earlier design mock is not part of this repository. Deployment packaging, configuration, `/api/health`, `/api/version`, reverse-proxy compatibility routing and rollback guidance are documented in `docs/deployment.md`, and the implementation and contributor maps are published in `README.md` and `CONTRIBUTING.md`.

The accepted deliberate workflow differences are Compact Dock's resizable panes with expand/restore instead of freely floating windows (`D03`/`S21`), separate visible Quit and Kill lifecycle controls (`S17`), explicit matrix column/row pagination beyond the legacy first-100 display limit (`M10`), and explicit Draft/Reference targeting (`D04`). Source and raw output remain visible and stationary. Temporal optimization (`N07`), unbounded-time k-induction (`N08`), semantic definition navigation (`N09`) and new semantic diagram projections (`D10`) remain explicitly outside the web-tool parity baseline; ClaferWiki prose/fragment editing (`W01`–`W02`), VS Code (`W04`) and CLI/agent workflows (`W05`) remain complementary (`docs/suite-boundary.md`).

## Implementation evidence

- **Paired append review (#61):** Paired saved-run imports compare the entire captured declaration schema before accepting records, including optional declarations absent from all records. Metadata property/declaration/target-set order is immaterial; mismatches preserve existing analysis atomically.

- **Saved-data review (#58, #59):** Legacy real conversion bounds nonzero exponents and cumulative expansion before allocation. Native `->` string text and unquoted legacy `=` strings are rejected because multiline payloads can fabricate nodes; JSON-quoted legacy strings and lossless JSON/paired runs retain full string contents. Numeric/reference-only native text stays supported. Native and browser regressions verify rejection without changing retained analysis or dock geometry.
- **Objective arithmetic review (#57):** Native Z3 helper comparisons exposed lost real promotion for empty collections/aggregates, conditionals and mixed numeric sets. The evaluator now retains captured static numeric types through those operations; regressions include both operand orders, empty product, nested conditions and integer-only intermediate division. Fixed-point decimal multiplication/division/product remain explicitly unavailable.

- **Toolchain, compilation & imports (#3, #6):** `src/toolchain` and `server/` invoke the verified pinned 0.6.2 compiler and Choco/Alloy/Z3 directly with immutable source/run identities, companion folders, public-URL imports, one-click complete representation compilation (JSON IR, Rich/Core Explicit Clafer, Alloy, HTML, Graphviz model/CVL graphs), independent optional-export failure handling, diagnostic HTML and line-linked Problems navigation.
- **Workspace, shell & persistent sessions (#4, #5, #7):** `src/workspace`, `src/client`, `src/shell` and `server/sessions.ts` isolate tabs, tools and Draft/Reference documents; retain native REPL processes across enumeration, default/named scope Set/Inc, integer bounds, Stop/Quit/Kill, HTTP reconnection and automatic Compile reload with path-based scope transfer; and anchor Source and Output at desktop widths down to 1024×720 with stacked narrow viewports.
- **Shared matrix, IDE, Configurator & Optimization (#8, #9, #10, #11, #12):** Native declaration projections drive the shared matrix (exact arithmetic, regex/range filters, sorting, Distinct, working removals/Undo), IDE Diff Text/Graph views, temporal trace controls (`Fork`, `Next configuration`, `Set length`), bounded assertion checks with witnesses, Alloy `Clafer Model` reports, Configurator batches/root-qualified feature constraints/reload reset, and full-front static Optimization with opt-in provenance cache, exact objective expressions and linked Objectives, Bubble (4D + zoom/pan), Parallel (brushing + reorder + Min–Max/0–Max), Spider (common raw scale + negative clamping + unlimited legend) and Compare views.
- **Saved results, catalogues, scale & rollout (#13, #14, #15, #16):** Lossless native JSON `.data`, schema-bound legacy text `.data`, self-contained `.clafer-run.json` saved runs and four-way export memberships (`all`/`working`/`matching`/`selected`) round-trip cleanly; complete migrated per-tool catalogues (including `Examples/` staging and `pt2000.data`–`pt10000.data`), legacy entry routes and ClaferWiki `?claferFileURL=` handoffs stay intact; live 0.6.2 Chromium suites validate 500+ declaration / 12-level models, all 10,000 PT1 variants without silent caps, keyboard-only workflows, ARIA dialog focus trapping, Output selection and disconnect/expiry recovery; and `Dockerfile`, `server/config.ts`, `/api/health`, `/api/version` and `docs/deployment.md` package rollout and rollback.

## Features

### Shared workspace

| Feature | Existing behavior and acceptance check | Migration notes from the design review | Ticket |
|---|---|---|---|
| S01 · [Open a local model][input] | Choose a .cfr file and explicitly compile or optimize it.<br>**Check:** Open a Unicode model, edit, and submit that exact revision. | **Implemented:** Local `.cfr` files, folders, public URLs and paired `.clafer-run.json` saved runs open into an explicit Draft/Reference destination and compile or solve through the native 0.6.2 adapter. Late reads reject changed destinations; catalogues and legacy routes integrate seamlessly (S02, S07). | [#4](https://github.com/kbak/clafer-workbench/issues/4) |
| S02 · [Choose an example][input] | Each tool has its own example catalogue and submit action.<br>**Check:** Select representative IDE, Configurator and 1–5-objective examples. | **Implemented:** Complete tool-specific catalogues migrated from pinned upstream IDE (11), Configure (6) and Optimize (10 models plus 4 saved PT1 datasets `pt2000.data`–`pt10000.data`). Per-tool variants with shared filenames (`Bike.cfr`, `BikeReal.cfr`) stay distinct by tool; loading a PT dataset captures `pt.cfr` declarations via native model-only load and appends instances atomically with unknown provenance without starting a solver. | [#14](https://github.com/kbak/clafer-workbench/issues/14) |
| S03 · [Run a reference example without replacing the editor][input] | Load into editor can be unchecked for file/example submissions.<br>**Check:** Run an example while retaining an edited draft; return to the draft unchanged. | **Implemented:** Compile, solve, assertion checks, model-only load and save capture the active Draft or Reference slot; independent source histories, settings, output and runs survive tool and slot switches without overwriting an edited Draft. | [#4](https://github.com/kbak/clafer-workbench/issues/4) |
| S04 · [Enter and edit source][editor] | Ace provides a real editor with Clafer syntax and indentation folding.<br>**Check:** Edit and fold a deep model; search and undo without losing the run. | **Implemented:** Independent edit/undo/redo histories and view positions survive tool/source switching. The browser uses independent Ace sessions and the existing Clafer syntax/folding mode; deep nesting and 500+ declaration models are verified. | [#4](https://github.com/kbak/clafer-workbench/issues/4) |
| S05 · [Copy example URL][input] | A URL button copies the selected example URL for reuse elsewhere.<br>**Check:** Copied URL identifies the selected example, including deployment prefix. | **Implemented:** URL copies the deployment-prefix-aware tool example URL (`<origin><basePath>/<tool>/Examples/<file>`) and resolves directly through both HTTP GET and `Open URL` / `claferFileURL`. | [#14](https://github.com/kbak/clafer-workbench/issues/14) |
| S06 · [Copy example import directive][input] | An import button copies //# OPTIONS --import=Examples/… .<br>**Check:** Use the copied directive in a model and compile its imports. | **Implemented:** Import copies `//# OPTIONS --import=Examples/<file>` for model examples (disabled for `.data` datasets). Native compile and solve workspaces stage the bundled `Examples/` catalogue prioritizing the active tool without overwriting user-supplied files, so copied directives compile and solve natively. | [#14](https://github.com/kbak/clafer-workbench/issues/14) |
| S07 · [Open a model from a link][host] | claferFileURL initializes the tool with an externally supplied model URL, including Wiki handoffs.<br>**Check:** Existing Wiki and bookmarked links open the intended model and tool. | **Implemented:** Legacy entry routes (`/ide`, `/ClaferIDE`, `/config`, `/ClaferConfigurator`, `/moo`, `/ClaferMooVisualizer`, with/without trailing slash and under an optional deployment base path) and `?claferFileURL=<url>` open the intended tool and fetch bundled same-origin `/Examples/...` or external public URLs into the workspace without overwriting edited drafts. | [#14](https://github.com/kbak/clafer-workbench/issues/14) |
| S08 · [Compile separately from solving][ide] | IDE/Configurator compile source before starting a solution-generator session.<br>**Check:** A compile-only operation creates artifacts without silently starting a solver. | **Compiler implementation:** Compile without a live session remains compile-only; a live captured session follows S15 reload. Formats retain their own last successful artifacts through failure. Representation options and downloads are checked against the native compiler. One Compile prepares all views over captured imports; folder authoring and URL loading are connected. | [#6](https://github.com/kbak/clafer-workbench/issues/6) |
| S09 · [Scope inference strategy][input] | Current input exposes Disable and Fast. Help still mentions Full.<br>**Check:** Disable and Fast reach the compiler; effective scopes are inspectable. | **Implemented:** Disable/Fast reaches native compilation and solver startup. Runtime scopes are read back from the selected backend. Reload uses the completed compilation’s captured inference strategy and retains the loaded backend’s acknowledged scopes/integer settings. | [#7](https://github.com/kbak/clafer-workbench/issues/7) |
| S10 · [Select solver backend][ideback] | IDE/Configurator expose Auto, Choco, Alloy and Z3; Optimization exposes Auto, Choco and Z3.<br>**Check:** Change modes/backends and see only valid controls, with explicit unsupported-model feedback. | **Implemented:** Backend selection delegates to native 0.6.2, and the session reports its actual backend. The selector is locked while that session lives; Auto integer controls follow the resolved backend. Optimization remains separate. | [#3](https://github.com/kbak/clafer-workbench/issues/3) |
| S11 · [Default scope: set][control] | Runtime Set updates the default scope; backend defaults differ.<br>**Check:** Set a scope, generate again, and verify the effective scope in output. | **Implemented:** Default Set validates backend-specific ranges, reads effective values and keeps requested values distinct. Z3 zero and Alloy clamping are tested against the native backend. | [#7](https://github.com/kbak/clafer-workbench/issues/7) |
| S12 · [Increase all scopes][control] | An increment and Inc action adjust all scopes together.<br>**Check:** An exhausted search can resume after increasing all scopes. | **Implemented:** Step/Inc sends the native increment, checks integer overflow and reads affected bounds. Choco changes the default; Alloy also changes named scopes. Earlier results retain their previous bounds. | [#7](https://github.com/kbak/clafer-workbench/issues/7) |
| S13 · [Set / increase named clafer scopes][control] | Name/path suggestions plus Set and Inc target individual clafers.<br>**Check:** Disambiguate repeated names in deep nesting and change only the intended scopes. | **Implemented:** The Scopes overlay offers a flat searchable, paginated list of native declaration paths and exact UIDs with Set/Inc and effective values. It avoids indentation growth, wraps deep paths and labels entries without declaration metadata. Browser checks cover searching and changing a deeply nested scope among hundreds of declarations. | [#7](https://github.com/kbak/clafer-workbench/issues/7) |
| S14 · [Integer bounds per backend][ideback] | Choco and Alloy expose maximum integer settings; Z3 has no equivalent Max int control in these web configurations.<br>**Check:** Switch between backends; unsupported controls disappear without silently changing semantics. | **Implemented:** Choco/Alloy runtime maximum integer changes read back native values; Alloy rounding is explicit. Z3 has no integer control. Choco’s unreported lower endpoint stays unknown. | [#7](https://github.com/kbak/clafer-workbench/issues/7) |
| S15 · [Reload after successful edits][ide] | Compiling during an active IDE/Configurator session reloads the new model while preserving scopes/settings.<br>**Check:** Edit → compile → reload retains settings and displays results for the new revision. | **Implemented:** A successful primary Compile automatically reloads the exact session captured at Compile start. Optional export failure does not prevent reload. Structured declaration paths match scopes across UID changes, with native Alloy merging and retained integer/backend semantics. Old results stay visible until atomic promotion; preparation failure/cancellation preserves the old solver. Run details reports transfers; raw output labels provisional startup results. Native/service/browser checks cover cancellation, lifecycle commands, retries and background Reference/tool targeting. | [#7](https://github.com/kbak/clafer-workbench/issues/7) |
| S16 · [Compile failure during an active session][ide] | The old solver remains on the last compiled model; polling resumes and output explains this.<br>**Check:** Introduce a syntax error mid-session, inspect old results, fix it, and reload. | **Implemented:** Failed Compile preserves the live solver, prior artifacts and source-bound results. Native browser checks cover companion-source errors while the old session remains identifiable; successful reload and failed preparation are covered by S15. | [#6](https://github.com/kbak/clafer-workbench/issues/6) |
| S17 · [Graceful Quit versus forced Kill][control] | Quit exits the REPL safely; the Run button becomes Kill while a session is active.<br>**Check:** Exit normally and force-stop a running job without erasing source or completed output. | **Implemented, accepted presentation difference:** Separate visible Quit and Kill buttons retain distinct behavior. Quit waits for the current native search; Kill interrupts it. Both retain completed output/results. The Run button remains visible and disabled until closure. | [#7](https://github.com/kbak/clafer-workbench/issues/7) |
| S18 · [Cancel compilation / optimization][input] | The input module shows loading progress and a Cancel action while polling.<br>**Check:** Cancel during work, retain source and identify which results remain usable. | **Implemented:** Cancel stops compilation. Stop retains the live solver after the current search, including full-front optimization; Quit/Kill remain separate. Interrupted results retain their bounds and source identity. | [#7](https://github.com/kbak/clafer-workbench/issues/7) |
| S19 · [Raw compiler and solver output][output] | The read-only console displays versions, commands, messages, solutions and available unsat-core text.<br>**Check:** Inspect a real failure, solver message and counterexample without opening a hidden log screen. | **Implemented:** Native stdout/stderr remain visible alongside structured Problems overlays during errors, settings and run details. Compiler failure preserves previous results and exposes read-only captured-source diagnostics. | [#6](https://github.com/kbak/clafer-workbench/issues/6) |
| S20 · [Clear / select / copy console text][output] | Current console supports text selection and Clear with confirmation.<br>**Check:** New output does not pull the reader away from older selected text. | **Implemented:** Native output appends without replacing existing text nodes. Selection and reading suspend Follow; explicit Follow re-enabling clears stale log selection and resumes tailing; copy/download and confirmed clear retain Run details evidence. | [#15](https://github.com/kbak/clafer-workbench/issues/15) |
| S21 · [Move, resize, minimize and maximize views][host] | Current modules are draggable/resizable windows with minimize/maximize.<br>**Check:** Enlarge a matrix or console, then restore the working layout with state intact. | **Accepted deliberate difference (D03):** Docked pointer/keyboard resizers (`#source-resizer`, `#output-resizer`), pane Widen/Expand/Restore controls and anchored Source/Output replace arbitrary floating-window placement. Desktop anchors remain visible down to 1024×720; narrow viewports stack cleanly with zero horizontal overflow. | [#15](https://github.com/kbak/clafer-workbench/issues/15) |
| S22 · [Contextual help and welcome preference][help] | Each module has help; users can suppress the startup welcome dialog.<br>**Check:** Find Fork, scope and filtering explanations without leaving the workspace. | **Implemented:** Workspace help covers authoring, Draft/Reference, reload, IDE/temporal/assertion views, Configure batches/constraints, Matrix filtering/Distinct/four-way export, saved runs, catalogues, Optimization and layout, alongside dedicated Objective range, Bubble, Parallel and Spider help overlays and a local startup welcome preference. | [#15](https://github.com/kbak/clafer-workbench/issues/15) |
| S23 · [Session isolation and leaving during work][host] | Each browser tab has its own session; refreshing starts a new one; active work registers a leave warning.<br>**Check:** Two browser tabs run different models without sharing data or terminating each other. | **Implemented:** Owned service sessions isolate tabs/tools/Draft/Reference. HTTP loss preserves the session, and reconnect cannot repeat accepted work. Source replacement relinquishes its captured process; browser refresh begins a new workspace. Disconnected leases bound abandoned native processes. | [#4](https://github.com/kbak/clafer-workbench/issues/4) |
| S24 · [Connection / startup / input errors][input] | The tools report upload, polling, compiler, backend and initialization failures.<br>**Check:** Failed upload, unavailable backend and interrupted polling each offer an appropriate recovery action. | **Implemented:** HTTP/startup failures retain source/output. Reconnect resumes ordered events and retries uncertain requests with the same identities. Restarted/expired sessions require an explicit new Run; they do not silently re-execute work. | [#7](https://github.com/kbak/clafer-workbench/issues/7) |

### IDE

| Feature | Existing behavior and acceptance check | Migration notes from the design review | Ticket |
|---|---|---|---|
| I01 · [Start and enumerate solutions][ideback] | Run starts a solver session; Next produces a static instance or temporal trace.<br>**Check:** Enumerate a finite model to exhaustion and continue after a scope change. | **Enumeration implemented:** Run retains the native session; Next appends results, reports exhaustion only from native completion, and resumes after scope changes. Static/trace raw records and native full/Diff views are retained. Temporal Fork, configuration, trace-length and assertion commands now use the captured native session. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| I02 · [Diff solutions and states][ideback] | Diff defaults on, may be set before Run, and affects text and solution graphs.<br>**Check:** Toggle before Run and during a session; text and graph agree. | **Implemented:** Diff defaults on before Run and switches the same retained instance/trace in Text and Graph without solver commands. Both settings use the pinned native SolutionView library with the captured predecessor: static comparison by structure, temporal comparison by identity. Live native DOT and text-label checks cover Choco, Alloy and Z3. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| I03 · [Inspect static solution text][ide] | Solver output contains complete instances, references and values.<br>**Check:** Inspect repeated, inherited and deeply nested clafers with distinguishable identities. | **Implemented:** The default IDE Text view renders canonical native UID-named clafers, references and exact values. Retained navigation and Follow latest preserve deliberate inspection; raw output remains separately visible. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| I04 · [Solution graph][ide] | Graph of the latest instance, or all states/transitions of the latest trace; refreshes after generation/checking.<br>**Check:** Next and a failed assertion update the graph to the matching solution. | **Implemented:** Graph renders the selected retained solution with native instance/state boxes and transitions. Cancellation, identity mismatches and preview errors keep raw records available; text/DOT remain downloadable if Graphviz fails. The Assertions view selects the exact retained witness in native Text/Graph without another solver command. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| I05 · [Read temporal traces][ideback] | The current text and solution graph expose states, transitions and loop structure.<br>**Check:** A looping trace remains interpretable in text and graph; static models show no state controls. | **Implemented reading:** Text and Graph retain every ordered state and the native loop target, including Diff between states. Matrix state selection remains conditional on temporal results. Temporal controls now target the active trace and preserve historical bounds; final-only Alloy results remain instances when the native backend emits them. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| I06 · [Fork from a state][ideback] | Keep the states before a specified state and obtain another trace.<br>**Check:** Fork a trace at state k and verify the displayed prefix is unchanged. | **Implemented:** Typed zero-based Fork preserves the native prefix and uniqueness semantics. Older/stale ordinals and bounds are rejected before execution; Return to active trace makes the target explicit. No alternative for this fork is separate from ordinary exhaustion. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| I07 · [Next configuration of a temporal model][ideback] | Obtain a trace with different time-invariant clafers from previous configurations.<br>**Check:** Next configuration changes the relevant final clafers, not just later states. | **Implemented:** Native configuration enumeration changes time-invariant choices and reports when no other configuration remains. It requires the selected active trace; saved views cannot redirect the command. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| I08 · [Maximum trace length][ideback] | TL sets a bound of at least one state; assertion checks use it too.<br>**Check:** Change the bound and see it attached to the next trace/check result. | **Implemented:** Startup and acknowledged runtime lengths are attached to retained traces and assertion checks. Bounds changes invalidate the active trace, preserve historical checks and reset feasibility evidence. Compile reload restores length; failed acknowledgement remains unknown. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| I09 · [Check all assertions][ideback] | Check with an empty or non-positive line argument checks all model assertions within bounds.<br>**Check:** A model with passing and failing assertions yields separate results. | **Implemented:** Check all records one native outcome per captured assertion, with exact bounds and witnesses. Native and browser checks cover passing/failing, undefined, empty and infeasible models; partial/inconclusive output remains explicit. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| I10 · [Check assertions at a source line][ideback] | Check accepts the source line whose assertions should be checked.<br>**Check:** Check only the assertion at the requested line, including imported-source handling where supported. | **Implemented with native distinctions:** Choco/Alloy match local spans across files; Z3 matches combined-model starting lines. The dock explains selection and displays captured file locations. Imported and multiline cases preserve those differences. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| I11 · [Inspect assertion counterexamples][ideback] | A failed assertion emits a counterexample; the solution graph displays it.<br>**Check:** Selecting a failed assertion shows its matching counterexample without losing other results. | **Implemented:** Each failed/undefined assertion selects its matching retained instance or complete trace in Text/Graph. Witnesses preserve original bounds and never replace the active enumeration/Fork target. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| I12 · [Clafer Model with scopes and mappings][ideback] | Available for Alloy, and temporal Auto; prints the model and mappings.<br>**Check:** The action shows actual model/scopes/mappings for a supported backend. | **Implemented:** Clafer Model calls the loaded Alloy session and retains exact native source/file lines, current scope annotations, integer range and unsat markings in Output and Loaded model. Reports keep their bounds and downloads after edits/closure; inspection does not advance enumeration or retarget Fork. Unsupported resolved backends are disabled. Compiler exports remain separate. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| I13 · [HTML rendering][formats] | Self-contained compiler HTML with comments.<br>**Check:** View and download the same compiled model revision. | **Compiler implementation:** Native self-contained HTML with comments renders in an isolated preview; the same exact artifact downloads. Source and output stay visible. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| I14 · [Rich Explicit Clafer][formats] | Explicit UIDs, multiplicities and group cardinalities.<br>**Check:** Inspect desugaring without overwriting the authored source. | **Compiler implementation:** Rich Explicit Clafer is separate from Core and retains native UIDs/cardinalities. Source OPTIONS that request core lowering are identified as Core output. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| I15 · [Core Explicit Clafer with provenance][formats] | Lowered core constructs include their origins.<br>**Check:** Trace a core construct to its recorded origin. | **Compiler implementation:** Core Explicit Clafer uses native lowering with recorded provenance; original source stays unchanged. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| I16 · [Alloy model export][formats] | Compiler-generated .als representation where supported.<br>**Check:** A decimal model can solve even if Alloy export is unavailable. | **Compiler implementation:** Native Alloy export preserves unused abstracts and includes its available scope/source mappings. Unsupported export fails independently from solver results. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| I17 · [JSON IR][formats] | Compiler intermediate representation for inspection/download.<br>**Check:** Download the model IR without labeling it as a solution. | **Compiler implementation:** Exact native JSON IR can be inspected/downloaded separately from solutions and other formats. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| I18 · [Model graph][formats] | Graphviz rendering of compiler-generated model structure; downloadable .dot.<br>**Check:** Model graph remains available independently of whether solutions exist. | **Compiler implementation:** Native DOT is rendered by Graphviz; DOT remains downloadable when preview fails. This is the existing compiler model graph, not a new semantic projection. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| I19 · [Download generated representations][formatview] | The selected compiler format has a Download link. Solution Graph is an extra view without that download link.<br>**Check:** Each supported compiler format downloads with the correct type and revision. | **Compiler implementation:** Selected primary representations and metadata download with native filenames and contents. Last successful formats retain their own source revisions; selected solution full/Diff text, DOT and SVG now download with matching ordinal and content. The native canonical text is separate from raw JSON and legacy saved-data workflows. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |

### Shared matrix

| Feature | Existing behavior and acceptance check | Migration notes from the design review | Ticket |
|---|---|---|---|
| M01 · [Hierarchical feature / quality matrix][table] | Rows represent model structure and typed attributes; columns represent variants.<br>**Check:** Render a real nested model with hundreds of declarations and repeated names. | **Implemented & validated:** Native declaration projections render in the shared matrix with own children before inherited children. Structured identities preserve repeated names/instances. Live 0.6.2 browser acceptance validates 500+ declarations, 12 levels of inheritance and nesting, repeated leaf names, long references, bounded indentation and zero overflow at 1024×720. | [#15](https://github.com/kbak/clafer-workbench/issues/15) |
| M02 · [Expand / collapse nested rows][table] | Tree arrows expand and collapse clafer subtrees.<br>**Check:** Expand a deep branch, filter, and retain its expansion and identity. | **Implemented:** Per-run expansion survives filtering and source/tool switches. Recursive schemas stop automatic expansion at repeated declarations, include observed paths and allow another level on demand. Expand opens known rows; it does not expand an infinite schema. | [#8](https://github.com/kbak/clafer-workbench/issues/8) |
| M03 · [Search model rows][matrix] | Search matches clafer names; multiple terms separated by spaces or commas are accepted.<br>**Check:** Search repeated names and locate the intended full path. | **Implemented:** Case-insensitive OR search covers names and full paths. Search displays the full projected path, exposes collapsed descendants and leaves saved expansion unchanged. Row paging reaches every matching declaration. | [#8](https://github.com/kbak/clafer-workbench/issues/8) |
| M04 · [Require / exclude / any feature][table] | Tri-state feature filtering acts on generated variants.<br>**Check:** Filtering changes matching variants without starting a solver or modifying source. | **Implemented:** Direct Any/Require/Exclude controls use actual presence and combine across rows without calling the solver or editing source/bounds. Missing trace states are not interpreted as absent features. | [#8](https://github.com/kbak/clafer-workbench/issues/8) |
| M05 · [Reference-value filtering][filter] | Reference rows expose value filters; the controller supports semicolon-separated alternatives.<br>**Check:** Filter a reference-valued row and clear it without affecting unrelated filters. | **Implemented:** Value overlays apply case-sensitive regex with semicolon OR to complete cell text. Invalid regex/ranges retain the previous filters. Active-filter chips keep hidden-row decisions discoverable. | [#8](https://github.com/kbak/clafer-workbench/issues/8) |
| M06 · [Sort variants by quality][table] | Numeric row sorting cycles ascending, descending and original order; current renderer specifically enables integer rows.<br>**Check:** Sort and restore order while retaining stable variant identities/selections. | **Implemented:** Ascending/descending/original controls compare single numeric cells exactly, including large integers, rational reals and binary64 values. Multi-valued, missing and unordered cells retain original order in the legacy nonnumeric group; no aggregate is invented. | [#8](https://github.com/kbak/clafer-workbench/issues/8) |
| M07 · [Distinct / Normal][matrix] | Distinct fades rows uniform across visible variants; it does not delete duplicate variants.<br>**Check:** Change filters and inspect which rows are uniform in the current view. | **Implemented:** Distinct dims rows uniform across every matching variant, including off-page variants, without deduplication or removal. Normal restores the presentation. | [#8](https://github.com/kbak/clafer-workbench/issues/8) |
| M08 · [Show nested quality attributes][matrix] | Checkbox hides/shows nested attribute rows.<br>**Check:** Toggle nested qualities without losing feature filters or column alignment. | **Implemented:** The toggle uses native compiler objective attribute UIDs, including the legacy `total_` exception. Hidden attributes retain their filters; ordinary numeric fields are not guessed to be optimization qualities. | [#8](https://github.com/kbak/clafer-workbench/issues/8) |
| M09 · [Inspect concrete identities and values][table] | Cell hints expose concrete unique names and values behind compact cells.<br>**Check:** Resolve a reference and inspect an exact long value from a compact cell. | **Implemented:** Stable overlays expose projected/declaration paths, exact values, repeated concrete identities and same-state reference targets. Inspection leaves source and Output geometry unchanged. | [#8](https://github.com/kbak/clafer-workbench/issues/8) |
| M10 · [Matching / total / displayed counts][matrix] | The table distinguishes matching variants from total and shows at most the first 100 matching columns.<br>**Check:** Filter thousands of variants; no visible-page count is mistaken for the total result count. | **Implemented & validated (deliberate enhancement over first-100 cap):** Matching, working, retained and current-page counts are explicit and separate. Pages expose 100 variant columns and 80 rows with full navigation across all 100 pages of the 10,000-record PT1 dataset in live Chromium acceptance. | [#15](https://github.com/kbak/clafer-workbench/issues/15) |
| M11 · [Reset filters][matrix] | A Reset filters button exists, but its shared click body is commented out in the audited source.<br>**Check:** Reset restores matching data and clears generated feature constraints where applicable. | **Implemented (D06):** Matrix Reset filters clears feature choices, value regex/ranges, objective ranges and Variant ID ranges together (synchronizing generated constraints and all Optimize chart views) while preserving search, expansion, sort, trace state, working membership and selection. | [#12](https://github.com/kbak/clafer-workbench/issues/12) |
| M12 · [Remove a variant][matrix] | Configurator exposes removal. Shared matrix currently hardcodes removal buttons even though MOO configuration requests false.<br>**Check:** Remove the intended ID consistently across views, then verify export membership. | **Implemented:** Configure and Optimize expose undoable working removal while keeping original records retained; Optimize keeps comparison selection separate from working removal (O18). | [#8](https://github.com/kbak/clafer-workbench/issues/8) |
| M13 · [Save all variants][matrix] | The matrix exports raw instance records to .data.<br>**Check:** Export after filtering/removing and verify the named set and original instance records. | **Implemented:** Save working exports every working variant directly, while Export… exposes explicit All retained, Working, Matching and (in Optimize) Selected memberships with live counts and exact set definitions. Exports preserve original lossless native JSON records and concrete IDs in retained order, either as newline-separated `.data` or self-contained paired `.clafer-run.json` bundles. | [#13](https://github.com/kbak/clafer-workbench/issues/13) |
| M14 · [Preserve exact numbers and raw records][numeric] | The shared converter retains original instance text and exact numeric tokens.<br>**Check:** Large integers and exact reals survive load, inspection, filtering and export. | **Implemented:** Exact values (integers beyond JS safe range, exact rationals, decimals across Z3 numeric tokens and Choco quoted exact decimals, doubles including nonfinite values, strings, bitvectors, concrete references and repeated multiplicity) survive native generation, unambiguous legacy text `.data` import (quoted legacy strings; native text strings require JSON/paired runs; both Choco `c0_... = ...` and 0.6.2 `SolutionView` `... -> ...`), paired `.clafer-run.json` round trips, inspection, filtering, sorting and export with atomic rejection of truncated or malformed input. | [#13](https://github.com/kbak/clafer-workbench/issues/13) |

### Configurator

| Feature | Existing behavior and acceptance check | Migration notes from the design review | Ticket |
|---|---|---|---|
| C01 · [Generate N instances][worker] | Run starts a batch; Get Instances requests N more. Default batch is 10.<br>**Check:** Generate a batch, request another, and append without replacing previous results. | **Implemented:** Default batch remains 10; Get instances appends on the captured session, preserving feature/value filters, removals and matrix navigation. Request-local completed/requested counts are separate from retained and matching variants. Native capability keeps static models, including Alloy final-only reductions, free of injected trace limits. | [#10](https://github.com/kbak/clafer-workbench/issues/10) |
| C02 · [Partial batch / exhausted search][worker] | Completion reports all requested, some requested, or no additional instances.<br>**Check:** Request more than exist and keep the partial batch available. | **Implemented:** Partial/exhausted and empty additional batches report their actual received count. Empty filters and a filled request do not establish exhaustion. Stop keeps the in-flight result; Quit/Kill retain completed records and their outcome. Request replay does not advance or count twice. | [#10](https://github.com/kbak/clafer-workbench/issues/10) |
| C03 · [Reload and reset generation][config] | Reload keeps solver settings but resets accumulated generation in the Configurator.<br>**Check:** Reload clears the prior batch as advertised and uses retained scopes. | **Implemented:** Reload uses the loaded source/imports; Compile loads edits. Successful Configure replacement resets to an empty generation and waits for Get instances, retaining acknowledged solver settings. Variants, removals/Undo, feature choices and display state reset. Compatible primitive value/range filters remain; ambiguous, changed or object-identity filters have explicit omission details. Failed/cancelled replacement preserves the old matrix and session. | [#10](https://github.com/kbak/clafer-workbench/issues/10) |
| C04 · [Feature choices → reusable constraints][constraints] | Required/excluded feature choices generate Clafer constraints in a separate view.<br>**Check:** Require/exclude a nested feature, copy valid constraints, and regenerate from edited source. | **Implemented for unambiguous containment paths:** Constraints use captured source names and root-qualified projections, with native checks for nested/imported/inherited and repeated-parent cases. Copy/download preserve source and output; users manually paste, Compile and Get instances. Ambiguous or reference-traversing paths block the complete export with an explanation, because native navigation can select a different child. Filtering remains available. | [#10](https://github.com/kbak/clafer-workbench/issues/10) |
| C05 · [Constraints reflect feature decisions only][constraints] | Generated constraints come from feature presence choices, not every text/range/display filter.<br>**Check:** Apply a reference-value filter and verify it is not silently translated into an unrelated constraint. | **Implemented:** Only Require/Exclude decisions enter constraint export, including hidden/off-page choices. Regex/ranges, sorting, Distinct, working removals and empty matches do not become source constraints. Optional valued clafers can still have presence choices. | [#10](https://github.com/kbak/clafer-workbench/issues/10) |
| C06 · [Static configurations of temporal models][configback] | Current web Configurator selects Alloy and uses traces of length 1 as instances.<br>**Check:** Open a temporal model and preserve the length-1 configuration behavior. | **Implemented for native examples:** A length-one Alloy temporal model produces two usable configurations, overriding longer imported trace options. A transition model requiring multiple states is bounded-infeasible at one and feasible at three; its relaxed explanation is not a configuration. CoffeeMachine remains the larger recorded design-review case. | [#10](https://github.com/kbak/clafer-workbench/issues/10) |
| C07 · [Compare selected configurations][config] | Current Configurator disables selection; its help incorrectly suggests column selection.<br>**Check:** If retained, selecting variants does not alter generated constraints or the working set. | **Preserved:** Configurator has no comparison selection, matching the current tool. Header clicks inspect records; comparisons would be a separate enhancement. | [#10](https://github.com/kbak/clafer-workbench/issues/10) |

### Optimization

| Feature | Existing behavior and acceptance check | Migration notes from the design review | Ticket |
|---|---|---|---|
| O01 · [Run multi-objective optimization][mooback] | Compile and optimize a .cfr model; Auto/Choco/Z3 are exposed.<br>**Check:** Run an actual objective model and distinguish solver progress from visualization updates. | **Implemented:** Optimize enumerates a retained static native search to exhaustion or interruption; no finite batch cap applies. Original tied configurations remain distinct. Feasibility and optimization retain independent source/run identities, feeding coordinated Objectives, Matrix, Bubble, Parallel, Spider and Compare views. | [#11](https://github.com/kbak/clafer-workbench/issues/11) |
| O02 · [Override optimizer scope and max integer][mooback] | Checkboxes enable/disable overrides; default scope is 25, max integer 127 for Auto/Choco; Z3 omits max integer.<br>**Check:** Run with inferred and overridden scopes and report the effective values. | **Implemented:** Visible override checkboxes default to scope 25 and integer 127 for Auto/Choco; Z3 omits integer controls. Disabled overrides omit the argument. Requested native/source settings and effective bounds remain separate; bounds are fixed within a front. | [#11](https://github.com/kbak/clafer-workbench/issues/11) |
| O03 · [Use cached results][input] | Input has a Use cached results option.<br>**Check:** Cached and fresh runs are distinguishable; edited/imported source does not masquerade as the cached model. | **Implemented:** Opt-in bounded service cache distinguishes hits, fresh misses and bypass. Keys include complete source/import contents, native metadata, settings and toolchain pins. Hits preserve original provenance and exact native results without a solver; changed remote imports invalidate reuse. Partial/imported data cannot enter the cache. Cache ownership/lifetime are explicit alongside self-contained `.clafer-run.json` saved runs (`O05`). | [#11](https://github.com/kbak/clafer-workbench/issues/11) |
| O04 · [Upload model without optimizing][moo] | Uncheck Run optimization to load the model before adding saved instances.<br>**Check:** Upload a model without starting a solver, then load a .data file. | **Implemented:** Run optimization off changes the primary action to Load model. It captures native static metadata/imports without a solver search and opens an empty matrix. Failure/cancellation retains previous analysis. Source/import captures stay attached to their Draft/Reference target. | [#11](https://github.com/kbak/clafer-workbench/issues/11) |
| O05 · [Load / append .data instances][moodata] | Add Instances appends saved records to an established model/result context.<br>**Check:** Append compatible saved records; an invalid file leaves the previous data usable. | **Implemented:** Add instances atomically validates native JSON `.data`, legacy text `.data` (`=== Instance N Begin === ... --- Instance N End ---`, supporting both legacy Choco `c0_... = ...` and 0.6.2 `SolutionView` `... -> ...` encodings) and compatible paired `.clafer-run.json` bundles against the captured schema before appending, preserving exact records and concrete IDs. Delayed reads retain their captured analysis target; invalid, ambiguous-string or excessive-expansion text and mismatched files reject atomically without loss. Imported/mixed analysis has explicit unknown provenance, and paired saved runs reopen self-contained source, closure, declarations, provenance and records without starting a solver. | [#13](https://github.com/kbak/clafer-workbench/issues/13) |
| O06 · [Objectives and direction][goals] | Objectives view lists each expression and min/max direction.<br>**Check:** Open the 1–5-objective examples and show every objective. | **Implemented:** Objectives uses the native IR order, source expressions, min/max directions and original locations, including imported/nested goals. Native checks cover one through five goals and long/multiline source. Ordinary numeric attributes are not substituted for objective definitions. Exact per-variant values use captured native projections for navigation, cardinality, exact arithmetic (`+`, `-`, unary `-`, exact int/real `*` and `/`, int `%`), explicit sums and int/real products, numeric `min`/`max`, set `++`/`--`/`**` and conditionals, verified against Choco/Z3 compiler-derived helpers; fixed-point decimal mul/div/product, division by zero and unsupported operators stay explicitly unavailable. Paging preserves all retained values and their provenance across Objectives, Bubble, Parallel and Spider. | [#12](https://github.com/kbak/clafer-workbench/issues/12) |
| O07 · [Per-objective minimum / maximum filters][goals] | Both ends of each quality range can be set independently; blank means the observed bound.<br>**Check:** Filter two objectives simultaneously, clear one bound, and keep all views synchronized. | **Implemented:** Independent exact min/max bounds combine with feature/value filters; blank uses observed retained bounds. Invalid numbers or inverted intervals keep the prior range and show an error. Domains extend on compatible append; selection, working removals/Undo and export membership remain independent. Draft/Reference keep their own ranges. Parallel brushes now use these exact shared bounds; retained-ID ranges remain separate. | [#12](https://github.com/kbak/clafer-workbench/issues/12) |
| O08 · [Bubble front graph: up to four dimensions][graph] | X, Y, color and bubble size can each encode a quality dimension; objectives drag onto these slots.<br>**Check:** Map four different objectives and inspect the values/directions for a point. | **Implemented:** Native goal assignments use drag/drop and keyboard selects for X/Y/color/radius. Exact relative coordinates preserve adjacent large integers; raw low-to-high color and linear radius do not reverse minimized objectives. Constant domains use an explicit centered/uniform display instead of legacy extrapolation. Every matching variant is plotted or explicitly identified as unplottable with exact inspection; there is no rendering cap. Zoom/pan is implemented in O22. | [#12](https://github.com/kbak/clafer-workbench/issues/12) |
| O09 · [One-objective graph fallback][graph] | For one objective, the graph uses variant index for the other axis.<br>**Check:** A one-objective example remains legible with no fabricated second objective. | **Implemented:** One objective uses retained variant index for the other axis; moving the objective between X/Y moves the index. Native browser checks cover constant and repeated instances without renumbering or fabricated goals. | [#12](https://github.com/kbak/clafer-workbench/issues/12) |
| O10 · [Hover / select variants across views][selection] | Graph points, matrix columns and parallel lines share selection; hover highlights linked views.<br>**Check:** Select/unselect from each entry point and see the same stable IDs everywhere. | **Implemented:** Bubble, Parallel, Spider, Matrix and Compare share stable retained IDs for pointer/keyboard hover and selection. Overlapping points and polygons remain reachable with keyboard navigation, legend entries and variant pickers; a separate highlight keeps the focused element visible without moving its clickable node. | [#12](https://github.com/kbak/clafer-workbench/issues/12) |
| O11 · [Arbitrary comparison selection size][selection] | The selection controller has no three-variant cap.<br>**Check:** Select four or more variants without silently losing earlier choices. | **Implemented:** Bubble, Parallel, Spider, Matrix selection, comparison and selected export include every selected variant with no cap. Comparison pages all columns and Spider provides an unlimited scrollable legend without shifting dock geometry. | [#12](https://github.com/kbak/clafer-workbench/issues/12) |
| O12 · [Parallel coordinates across all objectives][parallel] | Each variant is a polyline across variant ID and objective axes.<br>**Check:** Inspect a five-objective front and identify a specific variant. | **Implemented:** Native-order variant ID and all objective axes use uncapped working context and matching foreground paths. Unsupported values leave explicit gaps with exact inspection and provenance. Native-browser checks cover five objectives, shared selection and large tied imported data; axes scroll within the pane. | [#12](https://github.com/kbak/clafer-workbench/issues/12) |
| O13 · [Brush ranges on parallel axes][parallelhelp] | Dragging an axis range filters; clicking an axis resets its brush.<br>**Check:** Brush two axes, clear one, then clear all filters. | **Implemented:** Axis drag commits exact inclusive bounds to the shared objective ranges; click clears that axis. Range controls provide keyboard editing and atomic invalid-input behavior. A separate stable-ID interval repairs the legacy ID-axis lookup failure. Reorder/scale changes retain ranges; cancelled, detached or changed-data gestures do not commit. Clear ranges preserves feature/value filters and selection; Matrix Reset clears all kinds. | [#12](https://github.com/kbak/clafer-workbench/issues/12) |
| O14 · [Reorder parallel axes][parallelhelp] | Drag axes to swap their order.<br>**Check:** Reorder without changing filters, selections or objective meaning. | **Implemented:** Direct label drag shows an insertion guide; axis buttons and Alt+Left/Right provide keyboard reorder. Order survives filters, updates and Draft/Reference switches; Reset axes changes only order. | [#12](https://github.com/kbak/clafer-workbench/issues/12) |
| O15 · [Parallel-coordinate scaling][parallel] | Min–Max and 0–Max scales are selectable.<br>**Check:** Switch scale with negative/constant values and preserve exact value inspection. | **Implemented:** Min–Max uses raw working extents; 0–Max sets only objective lower endpoints to zero, preserving reversed negative domains and offscreen extrapolation. ID retains its observed extent. Exact large values, missing values and zero-width domains have explicit checks and inspection. | [#12](https://github.com/kbak/clafer-workbench/issues/12) |
| O16 · [Spider chart for selected variants][spider] | Selected variants appear across objective axes, with a legend and linked hover.<br>**Check:** Compare several variants with three or more objectives and accessible exact values. | **Implemented:** Spider compares all selected retained variants (including labelled filtered-out/removed variants) across every captured objective on a common raw scale from 0 to max(10, observed maximum) with four exact ring labels, negative clamping to 0 without preference reversal, explicit unavailable gaps, a bounded scrollable legend, keyboard navigation/inspection and linked hover across views. | [#12](https://github.com/kbak/clafer-workbench/issues/12) |
| O17 · [Common and different feature comparison][comparer] | Variant Comparer separates common structure from differing structure using full paths.<br>**Check:** Compare variants whose differences are deeply nested, not only numeric objectives. | **Implemented:** Compare uses full projected paths and exact typed value multisets across the entire selection, independent of matrix display controls. Common, different and unresolved values stay distinct; exact cell/concrete-path inspection remains available. | [#12](https://github.com/kbak/clafer-workbench/issues/12) |
| O18 · [Clear / remove comparison selection][comparer] | Users can unselect variants and clear selection; current removal also interacts with the working dataset.<br>**Check:** Clearing selection leaves source, filters and generated records intact. | **Implemented:** Unselect/Clear affect only selection. Working removal is undoable and retains selected records with explicit removed/filtered labels. Source, filters and retained records remain intact. | [#12](https://github.com/kbak/clafer-workbench/issues/12) |
| O19 · [Save selected variants][comparer] | Variant Comparer exports selected original records to .data.<br>**Check:** Export a non-contiguous set of IDs and reload the same records. | **Implemented:** Compare's Save selected and Matrix's Export… both export all selected original native JSON records in retained order, including filtered-out and working-removed choices, as `.data` or self-contained paired `.clafer-run.json` bundles that reload losslessly without starting a solver. | [#13](https://github.com/kbak/clafer-workbench/issues/13) |
| O20 · [Combined filters across charts and matrix][moofilter] | Quality ranges, feature decisions and value filters feed coordinated views.<br>**Check:** A selected but filtered-out variant remains identifiable rather than silently disappearing from comparison. | **Implemented:** Exact objective ranges, matrix feature/value filters, Bubble, Parallel, Spider and Compare share one matching and selection state; selected filtered-out and removed variants remain labelled and plotted in Compare and Spider. Clear objective ranges preserves feature/value filters; Matrix Reset filters clears all kinds. End-to-end coordinated browser acceptance exercises all chart views, working removals/Undo and exports together. | [#12](https://github.com/kbak/clafer-workbench/issues/12) |
| O21 · [Static-model restriction in the current web tool][moo] | Current MOO client explicitly rejects temporal models.<br>**Check:** A temporal model never produces misleading static-only charts. | **Implemented:** Native frontend temporal classification rejects temporal models before optimization, including syntax that Alloy can reduce to static. No temporal policy is enabled implicitly. | [#11](https://github.com/kbak/clafer-workbench/issues/11) |
| O22 · [Bubble zoom and pan][graph] | The legacy graph supports pointer zoom/pan with updated X/Y axes.<br>**Check:** Zoom and pan a front, inspect exact values, restore its view, and preserve filters and selection. | **Implemented:** Pointer-anchored wheel zoom, background/Shift-point pan and keyboard/reset controls update only positions and exact raw axes. Point navigation reveals offscreen variants. Per-run viewport state survives filters, append and Draft/Reference switches; X/Y reassignment resets it while color/radius and analysis membership remain independent. | [#12](https://github.com/kbak/clafer-workbench/issues/12) |

### Adjacent tools

| Feature | Existing behavior and acceptance check | Migration notes from the design review | Ticket |
|---|---|---|---|
| W01 · [Wiki prose, fragments, editing and history][wiki] | Gitit hosts model pages with prose, model fragments and versioned editing.<br>**Check:** Existing pages, history and edit routes remain usable. | **Boundary preserved:** Wiki prose, fragment editing and history remain in Gitit (`docs/suite-boundary.md`); Clafer Workbench does not replace the Wiki CMS. | [#14](https://github.com/kbak/clafer-workbench/issues/14) |
| W02 · [Wiki compiler presentation][wiki] | Fragments compile together; syntax, definition links, summaries/statistics, requested diagrams and source/HTML downloads are available.<br>**Check:** A multi-fragment page with forward references renders and downloads the whole model. | **Boundary preserved:** Whole-page multi-fragment compilation remains owned by ClaferWiki (`docs/suite-boundary.md`) without altering its fragment semantics. | [#14](https://github.com/kbak/clafer-workbench/issues/14) |
| W03 · [Wiki → each web tool][wiki] | IDE, Configurator and MOO buttons open the page’s whole model in the selected tool.<br>**Check:** Each existing Wiki button opens the correct mode with all model fragments. | **Implemented:** Legacy and Wiki routes (`/ide/`, `/config/`, `/moo/`, `/ClaferIDE/`, `/ClaferConfigurator/`, `/ClaferMooVisualizer/`, including optional deployment base prefixes) with `?claferFileURL=<url>` open the intended tool and fetch the whole model without losing edited drafts. | [#14](https://github.com/kbak/clafer-workbench/issues/14) |
| W04 · [VS Code authoring and language services][vscode] | The extension provides editor/language-server features and compiler/solver commands.<br>**Check:** The same 0.6.2 model and supported outputs work across CLI, editor and browser. | **Boundary preserved:** VS Code and `clafer-ls` stay complementary authoring tools (`docs/suite-boundary.md`) sharing the same Clafer 0.6.2 `.cfr` files, `--import` conventions and compiler/solver outputs. | [#14](https://github.com/kbak/clafer-workbench/issues/14) |
| W05 · [Agent / command-line workflows][skills] | Clafer skills guide model authoring, validation and solver use through files and commands.<br>**Check:** Browser exports remain consumable by the supported CLI workflow. | **Boundary preserved:** CLI and agent skills stay complementary (`docs/suite-boundary.md`); browser `.cfr`, `.constraints.cfr`, `.data`, `.zip` and `.clafer-run.json` exports remain directly consumable by file/CLI workflows. | [#14](https://github.com/kbak/clafer-workbench/issues/14) |

### 0.6.2 integration

| Feature | Existing behavior and acceptance check | Migration notes from the design review | Ticket |
|---|---|---|---|
| N01 · [Versioned source / compiler / result identity][java] | 0.6.2 is the requested target; the mock’s results were recorded with the current 0.6.1 deployment.<br>**Check:** Every result identifies its producing model revision, backend and settings. | **Implemented:** Every compile, model-load, solve, persistent session, cached hit and saved run carries immutable document ID, source revision, source/closure digests, observed backend, requested vs. effective bounds and pinned 0.6.2 toolchain revision. | [#4](https://github.com/kbak/clafer-workbench/issues/4) |
| N02 · [Capability-driven controls][java] | 0.6.2 extends language/backend capabilities; explicit backends can reject unsupported constructs.<br>**Check:** Use static, temporal, decimal, real/double and newer syntax fixtures against the target release. | **Implemented & validated:** Native 0.6.2 backend selection, defaults and capability boundaries are validated across the full static, relational, temporal (`Counter`, `CoffeeMachine`), decimal (`Bike`), double (`BikeDouble`), exact real (`BikeReal`) and 1–5 objective optimization corpus (`MobilePhone_1`–`5`, `Car4D`, `allocation`, `pt`). | [#15](https://github.com/kbak/clafer-workbench/issues/15) |
| N03 · [Truthful bounded assertion results][java] | A bounded check is scoped to object/numeric/trace bounds; absence of a model can make a check vacuous.<br>**Check:** Unsatisfiable-model and failing-assertion examples produce distinguishable results. | **Implemented:** Native bounded results distinguish counterexample, undefined, no counterexample, no assertions, vacuity and unknown feasibility. Errors and interrupted output retain partial reports. Escaped Alloy run predicates cannot establish base-model vacuity from empty enumeration alone. | [#9](https://github.com/kbak/clafer-workbench/issues/9) |
| N04 · [Partial Pareto results and termination][z3] | Z3 distinguishes certified points from completion of the entire front; timeout/unknown can leave valid emitted points.<br>**Check:** A timed-out optimization preserves certified points without claiming a complete front. | **Implemented:** Complete fronts require native exhaustion. Stop retains the in-flight completed point and supports Continue. Quit/Kill, timeout, unknown and malformed output retain an explicitly incomplete result. Failed searches retire so later exhaustion cannot erase a gap. | [#11](https://github.com/kbak/clafer-workbench/issues/11) |
| N05 · [Timeout meaning][z3] | Per-check solver timeouts and encoding/run budgets are different controls.<br>**Check:** A timeout message identifies which limit fired and offers a relevant change. | **Implemented:** Explicit Z3 Settings exposes separate encoding and per-check limits for the next Run. Structured native interruption metadata distinguishes those limits, other unknown results and service command deadlines, with relevant recovery actions and captured Run details. Raw diagnostics and earlier points survive; no timeout becomes infeasibility or complete-front certification. | [#7](https://github.com/kbak/clafer-workbench/issues/7) |
| N06 · [Typed / exact result representation][java] | Model JSON and solution/trace data serve different purposes; exact numeric values must survive presentation.<br>**Check:** Round-trip representative exact values and distinguish model IR from result data. | **Implemented & validated:** Captured Choco/Alloy/Z3 schemas drive typed matrix cells, charts, inspection and saved-data/saved-run round trips. Exact integers, decimals (both Z3 tokens and Choco quoted strings), rationals, doubles, strings, bitvectors, reference targets and whole traces retain their native encodings; model IR remains separate from result records. | [#15](https://github.com/kbak/clafer-workbench/issues/15) |
| N07 · [Optional temporal optimization][z3] | 0.6.2 supports an explicit initial-state or worst-case temporal objective policy in Z3.<br>**Check:** Initial and worst policies are explicitly chosen and visible on every result. | **Outside parity baseline:** Temporal optimization policies are outside current browser parity and should not be enabled incidentally by the refresh. | [#3](https://github.com/kbak/clafer-workbench/issues/3) |
| N08 · [Optional unbounded-time assertion checking][z3] | Z3 k-induction has distinct proved, vacuous, certified/unconfirmed counterexample or undefined, and inconclusive outcomes within object scopes.<br>**Check:** Do not collapse these statuses or equate unbounded time with unbounded object population. | **Outside parity baseline:** Unbounded-time assertion checking remains a separate future feature with its own outcomes and assumptions. | [#3](https://github.com/kbak/clafer-workbench/issues/3) |
| N09 · [Optional semantic navigation / diagnostics][java] | clafer-ls exists; the mock’s Go to symbol is only a source-text heuristic.<br>**Check:** Repeated names, templates/imports and deep paths jump to the correct semantic declaration. | **Outside parity baseline:** Go to declaration is explicitly source-text navigation; semantic definition/import resolution is not represented and need not block parity. | [#3](https://github.com/kbak/clafer-workbench/issues/3) |
| N10 · [Local source save and mode handoff][host] | The mock adds Save source and a single suite shell; these are not proof of existing shared-session behavior.<br>**Check:** Switch modes without overwriting source or mixing feasibility instances with an optimized front. | **Implemented:** Save captures its target; explicit handoff copies source/import provenance into a new identity without copying results. Confirmation, stale-confirmation rejection, browser source downloads, back/forward restoration and independent tabs are validated. | [#4](https://github.com/kbak/clafer-workbench/issues/4) |

### Scale and usability

| Feature | Existing behavior and acceptance check | Migration notes from the design review | Ticket |
|---|---|---|---|
| L01 · [Hundreds of declarations / deep nesting][table] | Existing editor folding and matrix collapse support navigation; the mock only tests a tiny sample.<br>**Check:** Review a representative 500-declaration, 12-level model with repeated names and long references. | **Implemented & validated:** Live 0.6.2 Chromium acceptance validates a 500+ declaration model with 12 levels of inheritance and nesting, repeated leaf names and long references across Ace folding, searchable paginated Scopes overlays with wrapped paths and live scope updates, and row-paged Matrix views with bounded indentation (`<= 50 px`), full projected paths and resolved reference inspection at 1024×720 with zero overflow or layout shift. | [#15](https://github.com/kbak/clafer-workbench/issues/15) |
| L02 · [Thousands of variants][matrix] | Existing table displays only the first 100 matching; MOO includes examples with thousands of records.<br>**Check:** Load the 10,000-record example; navigate beyond the first 100 and export the requested set. | **Implemented & validated:** The real bundled 10,000-record PT1 dataset (`pt.cfr` + `pt10000.data`) loads, filters across all 10,000 records, pages to page 100 in Matrix and page 200 in Objectives, plots all 10,000 records in Bubble and Parallel with `DocumentFragment` rendering, delegated SVG listeners and O(1) incremental hover/selection updates, compares/plots 4+ cross-page selections in Compare and Spider without a 3-variant cap, and exports explicit memberships with zero silent caps. | [#15](https://github.com/kbak/clafer-workbench/issues/15) |
| L03 · [Stable workspace geometry][host] | The user requires settings and run details not to shift the work area.<br>**Check:** Opening/closing details preserves editor, matrix, console sizes and scroll positions. | **Implemented & validated:** Reserved notices and overlaid Settings, Scopes, Problems, Help, Filter, Export and Run details preserve exact editor/analysis/output geometry. Pointer/keyboard dividers and pane Widen/Expand/Restore retain Source and Output at desktop sizes down to 1024×720; narrow viewports (`640×800`, `390×844`) stack all panes and charts (including Bubble and Spider) with zero horizontal overflow. | [#15](https://github.com/kbak/clafer-workbench/issues/15) |
| L04 · [No irrelevant state UI][ide] | Current IDE disables temporal controls for static models; user prefers hiding irrelevant state controls.<br>**Check:** Switch between a feature model and a temporal model without stale or misleading controls. | **Implemented:** Feature-only models show no state controls. Temporal Configurator uses length-1 configurations; full trace controls remain in IDE. | [#10](https://github.com/kbak/clafer-workbench/issues/10) |
| L05 · [Keyboard and accessible interaction][table] | Legacy charts depend heavily on hover and drag; the refresh must remain usable without them.<br>**Check:** Complete open → run → filter → compare → export using the keyboard. | **Implemented & validated:** ARIA landmarks/live regions/separators, dialog overlays (`role="dialog"`, `aria-modal="true"`, `aria-labelledby`) with `Tab`/`Shift+Tab` focus trapping, stacked confirmation-dialog `Escape` guards and trigger focus restoration, keyboard pane resizers, and full keyboard-only `open → run → filter → select → compare → export` workflows across Matrix, Bubble, Parallel, Spider, Compare and Export are verified in Chromium alongside live Output selection and disconnect/expiry recovery. | [#15](https://github.com/kbak/clafer-workbench/issues/15) |

## Workflows

### F01 · Open → edit → compile → inspect

1. Open .cfr or choose a tool-specific example.
2. Review/edit source; choose scope inference and Compile.
3. Inspect HTML / explicit forms / IR / graph and download a chosen artifact.
4. Run only when solution generation is wanted.

**Recovery and semantic boundaries:** Invalid input retains the draft. A failed optional export is reported on that artifact while successful compilation remains usable.

**Implementation findings:** Real native/browser checks cover local files and bundles, complete per-tool example catalogues (including `Copy URL`, `Copy import` compiling natively via `Examples/`, and Optimize saved PT1 datasets), companion editing, explicit entry/base, one Compile preparing all views, diagnostic HTML, format failures, captured imports, exact downloads and portable `.clafer-run.json` saved runs. The source and output anchors stay visible, and URL imports retain native public-address restrictions.

**Related features:** S01, S02, S04, S08, S09, I13, I14, I15, I16, I17, I18, I19.

### F02 · Inspect a reference without losing a draft

1. Keep an edited draft open.
2. Submit a file/example with Replace editor disabled.
3. Label the result with the reference source; offer its source tab.
4. Return to the original draft.

**Recovery and semantic boundaries:** Never present the unchanged draft as the source of the reference result. Replacing a dirty draft is an explicit action.

**Implementation findings:** Draft/Reference targeting, independent histories and native compile/solve routing are tested, including edits and mode changes during execution. Browser acceptance now verifies independent histories, source handoff, downloads and back/forward selection.

**Related features:** S03, S16.

### F03 · Static instance exploration

1. Choose backend and Run.
2. Inspect the first instance and graph/raw output.
3. Toggle Diff and request Next instance.
4. Adjust default, all or named scopes if more instances are needed.
5. Quit, or force stop if necessary.

**Recovery and semantic boundaries:** Exhausted, UNSAT, unknown, stopped and connection-lost are distinct. Completed results remain readable.

**Implementation findings:** Native enumeration, effective bounds, closed-session controls and retained results are connected. IDE Text and Graph default to native Diff and keep the selected solution, source revision and bounds context. Toggling Diff performs no solver command; explicit Follow latest controls append behavior. Browser checks cover downloads, Draft/Reference isolation, cancellation and source/Output stability.

**Related features:** I01, I02, I03, I04, S11, S12, S13, S14, S17, S19.

### F04 · Edit while a solver session is active

1. Edit source; mark old results as the previous compiled revision.
2. Compile the edited revision.
3. On success: reload the session with retained settings.
4. On failure: keep the old session/results identifiable; fix the draft and retry.

**Recovery and semantic boundaries:** A syntax error must not relabel the old solution as a result of the new source or silently discard the user’s settings.

**Implementation findings:** Native failed compilation retains previous solve results and both raw outputs. Superseded/wrong-source responses are rejected. Native replacement preparation now checks scope restoration and readback without touching the old process, including Alloy merge semantics and Auto’s Z3 integer domain. The service/browser now promotes only the prepared session, replays the same request after lost acknowledgement, and retains its Compile-start target across edits and tool/Reference switches. Browser checks cover optional export failure and Cancel reload without moving source/output.

**Related features:** S15, S16, C03.

### F05 · Temporal trace exploration

1. Run with a compatible backend; choose maximum trace length.
2. Read states, transitions and loop structure; toggle Diff.
3. Next trace, Fork from state k, or Next configuration.
4. Inspect the returned trace in text and the existing solution graph.

**Recovery and semantic boundaries:** Static models omit temporal controls. Fork preserves the prefix before k; Next configuration has different semantics from Next trace.

**Implementation findings:** Live Alloy/Z3 traces retain their native states, loops and full/Diff views. Fork and Next configuration use the selected active trace and the pinned native enumeration semantics. Startup/runtime trace length changes actual bounded search and survives Compile reload. Saved traces keep their original bounds and stay readable when the active target is invalidated. No-alternative, ordinary exhaustion and bounded infeasibility remain separate. Source and Output remain visible through these actions. Static results do not acquire invented states; a native final-only Alloy instance has no Fork target.

**Native semantic sources:** [Alloy temporal search](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/alloy/src/main/java/org/clafer/alloy/solve/AlloySession.java), [Z3 temporal restrictions](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/z3/src/main/java/org/clafer/z3/TemporalEncoding.java) and [native model options](https://github.com/gsdlab/chocosolver/blob/78720d28247f5d48294c465e096c2105d9f31211/frontend/src/main/java/org/clafer/frontend/ModelOptions.java). Alloy Fork preserves the prefix before k; Z3 additionally requires a change at k. Both REPLs reset the active trace when bounds change, so Next establishes a new target. Alloy’s lower-level prefix support across changed bounds does not bypass its REPL’s resolve/reset step. Source options use `--tl`/`--trace-len` and combine across imports through the native frontend.

**Related features:** I02, I04, I05, I06, I07, I08, L04.

### F06 · Check assertions → inspect a counterexample

1. Check all assertions or those at a specified source line.
2. Show one outcome per assertion with the run’s bounds.
3. Select a failed assertion and inspect its instance/trace counterexample.
4. Follow its source location, edit and rerun.

**Recovery and semantic boundaries:** No assertions, no feasible model, bounded success, counterexample and inconclusive need distinct messages. Optional k-induction is a separate check mode.

**Implementation:** Native all/by-line checks retain a captured catalogue, per-assertion reports and matching instance/trace witnesses. Source links use the matching editor revision or read-only captured source. Browser checks cover native graphs, imported line targeting, temporal bounds, independent Draft/Reference state and paging large catalogues. Protocol fault tests cover partial/inconclusive replies; they do not claim native unbounded proofs.

**Related features:** I09, I10, I11, N03, N08.

### F07 · Configure by narrowing generated instances

1. Run and generate a batch of N instances.
2. Require/exclude features; search, collapse, sort or filter values.
3. Read matching / total / displayed counts and inspect concrete values.
4. Get N more instances, then apply the same choices to the expanded set.

**Recovery and semantic boundaries:** Zero matching generated instances is not a solver proof of impossibility. Partial batches and exhausted enumeration keep useful results.

**Implementation findings:** Native batches append into the shared matrix without losing filters, focus or scroll. Checks exercise schema projections, repeated instances, references, exact values, per-tool/source isolation, generated feature constraints (C04/C05) and Configurator reload/reset semantics (C03).

**Related features:** C01, C02, M01, M02, M03, M04, M05, M06, M09, M10.

### F08 · Turn configuration choices into model constraints

1. Make feature choices and inspect generated constraints.
2. Copy; paste into the desired model location.
3. Compile and reload/run the changed model.
4. Inspect newly generated configurations.

**Recovery and semantic boundaries:** Only feature choices are translated. Display/value filters are not automatically constraints; source never changes just because a filter changed.

**Implementation findings:** Unambiguous containment paths export root-qualified feature presence constraints (excluding value filters, ranges, sorting, Distinct and removals), while ambiguous or reference-traversing paths explain why manual constraints are required. Native and browser checks cover copying, pasting, recompiling and regenerating.

**Related features:** C04, C05, S15, M11.

### F09 · Curate and save a configuration set

1. Filter/search/sort the matrix and inspect nested values.
2. Remove a variant from the working set if desired.
3. Export the explicitly named set of variants.
4. Reload only when intentionally resetting generation.

**Recovery and semantic boundaries:** Filtering, removing, clearing selection and resetting generation must stay separate. Export membership must match its label.

**Implementation findings:** Browser checks exercise combined filters, invalid edits, exact inspection, removal, Undo and explicit four-way exports (`all`, `working`, `matching` and in Optimize `selected`) as lossless native JSON `.data` or paired `.clafer-run.json` bundles. Export membership matches its label and preserves original retained order; original raw Results remain accessible.

**Related features:** M07, M08, M12, M13, C03, C07.

### F10 · Configure a temporal model’s static configurations

1. Open and compile a temporal model in Configurator.
2. Use the existing Alloy configuration path at trace length 1.
3. Generate batches; filter the resulting configurations.
4. Open IDE when full traces are needed.

**Recovery and semantic boundaries:** Do not describe these length-1 results as a full temporal exploration or proof about all behavior.

**Implementation findings:** Connected Alloy Configurator checks cover both a length-1 temporal model yielding static configurations and a multi-state transition model reporting bounded infeasibility at length 1 (alongside full temporal exploration in IDE and CoffeeMachine compilation).

**Related features:** C06, I05, W03.

### F11 · Optimize → narrow the Pareto result

1. Choose Auto/Choco/Z3, override or retain inferred bounds, and Optimize.
2. Read objective expressions/directions and result completeness.
3. Assign X/Y/color/size; enter min/max ranges or brush parallel axes.
4. Apply feature/value filters; inspect exact values and linked views.

**Recovery and semantic boundaries:** A timeout/unknown may leave certified points but an incomplete front. No points after filtering is distinct from an infeasible optimization.

**Implementation:** Static full-front search, captured goals/directions, visible optional overrides and partial/completion status are connected and tested against the native toolchain. Source and Output remain visible; the Objectives view and Run details do not move them. Per-variant objective values use exact captured records and native expression projections across navigation, cardinality, exact arithmetic, explicit sums/products, numeric min/max, set operations and conditionals, while keeping fixed-point decimal mul/div/product and unsupported operators explicitly unavailable. Exact objective ranges combine with matrix filters and preserve shared selection, comparison and export membership. Bubble assignments, viewport zoom/pan, Parallel axes/brushing/reorder, Spider common raw scaling and Compare all share the same matching and selection state with end-to-end coordinated browser acceptance across both 1–5 objective catalogues and the 10,000-record PT1 dataset.

**Related features:** O01, O02, O06, O07, O08, O09, O12, O13, O14, O15, O20, N04, N05.

### F12 · Compare tradeoffs → save selected variants

1. Select variants from graph, matrix or parallel lines.
2. Inspect common and different structure plus objective values.
3. Use parallel/spider views where informative; retain visible selection identities.
4. Unselect or export selected .data records.

**Recovery and semantic boundaries:** Filtering a selected variant must not silently discard the selection. Selecting a fourth variant must not evict the first.

**Implementation:** Matrix, Bubble, Parallel, Spider and Compare share stable retained IDs for selection and linked hover with no three-variant cap. Paginated common/different/unresolved comparison, Spider's common raw scale (0 to at least 10) with negative clamping and bounded scrollable legend, and exact selected-record export cover every selected variant including filtered-out and working-removed choices. Source and Output remain stationary.

**Related features:** O10, O11, O16, O17, O18, O19, M14.

### F13 · Analyze saved or cached optimization results

1. Choose cached results, or load a model with Run optimization off.
2. Add compatible .data files; append further files if needed.
3. Explore ranges, features and comparisons without a solver run.
4. Export selected or all original records.

**Recovery and semantic boundaries:** Report missing model, empty or malformed records, mismatches and unknown provenance. Do not label imported instances as a newly proved complete Pareto front.

**Implementation:** Model-only native loading and compatible native JSON `.data`, legacy text `.data` (Choco `c0_... = ...` and 0.6.2 `SolutionView` `... -> ...`) and paired `.clafer-run.json` appends are connected, with atomic rejection, exact data preservation, captured Draft/Reference targeting and unknown-provenance labels. Existing matrix filters and original records survive appends and failed loads. Opt-in cache provenance preserves full identities and native records; paired `.clafer-run.json` bundles export and reopen self-contained source, closure, declarations, provenance and exact records into Draft or Reference without invoking a solver, alongside explicit four-way (`all`/`working`/`matching`/`selected`) export membership.

**Export provenance review:** Saved-run exports use the current captured run snapshot after acknowledged bounds/outcome changes. Reopening and re-exporting preserves the original solver run ID, source revision and toolchain identity; local restoration IDs do not replace original provenance.

**Related features:** O03, O04, O05, O19, M13, N04.

### F14 · Cancel, stop, recover and inspect output

1. Show active operation and progress without moving the workspace.
2. Cancel input/optimization, Quit a REPL, or force stop a stuck process.
3. Keep raw messages and completed results.
4. Retry with explicit settings or restart after connection loss.

**Recovery and semantic boundaries:** Do not erase the model, interpret a network error as UNSAT, or leave enabled controls attached to a dead session.

**Implementation findings:** Raw output stays visible. Native startup/errors, Stop/Quit/Kill, command deadlines, output limits, disconnected leases and replay recovery have meaningful checks. A lost acknowledgement cannot repeat enumeration. Service restart/expiry retains browser results and requires an explicit new Run.

**Related features:** S17, S18, S19, S20, S23, S24, L03.

### F15 · Wiki → workbench → reusable artifacts

1. Wiki: Read/edit a literate model page; fragments compile together.
2. Wiki: Choose IDE, Configurator or Optimization.
3. Load the whole model into the requested mode with origin visible.
4. Generate/export results; save source for further Wiki/CLI/editor use.

**Recovery and semantic boundaries:** Preserve existing URLs and all fragments. Wiki page compilation rejects imports; standalone web models have a different import contract.

**Implementation findings:** Legacy and ClaferWiki entry routes (`/ide/`, `/config/`, `/moo/`, `/ClaferIDE/`, `/ClaferConfigurator/`, `/ClaferMooVisualizer/`, with optional deployment base prefixes) and `?claferFileURL=<url>` handoffs open the intended tool and load external or bundled catalogue models without overwriting edited drafts. Copy URL and Copy import preserve deployment prefixes and native `Examples/` compilation; `docs/suite-boundary.md` records the complementary boundaries with ClaferWiki, VS Code and CLI/agent workflows.

**Related features:** W01, W02, W03, S05, S06, S07, N10.

### F16 · Move between suite modes without losing work

1. Keep the same authored model available.
2. Choose IDE, Configurator or Optimization explicitly.
3. Restore that mode’s settings, filters and previous result context.
4. Start a new run only when requested and valid for that mode.

**Recovery and semantic boundaries:** Never treat ordinary generated instances as an optimized front. A model without objectives may open Optimization with an explanatory empty state rather than invented goals.

**Implementation findings:** Independent mode state, explicit source-only handoff, stale-confirmation rejection and local route restoration are tested. Browser back/forward, separate tabs, source copy and leave warnings are checked; refresh intentionally creates a new session.

**Related features:** S10, S23, O06, O21, N01, N10.

## Review decisions

These decisions distinguish workflow preservation from deliberate changes and additions. Accepted deviations and workflow findings below reflect the implemented 0.6.2 workbench.

| ID | Decision | Constraint |
|---|---|---|
| D01 | Keep visible | Source, explicit tool names, primary run actions, applicable bounds, result content and Output stay in the main workspace. Advanced fields use a stable overlay; per-mode primary actions stay out of overflow menus. |
| D02 | Keep result views together | Optimization retains objectives/ranges, bubble graph, parallel coordinates, matrix, comparer and spider chart. Resize/collapse/expand is user-controlled; a single generic Explore view does not replace them. |
| D03 | Accepted docked layout | Resizable docks with pointer/keyboard dividers, Widen/Expand/Restore controls and stacked narrow layouts replace legacy floating windows while keeping Source and Output anchored and preventing overlapping-window loss. |
| D04 | Preserve reference runs | Keep the ability to run an example without overwriting the current draft, with explicit source identity. Always-visible source must mean the relevant source, not an unrelated editor buffer. |
| D05 | Separate data operations | Filter narrows visible records; select chooses comparison records; remove changes the working set; Get instances appends; Reload resets generation; export names its set. These operations must never be conflated. |
| D06 | Fix documented/code mismatches deliberately | Full scope inference and optimizer cores/instance-limit controls appear in old help/shared scaffolding but are not exposed by current backend configuration. Configurator selection is disabled despite help text. Reset filters has an inert shared handler; removal/export paths have inconsistencies. Preserve the user intent, not the defective wiring. |
| D07 | Remove mock regressions | Restore Diff’s default-on behavior. Remove the three-pin cap. Do not offer Alloy optimization or a Z3 Max int field. Replace the placeholder custom-scope/minimum-integer/decimal-precision form with supported controls. |
| D08 | Make additive scope explicit | Save source, persistent cross-mode contexts, Configurator comparisons, semantic navigation, structured Problems, exact decimal sorting and undoable removal are enhancements. They do not count as existing feature parity. |
| D09 | Separate 0.6.2 compatibility from expansion | Version/capability/result adapters and truthful bounded/partial outcomes are required. Temporal optimization and k-induction are optional browser feature additions, not prerequisites for preserving current web workflows. |
| D10 | Preserve existing semantics of diagrams | Use current compiler model graphs and solver solution graphs first. New SoSyM-style class or FODA projections require their own semantic specification and are outside this UX refresh. |
| D11 | Keep scope of the suite clear | The three interactive tools share the same common-platform revision. ClaferWiki has a separate presentation stack; VS Code and agent skills remain adjacent clients. One visual product does not require rewriting every client. Clafer Workbench is the new product repository. |

## Acceptance cases

| Case | Coverage | Expected result and validated status |
|---|---|---|
| Static feature model | Pure feature hierarchy (`Phone(SPLC).cfr`), no objectives, no states | **Validated:** Source and matrix usable; no irrelevant temporal controls or invented objectives. |
| Relational model | Inheritance, references, repeated names, abstract/concrete clafers (`person.cfr`, `Telematics_PLA.cfr`) | **Validated:** Model/result identity, filters, collapse and concrete value inspection remain correct. |
| Mid-size model | 500+ declarations, 12-level inheritance and 12-level nesting, repeated leaf names, long references | **Validated:** No clipping or unusable indentation (`<= 50 px`); Scopes overlay wrapping/pagination, Matrix row paging and Ace folding stay responsive at 1024×720. |
| Large result set | Bundled PT 10,000-record example (`pt.cfr` + `pt10000.data`) | **Validated:** All 10,000 records retained, filterable, navigable to page 100/200, plotted in Bubble and Parallel with O(1) hover, selectable across pages for Compare/Spider and exportable without silent caps. |
| Optimization dimensions | Complete one- through five-objective catalogue (`MobilePhone_1`–`5`, `Car4D`, `allocation`, `Bike`, `BikeReal`, `pt`) | **Validated:** Native objective extraction, axis assignment, scales, brushes, Spider common raw scale and comparisons work across dimensionalities. |
| Numeric types | Decimal (`Bike`), exact real (`BikeReal`), double (`BikeDouble`), large integer, bitvector and string | **Validated:** Exact text/export survives across Choco/Z3 and legacy `.data`/`.clafer-run.json` round trips; chart approximations are labeled and isolated. |
| Temporal model | States, loops, Fork, Next configuration and length-1 Configurator (`Counter`, `CoffeeMachine`) | **Validated:** All existing trace commands and counterexample views remain available only when applicable. |
| Assertions and failures | Passing/failing/undefined assertions, infeasible model, optional export error, timeout, cancellation, lost connection and expired session | **Validated:** Distinct outcomes, preserved work and actionable recovery (`Reconnect` and explicit new `Run`); no false success. |
| Round trips | Wiki handoff, legacy routes, `Examples/` imports, `.data` append, `.clafer-run.json` reopen, all/working/matching/selected export, simultaneous tabs | **Validated:** No source loss, cross-session data mixing or changed result meaning. |
| Human interaction | Keyboard-only `open → run → filter → select → compare → export`, ARIA dialog focus trap, keyboard resizers, 1024×720 and narrow `640×800`/`390×844` viewports, reading/selecting live Output | **Validated:** No layout jump, surprise focus movement, horizontal overflow, color-only meaning or forced auto-scroll. |

## Semantic sources

Legacy implementation references are pinned where available. Release-branch references describe the intended 0.6.2 integration and must be resolved to tested revisions during implementation.

- [Shared input and editor][input]
- [Clafer highlighting and folding][editor]
- [Shared solver controls][control]
- [Shared windows and sessions][host]
- [Shared output console][output]
- [Contextual help][help]
- [IDE behavior][ide]
- [IDE commands and backend availability][ideback]
- [IDE output formats][formats]
- [Output viewing and downloads][formatview]
- [Feature and quality matrix][matrix]
- [Matrix rendering and controls][table]
- [Lossless instance conversion][numeric]
- [Configurator behavior][config]
- [Configurator backends][configback]
- [Batch generation and recovery][worker]
- [Generated feature constraints][constraints]
- [Configurator filtering][filter]
- [Optimization behavior][moo]
- [Optimization backends and options][mooback]
- [Loading and appending saved results][moodata]
- [Objectives and ranges][goals]
- [Bubble graph dimensions][graph]
- [Parallel coordinates][parallel]
- [Parallel coordinates interactions][parallelhelp]
- [Spider chart][spider]
- [Variant comparer and selected export][comparer]
- [Linked selection][selection]
- [Linked quality and feature filters][moofilter]
- [ClaferWiki capabilities and handoffs][wiki]
- [0.6.2 Java tool interface][java]
- [0.6.2 Z3 result semantics][z3]
- [0.6.2 compiler][compiler]
- [Clafer VS Code extension][vscode]
- [Clafer agent skills][skills]

[input]: https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/modules/md_input.js
[editor]: https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/ace-modes/mode-clafer.js
[control]: https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/modules/md_control.js
[host]: https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/main.js
[output]: https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/modules/md_output.js
[help]: https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/help_getter.js
[ide]: https://github.com/gsdlab/ClaferIDE/blob/e7f838556e64e3668876e8bb46e1cca77cb58a74/Server/Client/client.js
[ideback]: https://github.com/gsdlab/ClaferIDE/blob/e7f838556e64e3668876e8bb46e1cca77cb58a74/Server/Backends/backends.json
[formats]: https://github.com/gsdlab/ClaferIDE/blob/e7f838556e64e3668876e8bb46e1cca77cb58a74/Server/Formats/formats.json
[formatview]: https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/modules/md_compiled_formats.js
[matrix]: https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/modules/md_feature_quality_matrix.js
[table]: https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/visualizers/table_visualizer.js
[numeric]: https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/model/instance_converter.js
[config]: https://github.com/gsdlab/ClaferConfigurator/blob/d69c3b03994aa61583a0093e8cd17c6ea0f46072/Server/Client/client.js
[configback]: https://github.com/gsdlab/ClaferConfigurator/blob/d69c3b03994aa61583a0093e8cd17c6ea0f46072/Server/Backends/backends.json
[worker]: https://github.com/gsdlab/ClaferConfigurator/blob/d69c3b03994aa61583a0093e8cd17c6ea0f46072/Server/Client/utils/worker.js
[constraints]: https://github.com/gsdlab/ClaferConfigurator/blob/d69c3b03994aa61583a0093e8cd17c6ea0f46072/Server/Client/modules/md_constraints.js
[filter]: https://github.com/gsdlab/ClaferConfigurator/blob/d69c3b03994aa61583a0093e8cd17c6ea0f46072/Server/Client/controllers/filtering_controller.js
[moo]: https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/client.js
[mooback]: https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Backends/backends.json
[moodata]: https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/utils/utils.js
[goals]: https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/modules/md_goals.js
[graph]: https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/modules/md_graph.js
[parallel]: https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/modules/md_parallel_coordinates.js
[parallelhelp]: https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/help_pages/mdParallelCoordinates.html
[spider]: https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/modules/md_spider_chart.js
[comparer]: https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/modules/md_variant_comparer.js
[selection]: https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/controllers/selection_controller.js
[moofilter]: https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/controllers/filtering_controller.js
[wiki]: https://github.com/gsdlab/claferwiki/blob/a97dd52d17384b03c46cc240c95e18a49cffa071/README.md
[java]: https://github.com/gsdlab/chocosolver/blob/release-0-6-2/README.md
[z3]: https://github.com/gsdlab/chocosolver/blob/release-0-6-2/z3/README.md
[compiler]: https://github.com/gsdlab/clafer/tree/release-0-6-2
[vscode]: https://github.com/gsdlab/clafer-vscode
[skills]: https://github.com/gsdlab/clafer-skills
