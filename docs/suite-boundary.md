# Clafer Suite Boundary

Clafer Workbench unifies the three browser analysis applications—**Clafer IDE**, **Clafer Configurator**, and **Clafer Multi-Objective Visualizer (Optimize)**—over the pinned Clafer 0.7.0 toolchain. Adjacent authoring, literate-wiki, and automation tools stay separate and complementary.

## Owned by Clafer Workbench

- Unified browser shell (`IDE`, `Configure`, `Optimize`) with shared Draft/Reference source workspaces, raw native Output, and persistent Clafer 0.7.0 compiler/solver sessions.
- Legacy browser entry points and bookmarked routes:
  - `/ide`, `/ClaferIDE` → IDE
  - `/config`, `/ClaferConfigurator` → Configure
  - `/moo`, `/ClaferMooVisualizer` → Optimize
  - Query parameter `?claferFileURL=<url>` for external model links and ClaferWiki handoffs.
- Bundled per-tool example catalogues (`examples/ide/`, `examples/configure/`, `examples/optimize/`), including the saved PT1 optimization datasets (`pt2000.data`–`pt10000.data`), served under `/<tool>/Examples/<file>`, `/Examples/<tool>/<file>`, and `/Examples/<file>`.
- Lossless `.data` (native JSON and legacy text) and self-contained `.clafer-run.json` saved-run interchange.

## Complementary Tools Outside This Repository

### ClaferWiki (Gitit plugin, parity rows W01–W03)

- **Remains in ClaferWiki:** Literate Markdown/Clafer prose pages, multi-fragment page authoring, Git-backed page history, edit routes, and whole-page Wiki compilation/rendering.
- **Boundary contract:** ClaferWiki links into the workbench using `<toolURL>?claferFileURL=<wikiURL>clafer/<page>.cfr` (targeting `/ide/`, `/config/`, and `/moo/`, or their legacy aliases under an optional deployment prefix). Clafer Workbench opens the linked model in the requested tool without overwriting an edited Draft, and does not attempt to replace the Gitit CMS or alter Wiki fragment-compilation semantics.

### VS Code Extension & Language Server (parity row W04)

- **Remains in `clafer-vscode` / `clafer-ls`:** Full IDE authoring, semantic jump-to-definition, workspace symbols, completion, inline diagnostics, and local project management.
- **Boundary contract:** Both VS Code and Clafer Workbench target the same Clafer 0.7.0 `.cfr` syntax, `--import` conventions, compiler representations, and solver outputs. Models authored in VS Code open directly in the workbench via local file, folder bundle, or URL, and edited `.cfr` sources or generated constraints export back cleanly for VS Code.

### CLI & Agent Skills (parity row W05)

- **Remains in CLI / Clafer skills:** Scripted batch compilation, automated verification, solver invocation via `claferc` / `clafersg`, and agent-driven modeling workflows.
- **Boundary contract:** Browser exports (`.cfr` sources, source bundle `.zip` archives, generated `.constraints.cfr` files, compiler artifacts, native JSON `.data` records, and `.clafer-run.json` bundles) use plain, documented formats consumable directly by CLI scripts and agent workflows without browser coupling.
