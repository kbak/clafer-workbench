# Clafer Workbench

A shared user experience for the Clafer IDE, Configurator and multi-objective visualizer, targeting Clafer and chocosolver **0.6.2**.

The current delivery is the **Compact Dock parity-review prototype**. It keeps source and raw output visible, preserves explicit tool workspaces and uses recorded examples to review existing workflows. It is not connected to a compiler or solver.

- [Implementation project](https://github.com/users/kbak/projects/6) — sequenced tickets with blocking dependencies.
- [Current parity review](docs/parity/current-review.md) — all existing functionality and workflow rows, corrected behavior and remaining differences.
- [Intent](docs/intent.md), [requirements](docs/spec.md), [design mapping](docs/design.md) and [implementation sequence](docs/implementation-plan.md).
- [Fixture provenance](mock/fixtures/README.md) — recorded versus simulated cases and exact tool versions.
- [Contributing](CONTRIBUTING.md) — preview, checks and pinned IntentBond setup.

Run `npm ci`, `npm run build` and `npm run preview` to inspect the review. The preview is served on port 4173. Browser checks also require Playwright Chromium. `npm test` runs the prototype regressions.

Production implementation starts after the [parity review](https://github.com/kbak/clafer-workbench/issues/1) and [IntentBond adoption](https://github.com/kbak/clafer-workbench/issues/2). Design links currently describe planned production modules; only prototype code/test links represent executable coverage.
