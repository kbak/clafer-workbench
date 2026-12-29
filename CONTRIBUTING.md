# Contributing and Contributor Map

The [GitHub Project](https://github.com/users/kbak/projects/6) tracks delivery issues and dependencies. Keep behavioral obligations in `docs/spec.md`, architectural mapping in `docs/design.md` and parity evidence in `docs/parity/current-review.md`; do not add duplicate planning exports.

Read `docs/intent.md`, the affected requirements in `docs/spec.md`, `docs/design.md` and the relevant rows in `docs/parity/current-review.md` before changing code. Add `[impl->req~...]` and `[utest->req~...]` coverage tags beside actual behavior and meaningful assertions.

## Prerequisites & toolchain setup

- **Node.js 24.12+ (24.x)**, **Java 21 JDK**, **Maven** and **Graphviz** (`dot`).
- Set `JAVA_HOME` to a full Java 21 JDK if the default Java installation lacks `javac`.
- Set `CLAFER_TOOLCHAIN_ROOT` to an absolute directory **outside** this repository, then run:

```bash
npm run toolchain:prepare
```

This checks out and builds the exact `chocosolver` / `clafer-frontend` **0.6.2** commit pinned in `src/toolchain/contract.ts`. Existing checkouts must match the pin and be clean. Set `MAVEN_EXECUTABLE` if Maven is not on `PATH`.

- Install Node dependencies and Chromium once:

```bash
npm ci
npm run browser:install
```

## Contributor map

| Task | Command / entry point | Notes |
|---|---|---|
| Type-check TypeScript | `npm run typecheck` | Strict `tsc --noEmit` across `src/`, `server/`, `scripts/` and `tests/` |
| Build bridges & shell | `npm run build` | Runs `scripts/build-native.ts` (`javac` against pinned JARs) and `scripts/build.ts` (`esbuild` bundle into `dist/`, ignored by git) |
| Run unit tests (no Java/browser) | `npm run test:unit` | Pure contract, protocol, exact arithmetic, workspace, matrix, chart, saved-result, route and config tests |
| Run native 0.6.2 integration tests | `npm run test:integration` | Real compiler, Choco/Alloy/Z3 REPL, import capture, assertions, temporal, optimization cache, corpus and deployment service tests (requires `CLAFER_TOOLCHAIN_ROOT`) |
| Run Chromium browser tests | `npm run test:browser` | End-to-end Playwright workflows across Compact Dock, Matrix, IDE, Configure, Optimize charts, 500-declaration/12-level models and the 10,000-variant PT1 dataset |
| Run native/browser verification suite | `npm test` (or `bash scripts/check.sh`) | Type-check, build, and all unit + integration + browser tests |
| Build and smoke-test the container | `npm run test:container` | Requires Docker and Node 24; builds its own dependencies/toolchain and tests default and read-only deployments, health/version, legacy pages and native compile/solve. Separate CI job; not included in `npm test` |
| Run local server | `npm start` | Starts `server/main.ts` with `CLAFER_TOOLCHAIN_ROOT` and optional `WORKBENCH_*` env vars (see `docs/deployment.md`) |

## External IntentBond workflow

Install `requirements-dev.txt` into a Python virtual environment **outside** the repository checkout, then run `ib install-oft`. Keep tool code, skills and detailed check output outside the checkout.

The baseline `.intentbond/scope.json` and real native test command were adopted through [merged PR #18](https://github.com/kbak/clafer-workbench/pull/18) and recorded in #3. Before opening a PR, run `ib check --base main --candidate worktree --out <external-dir>` with `CLAFER_TOOLCHAIN_ROOT` set, verify `tests: passed` and `source=matched`, and review the full diff semantically. Automated checks do not substitute for semantic review.

## Architecture & safety invariants

- **Source & Output anchors:** Keep Source and raw Output visible and stationary at desktop sizes down to 1024×720; put details, filters, scopes, exports and help inside ARIA dialog overlays (`#overlay`) with `Tab`/`Shift+Tab` focus trapping and focus restoration.
- **Exact data & identity:** Never round numeric result tokens through JavaScript `Number` for storage, comparison, filtering, sorting or export; keep compiler UIDs, projected inheritance paths, concrete IDs, source revisions and effective bounds distinct.
- **No silent caps:** Paginate Matrix and Objectives explicitly, keep Bubble/Parallel/Spider/Compare uncapped, and preserve explicit four-way export memberships (`all`, `working`, `matching`, `selected`).
- **Isolation & security:** Never interpolate model or solver text into HTML; render compiler HTML and Graphviz SVG inside sandboxed frames under strict CSP. Preserve strict `Host`/`Origin` allowlist checks in `server/http.ts` and fail-fast config validation in `server/config.ts`.
- **Attribution:** Keep third-party editor modes, examples and dependencies documented in `THIRD_PARTY_NOTICES.md`.
