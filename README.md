# Clafer Workbench

A shared user experience for the Clafer IDE, Configurator and multi-objective visualizer, targeting Clafer and chocosolver **0.6.2**.

Compact Dock is the presentation baseline: explicit tool workspaces with source and raw output kept visible. The production foundation provides the pinned 0.6.2 toolchain adapter, independent Draft/Reference and per-tool state, explicit source handoffs, and native integration tests. The Compact Dock browser shell connects those operations with a real Clafer editor, explicit source handoffs, pinned raw output and resizable analysis panes. IDE and Configure retain native solver sessions with bounds, enumeration, lifecycle controls, reconnection and automatic reload after successful Compile. The full IDE/Configurator/optimization analysis views continue in the GitHub Project sequence.

- [GitHub Project](https://github.com/users/kbak/projects/6) — implementation tickets, sequence and blocking dependencies. This is the implementation plan.
- [Workflow parity and acceptance](docs/parity/current-review.md) — existing behavior, acceptance checks, remaining decisions and source citations.
- [Intent](docs/intent.md), [requirements](docs/spec.md) and [design mapping](docs/design.md) — what the product must do and where its behavior will live.
- [Contributing](CONTRIBUTING.md) — development and external IntentBond setup.

The [parity decisions](https://github.com/kbak/clafer-workbench/issues/1) and [traceability conventions](https://github.com/kbak/clafer-workbench/issues/2) are accepted. The earlier design mock is not a product dependency or test suite. See Contributing to prepare the external toolchain and run the native checks.

## Run locally

Prepare the pinned external toolchain as described in [Contributing](CONTRIBUTING.md), then run `npm ci`, `npm run build` and `npm start` with `CLAFER_TOOLCHAIN_ROOT` set. Open the loopback address printed by the service. `WORKBENCH_PORT` selects a different port.

Compile prepares the native representations from one captured source/import closure. IDE Run and Configure Generate batch load the captured source, then Next/Get instances append the displayed batch size on that same solver. Stop finishes the current search; Quit then closes gracefully, while Kill interrupts immediately. Optimize batch remains a finite operation; a limited batch does not establish exhaustion or a complete Pareto front. Source edits retain old results with their original revision. The service is for trusted local modeling; public hosting and execution isolation are part of the deployment ticket.

Runtime scope Set/Inc and the Scopes panel show searchable declaration paths alongside exact native UIDs and read back effective bounds. Deep paths wrap within a paginated list. Alloy can round integer requests, and a Z3 global scope does not necessarily replace inferred named scopes. Results keep the source revision and bounds that produced them. Compile failures leave the loaded solver usable. A successful primary Compile reloads the session captured when compilation started, retaining scopes and integer settings. Old results remain visible until the replacement is ready; Cancel reload keeps the old solver. Optional export failures do not prevent a valid reload. Run details explains scope transfers and shows the captured source, requested settings and actual launch settings. Later edits and tool/Reference switches do not redirect the reload.

A transient disconnection retains the solver; Reconnect resumes output and retries only the same pending command identity. A service restart requires an explicit new Run. A replacement temporarily needs a second session slot; capacity failure preserves the loaded solver. The local service permits eight active sessions and retains up to sixteen sessions, with 64 MiB of event history per session and a fifteen-minute disconnected lease. Closed history expires after another idle lease or earlier capacity eviction. Each session permits 4,096 command identities; the service permits 100,000 created session identities before a restart. Reaching a limit reports an error or closes the affected process while retaining accepted events. Refreshing the page starts a fresh browser workspace; it does not reconnect another tab's session.
