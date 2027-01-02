# Clafer Workbench

A shared web workbench for the **Clafer IDE**, **Clafer Configurator** and **Clafer Multi-Objective Visualizer (Optimize)**, targeting the pinned Clafer and `clafer-java` **0.7.0** toolchain.

Compact Dock is the accepted workspace layout: explicit IDE, Configure and Optimize modes keep Source, applicable bounds/controls and raw Output visible and stationary across tool switches, errors, overlays and chart exploration. Draft and Reference retain independent edit histories, settings, output and results, with explicit confirmation before source replacement or cross-tool handoff.

## Documentation

- [GitHub Project](https://github.com/users/kbak/projects/6) — implementation sequence and accepted tickets.
- [Deployment, configuration and rollback](docs/deployment.md) — environment variables, `/api/health`, `/api/version`, `Dockerfile`, reverse-proxy compatibility routes and zero-downtime rollback.
- [Suite boundary](docs/suite-boundary.md) — complementary boundaries with ClaferWiki, VS Code (`clafer-ls`) and CLI/agent workflows.
- [Workflow parity and acceptance](docs/parity/current-review.md) — closed parity ledger with accepted evidence, deliberate differences and source citations.
- [Intent](docs/intent.md), [requirements](docs/spec.md) and [design mapping](docs/design.md) — behavioral specification and traceable architecture.
- [Contributing](CONTRIBUTING.md) — local setup, native/browser test suites, external IntentBond verification and contributor map.

## Quick start

### Local loopback server

1. Prepare the pinned external 0.7.0 toolchain as described in [Contributing](CONTRIBUTING.md) (`CLAFER_TOOLCHAIN_ROOT=/abs/path/outside/repo npm run toolchain:prepare`).
2. Install dependencies, build the browser bundle and native bridges, and start the service:

```bash
npm ci
npm run build
CLAFER_TOOLCHAIN_ROOT=/abs/path/outside/repo npm start
```

Open the loopback URL printed by the server (default `http://127.0.0.1:4173`). Configure bind host, port, optional mount prefix (`WORKBENCH_BASE_PATH`), reverse-proxy origins (`WORKBENCH_ALLOWED_ORIGINS`) and session/job budgets via environment variables documented in [docs/deployment.md](docs/deployment.md).

### Reproducible container

```bash
docker build -t clafer-workbench:0.7.0 .
docker run --rm -p 127.0.0.1:4173:4173 clafer-workbench:0.7.0
```

## Capabilities

- **IDE:** Separate one-click compilation of all native representations (JSON IR, Rich Explicit Clafer, Core Explicit Clafer with provenance, Alloy, self-contained HTML, Graphviz model/CVL graphs) over captured local/URL imports; persistent Choco/Alloy/Z3 REPL enumeration with default-on native Diff Text and Graph views, searchable/paginated declaration Scopes, automatic Compile reload, temporal trace navigation (`Fork`, `Next configuration`, `Set length`), bounded assertion checks with witnesses (`Check all`, `Check line`), and Alloy `Clafer Model` inspection.
- **Configure:** Persistent batched configuration generation (default batch 10, including length-1 temporal Alloy configurations), shared feature/quality Matrix with exact numeric comparisons, case-sensitive semicolon-OR regex filters, Distinct dimming, undoable working removal, root-qualified feature constraint export, and Reload with compatible value-filter transfer.
- **Optimize:** Full static Pareto-front enumeration (Auto/Choco/Z3) with optional scope/integer overrides, opt-in provenance-preserving result cache, model-only loading, lossless `.data` (native JSON and legacy text) and self-contained paired `.clafer-run.json` round trips, exact native objective evaluation, and coordinated Objectives, Bubble (4 dimensions + zoom/pan), Parallel coordinates (brushing + axis reorder + Min–Max/0–Max scales), Spider (common raw scale + negative clamping + unlimited legend) and Compare views with four-way export membership (`all`/`working`/`matching`/`selected`) validated up to 10,000 PT1 variants without silent caps.
- **Compatibility & rollout:** Complete migrated per-tool example catalogues (`Copy URL`, `Copy import` with workspace `Examples/` staging, `pt2000.data`–`pt10000.data`), legacy entry routes (`/ClaferIDE`, `/ClaferConfigurator`, `/ClaferMooVisualizer`, `/ide`, `/config`, `/moo`) and ClaferWiki `?claferFileURL=` handoffs, plus `/api/health` and `/api/version`.

## Implementation map

| Area | Modules | Responsibility |
|---|---|---|
| Toolchain contract & protocol | `src/toolchain/{contract,commands,protocol}.ts` | Pinned 0.7.0 revision, backend defaults/validation, argv builders and conservative completion parsing |
| Workspace & operations | `src/workspace/{workspace,operations}.ts` | Independent per-tool Draft/Reference histories, immutable operation captures, source-only handoffs and reload targeting |
| Persistent sessions contract | `src/sessions/{contract,protocol,interruption,scope-transfer}.ts` | Typed REPL actions, bounds/outcome protocol, structured Z3/service interruption metadata and path-based scope transfer |
| Result store, matrix & charts | `src/results/{json,exact,schema,store,analysis,matrix,constraints,selection,objectives,objective-model,range-bound,chart-scale,chart-viewport,bubble,parallel,spider,saved-data,saved-run,views}.ts` | Lossless JSON/exact arithmetic, declaration projection, shared matrix model, feature constraints, exact objective evaluation, chart models and `.data`/`.clafer-run.json` codecs |
| Compatibility & catalogues | `src/compat/{catalogues,routes}.ts`, `examples/{ide,configure,optimize}/` | Migrated per-tool example catalogues, gzip-stored PT1 datasets, legacy route aliases, base-path handling and Wiki handoffs |
| Browser transport & editor | `src/client/{native-client,solver-session}.ts`, `src/editor/clafer-mode.js` | NDJSON streaming operations, epoch-checked session polling/reconnect and Ace Clafer syntax/folding mode |
| Compact Dock UI shell | `src/shell/{main,style.css,layout,editor,console,source-bundle,compiler-view,solution-view,assertions-view,model-report,matrix-view,optimization-view,objective-values-view,bubble-view,parallel-view,spider-view,comparison-view,chart-inspector}.ts` | Anchored Source/Output dock, ARIA dialog focus-trapped overlays, keyboard-accessible views and O(1) incremental chart updates |
| Node service & native bridges | `server/{main,config,http,toolchain,compiler,imports,import-cache,declarations,examples,process,repl-process,native-session,sessions,session-transfer,temporal,assertions,model-report,solution-view,optimization-cache}.ts`, `server/native/org/clafer/**` | Validated deployment config, `/api/health` & `/api/version`, origin-checked HTTP transport, session/cache ownership and thin Java bridges over the pinned 0.7.0 JARs |
| Build & packaging | `scripts/{prepare-toolchain,build-native,build,check.sh}`, `Dockerfile`, `.dockerignore` | Pinned toolchain preparation, Java bridge compilation, esbuild bundling, CI check runner and multi-stage container build |
| Verification suites | `tests/*.test.ts` | Unit, native 0.7.0 integration and Playwright Chromium acceptance suites covering every requirement and parity workflow |
