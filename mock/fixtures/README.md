# Review fixture provenance

These files support a disconnected UI review. They do not establish production parity or certify a 0.6.2 release.

`recorded.json` retains the prior live web-tool captures for Bike, Car4D, assertions and CoffeeMachine, with compiler representations. The original tools reported 0.6.1. The deep-nesting example is an explicitly labelled layout fixture. Its values are not solver evidence.

`additional.json` adds:

- MobilePhone_1, MobilePhone_3 and MobilePhone_5 from ClaferMooVisualizer, captured with clafersg 0.6.1.2026-12-22 and Choco, scope 25. These cover objective counts missing from the first review.
- BikeReal from ClaferMooVisualizer, captured with that clafersg version and Z3. Exact returned value text is retained.
- BumbleBee from ClaferConfigurator, captured with that clafersg version and Choco. Its compiler JSON provides inherited declarations, cardinalities, source lines and UIDs. The compiler identifies itself as 0.6.0.2026-11-29.
- The existing `pt10000.data` and `pt.cfr` from ClaferMooVisualizer. All 10,000 saved variants are included; their feasibility and completeness have not been re-certified.
- A small temporal feature model captured with Alloy at scope 1 and trace length 1. Both configurations are retained. CoffeeMachine separately has a recorded bounded-infeasible length-1 configuration case; a near-miss is not treated as a valid instance.
- An explicitly labelled typed-data UI fixture covering repeated instances, references, strings, large integers and rationals. It is not a solved model.
- Complete existing IDE, Configurator and Optimization catalogue source entries. Entries without recorded compilation/results retain the previous result with a clear source mismatch notice. Saved PT1 catalogue entries select the corresponding subset of the original 10,000-record file.

Bike and CoffeeMachine graph/Diff views use actual DOT emitted by clafersg and rendered with Graphviz. CoffeeMachine uses the initial trace, next configuration and Fork at state 5. Graphs remain bound to their captured trace/instance; the prototype does not invent a semantic class diagram.

The catalogue source and saved data originate from [ClaferIDE examples](https://github.com/gsdlab/ClaferIDE/tree/master/Server/Examples), [Configurator examples](https://github.com/gsdlab/ClaferConfigurator/tree/master/Server/Examples), and [MooVisualizer examples](https://github.com/gsdlab/ClaferMooVisualizer/tree/master/Server/Examples). The original parity audit retains commit-pinned semantic citations in `docs/parity/baseline.json`.

The failure/outcome controls are explicitly simulated UI cases. They communicate bounded infeasibility, exhaustion, vacuity, inconclusive checks, partial Pareto results, encoding/solving timeouts, stale/missing caches, upload failure and backend failure. They never imply an actual solver returned that outcome for the selected model.
