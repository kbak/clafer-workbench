# Development

The [GitHub Project](https://github.com/users/kbak/projects/6) gives the sequence and native blocking dependencies. Begin with the parity review and IntentBond adoption. The current prototype is deliberately disconnected from compiler/solver services.

Use Node 24, Python 3.12 and Java 17. Install the locked Node dependencies with `npm ci`, then install the Playwright Chromium browser. `npm test` builds the review and exercises pure behavior and browser regressions. `npm run preview` serves the built review on port 4173. The prototype uses a pinned Ace CDN script; production packaging is a later task.

Install `requirements-dev.txt` in a Python environment outside this repository, then run `ib install-oft`. Use the CLI and workflow guidance supplied by that pinned package; do not copy IntentBond or its skill bundle into this checkout. For conversational requirements discovery, `ib install-skill` installs an agent-level link once. Reuse an existing agent installation rather than replacing it for this project. Setup and guidance links are in `.intentbond/tooling.md`. Run `ib check` against the captured target baseline and save its results outside the checkout. The baseline owns scope; proposed scope changes are reviewed as changes, not silently trusted.

For the initial bootstrap only, CI checks the proposed snapshot against itself using the explicitly supplied proposed scope. This verifies links and runs tests; it cannot establish preservation from the empty seed, and it does not accept the policy. The full PR diff and initial policy require separate review. After the bootstrap PR is accepted and merged, later PR checks read the scope at their target baseline.

Follow the affected requirement through design, implementation and tests. Add `impl` and `utest` links beside real behavior/assertions; a file path or test name in a plan is not coverage. Product requirements currently request design coverage; prototype requirements additionally request implementation and tests. When implementing a production slice, strengthen the relevant requirement's coverage obligations and retain meaningful regressions before closing the ticket.

An automated pass may still require semantic review. Reviewers must check the actual diff, the behavioral relationship, source citations, counterexamples and remaining gaps. Repository protection settings are not configured by this bootstrap; the owner should choose the final merge policy when adopting issue #2.
