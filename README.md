# Clafer Workbench

A shared user experience for the Clafer IDE, Configurator and multi-objective visualizer, targeting Clafer and chocosolver **0.6.2**.

Compact Dock is the presentation baseline: explicit tool workspaces with source and raw output kept visible. The production foundation provides the pinned 0.6.2 toolchain adapter, independent Draft/Reference and per-tool state, explicit source handoffs, and native integration tests. The Compact Dock browser shell connects those operations with a real Clafer editor, explicit source handoffs, pinned raw output and resizable analysis panes. Persistent sessions and the full IDE/Configurator/optimization analysis views continue in the GitHub Project sequence.

- [GitHub Project](https://github.com/users/kbak/projects/6) — implementation tickets, sequence and blocking dependencies. This is the implementation plan.
- [Workflow parity and acceptance](docs/parity/current-review.md) — existing behavior, acceptance checks, remaining decisions and source citations.
- [Intent](docs/intent.md), [requirements](docs/spec.md) and [design mapping](docs/design.md) — what the product must do and where its behavior will live.
- [Contributing](CONTRIBUTING.md) — development and external IntentBond setup.

The [parity decisions](https://github.com/kbak/clafer-workbench/issues/1) and [traceability conventions](https://github.com/kbak/clafer-workbench/issues/2) are accepted. The earlier design mock is not a product dependency or test suite. See Contributing to prepare the external toolchain and run the native checks.

## Run locally

Prepare the pinned external toolchain as described in [Contributing](CONTRIBUTING.md), then run `npm ci`, `npm run build` and `npm start` with `CLAFER_TOOLCHAIN_ROOT` set. Open the loopback address printed by the service. `WORKBENCH_PORT` selects a different port.

Compile prepares the native representations from one captured source/import closure. Run/Generate batch/Optimize batch request the displayed finite limit; a limited batch does not establish exhaustion or a complete Pareto front. Source edits retain old results with their original revision. The service is for trusted local modeling; public hosting and execution isolation are part of the deployment ticket.
