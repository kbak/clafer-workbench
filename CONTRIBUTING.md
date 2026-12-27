# Development

The [GitHub Project](https://github.com/users/kbak/projects/6) owns sequencing and blocking dependencies. Keep acceptance criteria in issues and behavior in the specification; do not maintain duplicate implementation plans or planning exports.

Read the affected requirements in `docs/spec.md`, their design mapping and the relevant parity rows. Add `impl` and `utest` links beside actual behavior and meaningful assertions. The native adapter requirements demand design, implementation and tests; broader UI requirements remain explicitly unfinished.

## Native checks

Use Node 24.12+ (24.x), a full Java 21 JDK and Maven. Set `JAVA_HOME` to that JDK when the default Java installation lacks compiler modules. Set `CLAFER_TOOLCHAIN_ROOT` to an absolute directory outside this repository, then run `npm run toolchain:prepare`. This builds the exact source revision pinned in `src/toolchain/contract.ts`. An existing checkout must match the pin and be clean. Set `MAVEN_EXECUTABLE` if Maven is not on PATH. The runtime assumes its prepared jars remain unchanged for the adapter instance's lifetime.

Run `npm ci` and `npm test`. Tests include actual compiler and Choco/Alloy/Z3 invocations; a missing toolchain fails rather than skipping them. `npm run test:unit` supports focused adapter development. Run `npm run browser:install` once to prepare Chromium. The full suite builds the shell and exercises real browser workflows against the pinned native toolchain; it does not replay recorded solver fixtures. The HTTP boundary also checks request isolation, cancellation and explicit limits.

## IntentBond

Install `requirements-dev.txt` into a Python environment outside the checkout, then run `ib install-oft`. Use the matching packaged workflow. Reuse your existing agent-level discovery installation; keep tool code and skills external.

The initial `.intentbond/scope.json` and real native test command were adopted through [merged PR #18](https://github.com/kbak/clafer-workbench/pull/18), recorded in #3. Capture the target baseline before edits and run `ib check` against it, keeping `CLAFER_TOOLCHAIN_ROOT` set. The baseline owns checking scope; candidate policy changes cannot approve themselves.

IntentBond runs the native suite in a clean source snapshot. Keep detailed results outside the checkout and review semantic changes separately from automation. A pending semantic review is not approval.

## Browser shell

`npm run build` bundles the editor and shell into `dist`; generated assets are ignored. `npm start` serves the build and native operations on loopback. Rebuild after frontend edits. Keep model/output text out of HTML interpolation; compiler HTML/SVG previews use sandboxed frames and a restrictive document policy, while raw artifacts remain downloadable. The Clafer editor mode retains the existing upstream syntax/folding rules and its attribution in `THIRD_PARTY_NOTICES.md`.

The browser provides both exact native result text and a typed matrix with explicit row/variant paging. Persistent REPL controls, source reload, searchable declaration paths and per-run matrix filtering/inspection are connected. Temporal exploration and bounded assertion checks retain their active targets, captured bounds and matching witness views. Loaded Alloy model reports preserve native source/scope/unsat annotations separately from compiler exports. Configurator batches retain request-local progress separately from matrix membership, and native capability distinguishes static startup from length-one temporal configuration. Feature-choice constraints use captured, root-qualified containment paths and native round-trip checks; ambiguous and reference-traversing paths remain manual to avoid changing their meaning. Configurator Reload uses the loaded snapshot and preserves solver settings; Compile loads edited source. Successful reload resets generation and feature choices, retains compatible primitive value filters with explicit omission details, and waits for Get instances. Charts and saved-data round trips remain with their sequenced tickets. Browser checks prove the connected workflows, not full suite parity.

Graph previews use the system Graphviz `dot` executable. Install Graphviz for the full local workflow and native/browser checks. If rendering fails, the workbench retains the compiler's DOT and reports the unavailable preview.

The build compiles small native import and REPL adapters against the pinned JARs; it does not copy their implementations. REPL checks compare command transcripts with the unwrapped CLI and exercise process lifetime, captured source identity and cleanup. Import integration checks exercise the actual native loader and an owned loopback HTTP fixture through a test-only harness. Production URL loading retains the native public-address restrictions. A Compile captures imports once for all representation passes; the same source revision can reuse that capture for solving. Folder/URL changes, import failures, optional export failures, diagnostic HTML and per-file browser editing have explicit coverage.
