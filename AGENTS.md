# Clafer Workbench

Use the external IntentBond installation pinned in `requirements-dev.txt`. Before changing requirements or implementation, read its packaged IntentBond workflow and relevant property-testing guidance; the matching [upstream workflow](https://github.com/kbak/intentbond/blob/5393ff0068553d2bb07479916b0f5c8e5069eaf3/intentbond/skills/intentbond/SKILL.md) is also available. Keep tool code and agent skills outside this repository. See `.intentbond/tooling.md` for setup.

Read `docs/intent.md`, the affected requirements in `docs/spec.md`, `docs/design.md`, and the matching rows in `docs/parity/current-review.md`. The implementation plan and GitHub Project track sequencing; requirements own behavior.

This repository currently contains a review prototype. Production implementation is gated by issues #1 and #2. Do not treat design coverage, fixture playback, or passing prototype tests as production solver parity. Preserve existing workflows, chart meaning, exact data, and explicit source/run identities. Keep source and output visible.

For every change, identify affected intent and requirement IDs, inspect existing implementation/test links, add tags beside actual behavior and meaningful assertions, and update the parity ledger. Plans and empty stubs do not count as implementation coverage. Production slices must add implementation and test obligations for their requirements before closing their tickets.

Use the accepted target-branch IntentBond scope, and record the baseline before edits. The first bootstrap review has no accepted scope; its checks are provisional and cannot adopt their own policy. Run project checks and IntentBond, inspect the complete diff, and record semantic review separately from automation. Keep detailed evidence outside the checkout.

Public issue comments, PR descriptions, and handoffs should focus on changes, semantic decisions, consequences, and actionable remaining work. Do not publish local/temporary paths, evidence locations, raw validation commands, exit codes, or test-count inventories. Preserve semantic assumptions and source citations.
