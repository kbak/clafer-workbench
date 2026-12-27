# Behavioral requirements

These are product obligations. Their current Needs links require design coverage only because production implementation has not begun. Prototype obligations below additionally require real code and tests. Design coverage is not production coverage. Production slices must add implementation and test obligations before claiming completion.

### Review Compact Dock parity before production
`req~review~1`

The review must cover the existing feature and workflow map, identify remaining differences, and distinguish recorded, simulated and connected behavior. Production tickets remain blocked until the review decision is recorded.

Parity: S01–S24, I01–I19, M01–M14, C01–C07, O01–O21, W01–W05, N01–N10, L01–L05.

Covers:
- `intent~workflow-parity~1`

Needs: dsn

### Bind operations to explicit documents
`req~documents~1`

Compile, Run, Check and Save target the active document. Retained draft and loaded reference have separate editor histories and source/result identities; switching modes preserves sessions and settings. Source replacement during work is explicit.

Parity: S01–S08, S15–S16, S23, N01, N10.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn

### Keep source and raw output visible
`req~layout~1`

At supported desktop sizes the source editor and raw output remain visible through tool switches, errors, settings and analysis expansion. Notifications do not move the workspace. Reading or selecting output suspends following new output.

Parity: S19–S22, L01–L05.

Covers:
- `intent~human-workspace~1`

Needs: dsn

### Respect toolchain capabilities and defaults
`req~capabilities~1`

Use the 0.6.2 capability contract to offer supported backends and controls. Preserve legacy default scopes, batch size, per-backend integer controls, named scopes, reload and separate compilation. Real/double models resolve to Z3 in Auto; temporal behavior follows documented capabilities.

Parity: S09–S18, I08, I12–I19, O02, N02.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn

### Preserve solver lifecycle and outcome meaning
`req~lifecycle~1`

Quit, forced Kill and cancellation are distinct. Commands cannot continue in a closed session. Disconnection, startup failure, input errors, infeasibility within bounds, finite exhaustion, vacuity, unknown, partial fronts and timeout stages have distinct outcomes. Completed results survive interruption.

Parity: S16–S18, S23–S24, C02, N03–N05.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn

### Preserve instance and temporal analysis
`req~ide~1`

Enumerate static solutions and temporal traces; Diff affects the displayed text/graph for the same instance. Preserve state/loop navigation, Fork prefixes, next configuration, maximum trace length, assertion selection and witnesses, compiler representations and downloads. No state UI for a static model.

Parity: I01–I19, L04.

Covers:
- `intent~workflow-parity~1`

Needs: dsn

### Preserve typed identities and exact data
`req~data~1`

Keep compiler UIDs, inheritance, declaration paths, multiplicity and concrete instance IDs distinct. Retain exact integers, decimals, rational values, strings and references through inspect, filter, sort and export. Reject malformed imports atomically; require matching declaration/schema association without claiming feasibility.

Parity: M01, M05–M10, M14, O05, N06.

Covers:
- `intent~trusted-analysis~1`

Needs: dsn

### Preserve configuration exploration
`req~configure~1`

Generate requested batches, retain partial results, distinguish empty filters from exhausted search, and preserve reload behavior. Feature decisions produce copyable constraints. Temporal configuration uses the existing Alloy length-1 workflow.

Parity: C01–C07, M01–M14.

Covers:
- `intent~workflow-parity~1`

Needs: dsn

### Preserve optimization and chart semantics
`req~optimize~1`

Retain model-only load, cache choice, objective direction, numeric ranges, four bubble dimensions, one-objective fallback, linked hover/selection, parallel brushing/reordering/scaling and common/different comparison. Spider uses the legacy common raw scale (maximum at least 10, negatives clamped at zero), without preference reversal. No silent result or selection caps.

Parity: O01–O21, M07, M10–M14, L02.

Covers:
- `intent~workflow-parity~1`

Needs: dsn

### Preserve entry points and authoring choices
`req~compatibility~1`

Keep tool-specific catalogues, selected-example URL/import actions, incoming model links and Wiki handoffs. Maintain existing deployment routes during migration. VS Code and agent/CLI workflows stay complementary; new UI does not replace their authoring tools.

Parity: S02, S05–S07, S22, W01–W05.

Covers:
- `intent~workflow-parity~1`

Needs: dsn

### Maintain intent-to-code links
`req~traceability~1`

Declare accepted behavior independently of its implementation, link actual implementations and meaningful assertions, and retain planned gaps. Every production change identifies its affected requirements and parity rows. Automated checks do not substitute for semantic review.

Parity: All implementation issues.

Covers:
- `intent~traceable-delivery~1`

Needs: dsn

### Active document targeting
`req~mock-document-target~1`

In the prototype, Compile takes the source shown in the active Draft or Reference tab. Editing/switching one document must not discard the other document or its editor history. Unsupported source edits retain prior results with an explicit warning.

Covers:
- `intent~trusted-analysis~1`

Needs: impl, utest

### Independent mock sessions
`req~mock-session-isolation~1`

Switching IDE, Configurator or Optimization preserves source, settings, output, results and running operation for the original mode. Next/Get instances cannot advance a closed session; starting Run enables it again.

Covers:
- `intent~workflow-parity~1`

Needs: impl, utest

### Stable mock anchors
`req~mock-visible-anchors~1`

At desktop viewports of at least 1024 by 768, source and raw output stay in view. Showing a notice does not change analysis position. Errors retain raw output. Problems may open beside it. Selecting output suspends Follow.

Covers:
- `intent~human-workspace~1`

Needs: impl, utest

### Lossless mock data handling
`req~mock-exact-data~1`

Complete records preserve repeated concrete identities and exact value text. Any malformed tail or unknown declaration path rejects the whole import before mutation. Numeric range comparisons and sorting distinguish adjacent large integers and exact fractions; text filters use case-sensitive regex with semicolon OR.

Covers:
- `intent~trusted-analysis~1`

Needs: impl, utest

### Faithful mock chart meanings
`req~mock-chart-semantics~1`

Spider uses one raw scale across selected variants and all objectives, with maximum at least 10 and negatives clamped at zero; no objective reversal. All selected variants remain plotted. Matrix Distinct is computed across the matching dataset, independent of its current page. Bubble dimension assignment and parallel-axis reorder support direct pointer manipulation and existing keyboard settings.

Covers:
- `intent~workflow-parity~1`

Needs: impl, utest
