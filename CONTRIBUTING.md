# Development

Use the [GitHub Project](https://github.com/users/kbak/projects/6) for sequencing and blocking dependencies. Keep acceptance criteria in issues; do not maintain a second implementation plan or exported planning JSON in this repository.

Read the affected requirements in `docs/spec.md`, their design mapping and the relevant rows in `docs/parity/current-review.md`. Update these when behavior or a semantic decision changes. Product requirements currently request design coverage because no production code exists. Each implemented slice must add meaningful `impl` and `utest` links beside actual code and assertions, and strengthen the relevant requirement's coverage obligations before claiming completion.

## IntentBond

Install `requirements-dev.txt` into a Python environment outside the checkout, then run `ib install-oft`. The pinned tool needs Python 3.11+ and Java 17+. Use the workflow guidance supplied by that package. The optional `ib install-skill` command links discovery guidance into an agent installation; reuse your existing installation. Keep tool code and skills outside this repository.

The mock-specific scope and CI job have been removed with the prototype. There is currently no application test command or accepted checking scope. [Issue #3](https://github.com/kbak/clafer-workbench/issues/3), the first production slice, must introduce the real test runner, proposed `.intentbond/scope.json` and CI together. Review their initial adoption explicitly; do not substitute a no-op command or prototype tests for implementation validation.

Once adopted, capture the target baseline before edits and run `ib check` against that baseline. The baseline owns the scope; candidate policy changes cannot approve themselves. Retain detailed results outside the repository and review semantic changes separately from automated results. Initial policy adoption and later preservation checks are different claims.
