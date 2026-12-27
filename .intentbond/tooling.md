# Pinned traceability tools

- IntentBond: [`5393ff0068553d2bb07479916b0f5c8e5069eaf3`](https://github.com/kbak/intentbond/tree/5393ff0068553d2bb07479916b0f5c8e5069eaf3).
- OpenFastTrace: 4.9.0, installed and checksum-verified by the pinned IntentBond installer.
- Workflow guidance comes from the installed IntentBond package or the matching [upstream skill](https://github.com/kbak/intentbond/blob/5393ff0068553d2bb07479916b0f5c8e5069eaf3/intentbond/skills/intentbond/SKILL.md). The package includes the related property-testing and other guidance.
- `ib install-skill` optionally links requirements-discovery guidance into the user’s agent installation. It is a one-time agent setup, not a project dependency to copy or commit.

The initial scope is proposed for adoption in issue #2. Its coverage obligations distinguish product design from executable prototype behavior. Initial automation checks the proposed policy explicitly; it is not an accepted-policy or production-coverage claim.

All repository changes remain in the review scope. Fixture data and historical parity documents are excluded only from declaration extraction, so captured examples and archived requirements cannot masquerade as current product obligations.

IntentBond rejects preservation validation against the empty seed baseline. The initial PR therefore runs an explicitly labelled self-consistency check of the proposed snapshot and its tests. This does not validate preservation from the seed or accept the proposed policy. Full-diff review and adoption are tracked separately in issues #1 and #2. Subsequent PRs compare against the target baseline.

The workbench owns its intent/specification documents, coverage annotations, scope, dependency pin and CI configuration. IntentBond owns the checker and skill guidance, which remain external.
