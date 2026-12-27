# Compact dock: remaining parity gaps and workflow changes

Comparison of the delivered Compact dock review mock against the prior feature and workflow parity map. This is a design/migration audit, not a claim of production solver parity.

| ID | Feature | Assessment | Remaining issue or decision |
|---|---|---|---|
| S01 | Open a local model | Partial | Local source opening is represented; arbitrary files retain prior recorded results. Filename/encoding/dirty state and per-document editor history still need a complete document contract. |
| S02 | Choose an example | Partial | Six bundled review fixtures replace the full tool-specific catalogues. Restore the existing examples, saved datasets, and dimensionality coverage. |
| S03 | Run a reference example without replacing the editor | Gap | Draft/Reference tabs preserve text, but Compile reads the reference source even while Draft is visible. The active document must determine command targeting. |
| S04 | Enter and edit source | Partial | Ace editing, search, folding and undo exist. Highlighting/folding/navigation are simplified; switching documents uses setValue rather than preserving each document's editor session/history. |
| S05 | Copy example URL | Changed | URL copies the loaded fixture URL, not the example currently selected in the dropdown. Current tools copy the selected example's deployment-aware URL. |
| S06 | Copy example import directive | Changed | Import copies an absolute remote URL rather than the current tool's Examples-relative directive; it also follows the loaded rather than selected example. Preserve the existing local import contract and offer portable URLs separately if desired. |
| S07 | Open a model from a link | Missing | Open URL can replay a bundled example or send the user to the old tool. Incoming claferFileURL handling, legacy routes and Wiki handoff compatibility are not represented in the new shell. |
| S08 | Compile separately from solving | Partial | Separate Compile and Run controls exist, but loading an example immediately populates recorded compiled/solved views. Production transitions must preserve explicit compile-only behavior. |
| S09 | Scope inference strategy | Partial | Fast/Disable are correctly offered. Inference is global mock state, not scoped to a document/session or reflected as effective compiler settings. |
| S10 | Select solver backend | Partial | MOO correctly omits Alloy and explicit Z3 hides Max integer. Auto only distinguishes static/temporal and cannot resolve real/double models to Z3; explicit unsupported combinations are not handled. |
| S11 | Default scope: set | Partial | Set is present; fields default to captured dataset scopes rather than current backend defaults. Requested, acknowledged active, and recorded-result settings remain distinct integration states. |
| S12 | Increase all scopes | Demonstrated | Increase all scopes is directly available and updates local settings. Continuing real exhausted enumeration after a scope change remains an integration requirement. |
| S13 | Set / increase named clafer scopes | Partial | Named Set/Inc and a table exist. Suggestions use result fields rather than compiler identifiers; multi-target/backend-specific names and effective scopes are not covered. Named scopes leak between loaded models. |
| S14 | Integer bounds per backend | Gap | Switching to Alloy retains Max integer 127 although the audited tools set 31. Backend defaults and effective integer meaning need preservation; Z3 field hiding is already correct. |
| S15 | Reload after successful edits | Partial | Reload is represented and retains local settings. Successful recompile does not fully model an active session's transition and result revision; Configurator reset is only partially coherent. |
| S16 | Compile failure during an active session | Demonstrated | The invalid-source example retains the prior result and repairs successfully. Error-triggered Output switching is an additional UX regression tracked under S19. |
| S17 | Graceful Quit versus forced Kill | Changed | Quit and Force kill exist, but Force kill is buried inside settings instead of occupying the active Run/Kill location. Next still advances after Quit, so session-aware enablement is unfinished. |
| S18 | Cancel compilation / optimization | Partial | Timed playback can be cancelled, but requested/acknowledged cancellation, stopping failure, partial results and backend termination are not modeled. |
| S19 | Raw compiler and solver output | Gap | Raw recorded output is visible normally. Compile errors and connection loss automatically switch to Problems and hide it. The full live stream and unclassified diagnostics are not represented. |
| S20 | Clear / select / copy console text | Partial | Copy, explicit Clear, Save preview and Follow exist. Only upward wheel events pause follow; keyboard/scrollbar navigation and preserving selected text during output updates are unfinished. |
| S21 | Move, resize, minimize and maximize views | Changed | Two splitters, Widen and Output Expand replace free-floating movable/minimizable/maximizable modules. Individual charts, artifacts, matrix and comparer cannot independently receive more height. Fixed desktop height can put Output below a shorter viewport. |
| S22 | Contextual help and welcome preference | Partial | One tool-level Help dialog replaces per-module help; welcome behavior/preference is absent. Decide whether startup welcome is intentionally retired, while retaining contextual explanations. |
| S23 | Session isolation and leaving during work | Gap | Mode switches require stopping an active operation; opening another example silently cancels it. Models share compiled identity/named scopes; loading a model resets all mode contexts. Tab isolation and leave warnings remain unspecified. |
| S24 | Connection / startup / input errors | Partial | Compile error, cancellation and lost-connection examples exist. Upload/startup/backend failures, malformed mixed imports, retry failure and actionable solver-limit failures are missing. |
| I01 | Start and enumerate solutions | Partial | Next walks finite captured instances without claiming solver exhaustion. Real exhausted/UNSAT/unknown states, restart after changing bounds and closed-session enablement are unfinished. |
| I02 | Diff solutions and states | Partial | Diff defaults on and changes text. It does not change captured solution graphs; temporal full-text reconstruction is fixture-specific. |
| I03 | Inspect static solution text | Demonstrated | Full original instance text and typed numeric tokens are displayed. General relational identity still needs validation in structured views. |
| I04 | Solution graph | Partial | Original graphs are embedded. For static results after the first instance the user must return to the captured instance instead of seeing the latest graph. Temporal captured graphs update across three traces. |
| I05 | Read temporal traces | Demonstrated | Coffee Machine supplies real states, transitions and a loop, with full-trace/state views. General trace adapters and temporal assertion witnesses are not proven by this fixture. |
| I06 | Fork from a state | Demonstrated | Fork chooses a recorded alternative with the same prefix. Unsupported captured branches are honestly reported; real arbitrary-prefix generation is an integration requirement. |
| I07 | Next configuration of a temporal model | Partial | Next configuration changes the recorded final milk choice, but cycles between existing configurations rather than enumerating previously unseen configurations to exhaustion. |
| I08 | Maximum trace length | Placed | Trace length has a field and Set, but only logs the request. Active bounds, check association and per-session restoration remain unspecified. |
| I09 | Check all assertions | Demonstrated | Recorded passing/failing bounded checks are shown separately. Infeasible/vacuous and inconclusive cases remain missing. |
| I10 | Check assertions at a source line | Demonstrated | Blank/nonpositive line checks all; a positive source line selects the recorded assertion. Imported-source locations need real source metadata. |
| I11 | Inspect assertion counterexamples | Partial | The recorded failing Bike assertion opens its matching instance. General multiple witnesses, temporal counterexamples and corresponding graphs need coverage. |
| I12 | Clafer Model with scopes and mappings | Missing | Clafer Model only prints a short scope summary, not the actual model/scopes/mappings. The Alloy Configurator action is absent because the button lives only in IDE. |
| I13 | HTML rendering | Demonstrated | Actual compiler HTML is embedded with supplied structure/reference links; display styling is refreshed. |
| I14 | Rich Explicit Clafer | Demonstrated | Actual Rich Explicit Clafer is inspectable and exportable through a contents preview. |
| I15 | Core Explicit Clafer with provenance | Demonstrated | Actual Core Explicit Clafer/provenance is inspectable; richer semantic origin navigation remains optional. |
| I16 | Alloy model export | Demonstrated | Alloy representation and the independent unsupported-decimal export state are represented without invalidating Choco results. |
| I17 | JSON IR | Demonstrated | Actual model JSON IR is shown separately from solution records. |
| I18 | Model graph | Demonstrated | The existing compiler model graph is shown independently of solver graphs; DOT contents are available for export preview. |
| I19 | Download generated representations | Mock limitation | Generated-format exports prepare the correct contents but show a text preview because embedded browser downloads are blocked. Production must provide real downloads; the new solution-graph export is additive. |
| M01 | Hierarchical feature / quality matrix | Partial | The matrix now has hierarchy and arbitrary field rows, but fixture/result paths are not a complete compiler-derived model hierarchy. Abstract/inherited structure, multiplicities and relational examples remain unreviewed. |
| M02 | Expand / collapse nested rows | Demonstrated | Subtree expand/collapse and bounded indentation work on the deep fixture, with full-path inspection available. |
| M03 | Search model rows | Partial | Multiple name/path terms and paging work. Search bypasses collapse, and the shallow field display does not always explain the hidden ancestor context. |
| M04 | Require / exclude / any feature | Demonstrated | Tri-state filtering works across matrix rows in both tools without solving. Eligibility must come from typed compiler metadata rather than merely nonnumeric fixture fields. |
| M05 | Reference-value filtering | Changed | The mock uses case-insensitive literal substring matching; the audited controller uses case-sensitive String.search patterns, including semicolon alternatives. Preserve or explicitly redefine pattern behavior. |
| M06 | Sort variants by quality | Partial | Ascending/descending/original sorting exists and extends to decimals. Number coercion is not exact for large integers or rationals; broader exact sorting is an enhancement, not established parity. |
| M07 | Distinct / Normal | Changed | Distinct fades uniform rows among the six displayed columns. Paging therefore changes the comparison population; label/decide whether it should mean page, matching set or working set. |
| M08 | Show nested quality attributes | Demonstrated | Nested quality visibility is independently controllable and preserves filters. |
| M09 | Inspect concrete identities and values | Gap | Cell dialogs show paths and original tokens, but imported concrete $n IDs are stripped and repeated occurrences overwrite each other in structured values. Original raw records survive, yet the matrix can misrepresent them. |
| M10 | Matching / total / displayed counts | Changed | Explicit matching/working/page counts improve clarity. Fixed six-column and 24-row pages replace the previous first-100-column window; this density/navigation choice needs review at full width. |
| M11 | Reset filters | Deliberate improvement | Reset clears feature/value/objective filters and generated constraints, repairing the old inert reset handler. Search, selection and dataset membership remain separate operations. |
| M12 | Remove a variant | Deliberate improvement | Remove acts on the working set and clears that selection; Undo is added. Keep the intended MOO behavior explicit because old configuration and renderer disagreed. |
| M13 | Save all variants | Demonstrated | Export explicitly distinguishes generated, working, matching and selected sets. Actual saving is an embedded-review limitation; dataset membership needs continued validation with imports/removal. |
| M14 | Preserve exact numbers and raw records | Partial | Original records and exact displayed tokens are retained for export. Numeric filtering/charting/sorting coerce to Number; typed real/double/large integer and repeated-identity behavior remains unproven. |
| C01 | Generate N instances | Changed | Appending batches is represented, but the default is three rather than the current ten. Preserve ten as the product default; fixture convenience should not define the workflow. |
| C02 | Partial batch / exhausted search | Partial | Partial/empty remaining recorded batches are distinguished from filter-empty results. Actual bounded infeasibility, enumeration exhaustion and resumable changes are not represented as solver outcomes. |
| C03 | Reload and reset generation | Partial | Reload clears accumulated generation, removals and feature choices while retaining scopes. Value/objective filters can remain; define the complete reset contract and preserve source/result identity. |
| C04 | Feature choices → reusable constraints | Partial | Manual feature-choice → constraints → source → compile is retained for Bike. Generated paths derive from fixture/result names; general nested/inherited/multiple-instance semantic paths still need review. |
| C05 | Constraints reflect feature decisions only | Demonstrated | Only feature choices become constraints; value/range/search/display filters do not silently modify source. |
| C06 | Static configurations of temporal models | Missing | Temporal Configurator selects Alloy and explains trace length 1, but Run/Get instances only report that no fixture was captured. No usable length-1 configuration example exists. |
| C07 | Compare selected configurations | Deferred addition | Configurator still has no comparison selection, matching the current tool. Header clicks inspect records; comparisons would be a separate enhancement. |
| O01 | Run multi-objective optimization | Partial | Explicit Optimize and recorded fronts exist. Loading any example populates all modes from fixtures, so real independent feasibility/optimization result identity is not yet specified. |
| O02 | Override optimizer scope and max integer | Partial | Override checkboxes exist in the settings overlay, but main fields remain visually unconditional. Show inferred versus overridden/effective values near the run controls. |
| O03 | Use cached results | Placed | Use cached results changes playback labeling only. Cache identity, stale cache, hit/miss and source/settings changes still need states. |
| O04 | Upload model without optimizing | Demonstrated | Run optimization off loads a model with an empty dataset, allowing saved-result analysis without a solve. |
| O05 | Load / append .data instances | Partial | Saved records load/append locally. Matching any known field is weak model association, and a valid record followed by a truncated record is silently partially accepted. |
| O06 | Objectives and direction | Partial | Model goal directions and names are shown for two/four objectives. Existing one-, three-, five-objective and long-expression cases are absent. |
| O07 | Per-objective minimum / maximum filters | Partial | Multiple independent numeric bounds work. Exact numeric domains are not supported; no explicit invalid interval state exists. |
| O08 | Bubble front graph: up to four dimensions | Changed | X/Y/color/size assignments exist through an Axes dialog instead of direct objective dragging. Confirm this is an acceptable interaction replacement or retain both. |
| O09 | One-objective graph fallback | Unreviewed | A variant-index fallback is coded, but no one-objective fixture demonstrates it. |
| O10 | Hover / select variants across views | Partial | Point/header/parallel-line selection and partial linked hover work. Spider legend/linked hover and comparable keyboard inspection are missing. |
| O11 | Arbitrary comparison selection size | Partial | Selection no longer evicts a fourth variant. Spider rendering separately stops after ten; distinguishing many variants remains incomplete. |
| O12 | Parallel coordinates across all objectives | Partial | Parallel coordinates include variant ID and all goals. Rendering stops at the first 300 matching variants; five-objective and large datasets are unreviewed. |
| O13 | Brush ranges on parallel axes | Demonstrated | Pointer brushing and numeric bounds feed the same filters, including clearing a brush. Exact numeric semantics remain a separate requirement. |
| O14 | Reorder parallel axes | Changed | Axis order is changed using an overlay and arrow buttons rather than dragging axes directly. Useful keyboard alternative, but direct manipulation has been removed. |
| O15 | Parallel-coordinate scaling | Partial | Min–Max and 0–Max exist. Negative/constant data and large/exact values are not represented in the review fixtures. |
| O16 | Spider chart for selected variants | Changed | Spider uses per-objective preferred-outward normalization rather than the old common raw-value scale. It has no proper variant legend/linked hover, repeats styles, and displays only the first ten selections. |
| O17 | Common and different feature comparison | Demonstrated | Common/different structure uses full paths and retains filtered-out selections. Correctness for general multiplicities/references depends on fixing structured identities. |
| O18 | Clear / remove comparison selection | Demonstrated | Unselect, Clear selection, Remove and Reset filters are visibly separate; selections survive filtering. |
| O19 | Save selected variants | Demonstrated | Non-contiguous selected original records export correctly through the preview. Imported display IDs and original record IDs need explicit identity/provenance. |
| O20 | Combined filters across charts and matrix | Demonstrated | Feature/value/range filters coordinate views; filtered-out selected variants remain labeled in comparison. |
| O21 | Static-model restriction in the current web tool | Demonstrated | Temporal optimization is explicitly unavailable in the parity workspace rather than producing misleading static charts. |
| W01 | Wiki prose, fragments, editing and history | Separate | Wiki prose, fragment editing and history remain in the Wiki; their replacement is outside this suite UI scope. |
| W02 | Wiki compiler presentation | Separate | Wiki compiler presentation remains separate; shared branding alone must not alter whole-page/fragment semantics. |
| W03 | Wiki → each web tool | Missing | A Help link to Wiki is present, but incoming whole-model links into the correct new mode, path prefixes and old query routes remain unrepresented. |
| W04 | VS Code authoring and language services | Separate | VS Code stays an adjacent client. File/output compatibility matters; duplicating its authoring/language service suite is not a parity requirement. |
| W05 | Agent / command-line workflows | Separate | Agent/CLI use stays separate from the human GUI; preserve compatible files and supported command/output formats. |
| N01 | Versioned source / compiler / result identity | Partial | Recorded-version labels and basic stale-source messaging exist. Source/compiled/run/cached/imported identity and per-mode contexts are not complete; Draft command targeting is wrong. |
| N02 | Capability-driven controls | Partial | Some mode/backend controls are conditional, but capability decisions are fixture flags and a static/temporal heuristic. Use actual 0.6.2 metadata and supported limits. |
| N03 | Truthful bounded assertion results | Partial | Bounded no-counterexample wording is correct. Infeasible-model/vacuity and inconclusive checks remain missing from review states. |
| N04 | Partial Pareto results and termination | Partial | Imports are explicitly uncertified, which is correct. Partial certified fronts, timeout/unknown/cancelled termination and completeness are not represented. |
| N05 | Timeout meaning | Missing | No distinction or controls for applicable solver-per-check and whole-run/encoding budgets, and no timeout recovery example. These are 0.6.2 integration requirements, not old web-control parity. |
| N06 | Typed / exact result representation | Partial | IR and result records are separated. Lossless raw export exists; semantic typed adapters and exact numeric decisions remain unfinished. |
| N07 | Optional temporal optimization | Deferred addition | Temporal optimization policies are outside current browser parity and should not be enabled incidentally by the refresh. |
| N08 | Optional unbounded-time assertion checking | Deferred addition | Unbounded-time assertion checking remains a separate future feature with its own outcomes and assumptions. |
| N09 | Optional semantic navigation / diagnostics | Deferred addition | Go to declaration is explicitly source-text navigation; semantic definition/import resolution is not represented and need not block parity. |
| N10 | Local source save and mode handoff | Partial | Save source and one shell are useful additions. Source sharing must be paired with independent result/run contexts and unambiguous commands. |
| L01 | Hundreds of declarations / deep nesting | Partial | The 553-declaration, deeply nested layout fixture demonstrates bounded indentation, search and paging. It is synthetic and does not validate inherited/reference/multiple-instance model semantics. |
| L02 | Thousands of variants | Partial | Pagination reaches more columns, but graphs cap at 300 and spider at ten. No 10,000-record case was reviewed; selection and export must continue to cover all records. |
| L03 | Stable workspace geometry | Partial | Settings overlays preserve major pane geometry. Notice banners shift result content, errors switch away from raw output, and fixed heights do not guarantee visibility in shorter windows. |
| L04 | No irrelevant state UI | Demonstrated | Static fixtures hide temporal controls. Production eligibility still needs the compiler/backend capability contract. |
| L05 | Keyboard and accessible interaction | Partial | Native controls, labeled dialogs and keyboard splitters are present. Re-rendered controls lose focus in several paths, legacy Enter-to-submit argument behavior is absent, and chart/large-matrix keyboard use needs review. |

## Workflows

| ID | Workflow | Assessment |
|---|---|---|
| F01 | Open → edit → compile → inspect | Partial: editor and actual representations exist; full catalogue, independent compilation lifecycle and actual saving remain. |
| F02 | Inspect a reference without losing a draft | Blocked by a mock defect: returning to Draft still compiles the Reference source. |
| F03 | Static instance exploration | Partial: Next/Diff/controls exist; latest graph, graph Diff, backend defaults, exhaustion and closed-session behavior remain. |
| F04 | Edit while a solver session is active | Partial: compile failure preserves a prior result; successful reload and source/session identity are not fully specified. |
| F05 | Temporal trace exploration | Reviewable for captured traces; general prefix generation, unseen final configurations, active bounds and graph Diff remain. |
| F06 | Check assertions → inspect a counterexample | Reviewable for bounded Bike checks; vacuous/inconclusive and temporal witness cases remain. |
| F07 | Configure by narrowing generated instances | Reviewable for simple fixtures; general relational matrix semantics, concrete identities and scope defaults remain. |
| F08 | Turn configuration choices into model constraints | Reviewable for Bike; general semantic paths and live regeneration are not established by filtering captured records. |
| F09 | Curate and save a configuration set | Reviewable set operations; import identity, partial malformed input and full reset semantics remain. |
| F10 | Configure a temporal model’s static configurations | Missing usable temporal Configurator example; explanation alone is not parity. |
| F11 | Optimize → narrow the Pareto result | Partial: linked four-objective interaction exists; other dimensionalities, scale semantics, large fronts and termination remain. |
| F12 | Compare tradeoffs → save selected variants | Partial: arbitrary selection/common-different/selected export exist; spider scale, legend, hover and rendering cap differ. |
| F13 | Analyze saved or cached optimization results | Partial: load-without-run and append exist; cache states, complete parsing, typed records and model association remain. |
| F14 | Cancel, stop, recover and inspect output | Partial: recovery scenarios exist; raw output visibility, stop/kill availability, command enablement and error taxonomy remain. |
| F15 | Wiki → workbench → reusable artifacts | Missing incoming Wiki/bookmark compatibility, whole-model loading and established import-path behavior. |
| F16 | Move between suite modes without losing work | Partial: filters/settings are partly mode-local; source/run identity, concurrent work and cross-model isolation remain unresolved. |

## Baseline sources

- [Shared input and editor](https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/modules/md_input.js)
- [Clafer highlighting and folding](https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/ace-modes/mode-clafer.js)
- [Shared solver controls](https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/modules/md_control.js)
- [Shared windows and sessions](https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/main.js)
- [Shared output console](https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/modules/md_output.js)
- [Contextual help](https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/help_getter.js)
- [IDE behavior](https://github.com/gsdlab/ClaferIDE/blob/e7f838556e64e3668876e8bb46e1cca77cb58a74/Server/Client/client.js)
- [IDE commands and backend availability](https://github.com/gsdlab/ClaferIDE/blob/e7f838556e64e3668876e8bb46e1cca77cb58a74/Server/Backends/backends.json)
- [IDE output formats](https://github.com/gsdlab/ClaferIDE/blob/e7f838556e64e3668876e8bb46e1cca77cb58a74/Server/Formats/formats.json)
- [Output viewing and downloads](https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/modules/md_compiled_formats.js)
- [Feature and quality matrix](https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/modules/md_feature_quality_matrix.js)
- [Matrix rendering and controls](https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/visualizers/table_visualizer.js)
- [Lossless instance conversion](https://github.com/gsdlab/ClaferToolsUICommonPlatform/blob/ee32c4dab78ca461466b067a2c78604b14098afd/Client/model/instance_converter.js)
- [Configurator behavior](https://github.com/gsdlab/ClaferConfigurator/blob/d69c3b03994aa61583a0093e8cd17c6ea0f46072/Server/Client/client.js)
- [Configurator backends](https://github.com/gsdlab/ClaferConfigurator/blob/d69c3b03994aa61583a0093e8cd17c6ea0f46072/Server/Backends/backends.json)
- [Batch generation and recovery](https://github.com/gsdlab/ClaferConfigurator/blob/d69c3b03994aa61583a0093e8cd17c6ea0f46072/Server/Client/utils/worker.js)
- [Generated feature constraints](https://github.com/gsdlab/ClaferConfigurator/blob/d69c3b03994aa61583a0093e8cd17c6ea0f46072/Server/Client/modules/md_constraints.js)
- [Configurator filtering](https://github.com/gsdlab/ClaferConfigurator/blob/d69c3b03994aa61583a0093e8cd17c6ea0f46072/Server/Client/controllers/filtering_controller.js)
- [Optimization behavior](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/client.js)
- [Optimization backends and options](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Backends/backends.json)
- [Loading and appending saved results](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/utils/utils.js)
- [Objectives and ranges](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/modules/md_goals.js)
- [Bubble graph dimensions](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/modules/md_graph.js)
- [Parallel coordinates](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/modules/md_parallel_coordinates.js)
- [Parallel coordinates interactions](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/help_pages/mdParallelCoordinates.html)
- [Spider chart](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/modules/md_spider_chart.js)
- [Variant comparer and selected export](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/modules/md_variant_comparer.js)
- [Linked selection](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/controllers/selection_controller.js)
- [Linked quality and feature filters](https://github.com/gsdlab/ClaferMooVisualizer/blob/82b17489ffe5d70467909b8156bfb687d92c725c/Server/Client/controllers/filtering_controller.js)
- [ClaferWiki capabilities and handoffs](https://github.com/gsdlab/claferwiki/blob/a97dd52d17384b03c46cc240c95e18a49cffa071/README.md)
- [0.6.2 Java tool interface](https://github.com/gsdlab/chocosolver/blob/release-0-6-2/README.md)
- [0.6.2 Z3 result semantics](https://github.com/gsdlab/chocosolver/blob/release-0-6-2/z3/README.md)
- [0.6.2 compiler](https://github.com/gsdlab/clafer/tree/release-0-6-2)
- [Clafer VS Code extension](https://github.com/gsdlab/clafer-vscode)
- [Clafer agent skills](https://github.com/gsdlab/clafer-skills)
