# Pinned traceability tools

- IntentBond: [`5393ff0068553d2bb07479916b0f5c8e5069eaf3`](https://github.com/kbak/intentbond/tree/5393ff0068553d2bb07479916b0f5c8e5069eaf3).
- OpenFastTrace: 4.9.0, installed and checksum-verified by the pinned IntentBond installer.
- Matching agent skills are vendored under `.agents/skills/`; their license is retained in `.agents/INTENTBOND-LICENSE`.

The initial scope is proposed for adoption in issue #2. Its coverage obligations distinguish product design from executable prototype behavior. Initial automation checks the proposed policy explicitly; it is not an accepted-policy or production-coverage claim.

All repository changes remain in the review scope. Vendored skills, fixture data and historical parity documents are excluded only from declaration extraction, so third-party examples and archived requirements cannot masquerade as current product obligations.

IntentBond rejects preservation validation against the empty seed baseline. The initial PR therefore runs an explicitly labelled self-consistency check of the proposed snapshot and its tests. This does not validate preservation from the seed or accept the proposed policy. Full-diff review and adoption are tracked separately in issues #1 and #2. Subsequent PRs compare against the target baseline.
