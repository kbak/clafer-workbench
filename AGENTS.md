# Clafer Workbench

Use the external IntentBond installation pinned in `requirements-dev.txt`. Read its packaged workflow before changing requirements or implementation; the matching [upstream workflow](https://github.com/kbak/intentbond/blob/5393ff0068553d2bb07479916b0f5c8e5069eaf3/intentbond/skills/intentbond/SKILL.md) is also available. Keep tool code, skills and design mocks outside this repository. See `CONTRIBUTING.md` for setup.

Read `docs/intent.md`, the affected requirements in `docs/spec.md`, `docs/design.md` and the relevant rows in `docs/parity/current-review.md`. The GitHub Project and its issues are the sole implementation plan. Requirements own behavior; do not add duplicate plans or planning exports.

Production implementation has not begun. Follow issue prerequisites, including the parity and traceability decisions in #1 and #2. Preserve existing workflows, chart meaning, exact data and explicit source/run identities. Keep source and output visible.

For implementation changes, identify affected intent and requirement IDs, add coverage tags beside actual behavior and meaningful assertions, and update the relevant parity findings. Plans and stubs do not count as implementation coverage. Add implementation and test obligations before closing production tickets.

The first production slice (#3) must add a real native test runner, IntentBond scope and CI together. Until then there is no executable validation policy. After adoption, capture the target baseline before edits, use its scope, run native checks and IntentBond, and review the full diff. Record semantic review separately from automation; keep detailed evidence outside the checkout.

Public issues, PR descriptions and handoffs should focus on changes, semantic decisions, consequences and actionable remaining work. Do not publish local/temporary paths, evidence locations, raw validation commands, exit codes or test-count inventories. Preserve semantic assumptions and source citations.
