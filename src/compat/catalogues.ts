import type { Tool } from "../toolchain/contract.ts";

export interface CatalogueEntry {
  readonly tool: Tool;
  readonly file: string;
  readonly label: string;
  readonly kind: "model" | "dataset";
  /** For saved-data entries, the paired model that establishes the declaration schema. */
  readonly pairedModel?: string;
  /** True when the repository stores a gzipped copy (.gz) that the service inflates verbatim on read. */
  readonly gzipped?: boolean;
  readonly upstream: Readonly<{ repo: string; commit: string; path: string }>;
}

const IDE_UPSTREAM = { repo: "gsdlab/ClaferIDE", commit: "e7f838556e64e3668876e8bb46e1cca77cb58a74" } as const;
const CONFIG_UPSTREAM = { repo: "gsdlab/ClaferConfigurator", commit: "d69c3b03994aa61583a0093e8cd17c6ea0f46072" } as const;
const MOO_UPSTREAM = { repo: "gsdlab/ClaferMooVisualizer", commit: "82b17489ffe5d70467909b8156bfb687d92c725c" } as const;

export const TOOL_ROUTE_SEGMENT: Readonly<Record<Tool, string>> = Object.freeze({
  ide: "ide",
  configure: "config",
  optimize: "moo",
});

// [impl->req~catalogues-routes~1]
export const CATALOGUES: Readonly<Record<Tool, readonly CatalogueEntry[]>> = Object.freeze({
  ide: Object.freeze<readonly CatalogueEntry[]>([
    { tool: "ide", file: "simplePerson.cfr", label: "Simple model of a Person", kind: "model", upstream: { ...IDE_UPSTREAM, path: "Server/Examples/simplePerson.cfr" } },
    { tool: "ide", file: "person.cfr", label: "Person from Clafer Tutorial 9.3", kind: "model", upstream: { ...IDE_UPSTREAM, path: "Server/Examples/person.cfr" } },
    { tool: "ide", file: "cardinalities.cfr", label: "Clafer and group cardinalities", kind: "model", upstream: { ...IDE_UPSTREAM, path: "Server/Examples/cardinalities.cfr" } },
    { tool: "ide", file: "Car.cfr", label: "Cruise Control Example", kind: "model", upstream: { ...IDE_UPSTREAM, path: "Server/Examples/Car.cfr" } },
    { tool: "ide", file: "Car4O.cfr", label: "Cruise Control Example with Quality (4 Objectives)", kind: "model", upstream: { ...IDE_UPSTREAM, path: "Server/Examples/Car4O.cfr" } },
    { tool: "ide", file: "Telematics_PLA.cfr", label: "Telematics PLA Example", kind: "model", upstream: { ...IDE_UPSTREAM, path: "Server/Examples/Telematics_PLA.cfr" } },
    { tool: "ide", file: "Bike.cfr", label: "Bike with decimal costs and weights (Choco or Z3)", kind: "model", upstream: { ...IDE_UPSTREAM, path: "Server/Examples/Bike.cfr" } },
    { tool: "ide", file: "BikeReal.cfr", label: "Bike with real costs and weights (Z3)", kind: "model", upstream: { ...IDE_UPSTREAM, path: "Server/Examples/BikeReal.cfr" } },
    { tool: "ide", file: "BikeDouble.cfr", label: "Bike with double costs and weights (Z3)", kind: "model", upstream: { ...IDE_UPSTREAM, path: "Server/Examples/BikeDouble.cfr" } },
    { tool: "ide", file: "CoffeeMachine.cfr", label: "Coffee machine with temporal behaviour (Alloy or Z3)", kind: "model", upstream: { ...IDE_UPSTREAM, path: "Server/Examples/CoffeeMachine.cfr" } },
    { tool: "ide", file: "Counter.cfr", label: "Counter from 1 to 5 with an initial value (Alloy)", kind: "model", upstream: { ...IDE_UPSTREAM, path: "Server/Examples/Counter.cfr" } },
  ]),
  configure: Object.freeze<readonly CatalogueEntry[]>([
    { tool: "configure", file: "ACC.cfr", label: "Adaptive Cruise Control example", kind: "model", upstream: { ...CONFIG_UPSTREAM, path: "Server/Examples/ACC.cfr" } },
    { tool: "configure", file: "BumbleBee.cfr", label: "BumbleBee, a transformer example", kind: "model", upstream: { ...CONFIG_UPSTREAM, path: "Server/Examples/BumbleBee.cfr" } },
    { tool: "configure", file: "Phone(SPLC).cfr", label: "The mobile phone example from an SPLC paper", kind: "model", upstream: { ...CONFIG_UPSTREAM, path: "Server/Examples/Phone(SPLC).cfr" } },
    { tool: "configure", file: "Phone(minimize-cost).cfr", label: "A mobile phone with a quality attribute example", kind: "model", upstream: { ...CONFIG_UPSTREAM, path: "Server/Examples/Phone(minimize-cost).cfr" } },
    { tool: "configure", file: "online-B2C-solution.cfr", label: "Online B2C Solution from GPCE'05 paper", kind: "model", upstream: { ...CONFIG_UPSTREAM, path: "Server/Examples/online-B2C-solution.cfr" } },
    { tool: "configure", file: "Bike.cfr", label: "Bike with decimal costs and weights", kind: "model", upstream: { ...CONFIG_UPSTREAM, path: "Server/Examples/Bike.cfr" } },
  ]),
  optimize: Object.freeze<readonly CatalogueEntry[]>([
    { tool: "optimize", file: "pt.cfr", label: "Performance Test 1 (PT1)", kind: "model", upstream: { ...MOO_UPSTREAM, path: "Server/Examples/pt.cfr" } },
    { tool: "optimize", file: "pt2000.data", label: "PT1 2000 Instances", kind: "dataset", pairedModel: "pt.cfr", gzipped: true, upstream: { ...MOO_UPSTREAM, path: "Server/Examples/pt2000.data" } },
    { tool: "optimize", file: "pt5000.data", label: "PT1 5000 Instances", kind: "dataset", pairedModel: "pt.cfr", gzipped: true, upstream: { ...MOO_UPSTREAM, path: "Server/Examples/pt5000.data" } },
    { tool: "optimize", file: "pt7000.data", label: "PT1 7000 Instances", kind: "dataset", pairedModel: "pt.cfr", gzipped: true, upstream: { ...MOO_UPSTREAM, path: "Server/Examples/pt7000.data" } },
    { tool: "optimize", file: "pt10000.data", label: "PT1 10000 Instances", kind: "dataset", pairedModel: "pt.cfr", gzipped: true, upstream: { ...MOO_UPSTREAM, path: "Server/Examples/pt10000.data" } },
    { tool: "optimize", file: "allocation.cfr", label: "Service Allocation Example", kind: "model", upstream: { ...MOO_UPSTREAM, path: "Server/Examples/allocation.cfr" } },
    { tool: "optimize", file: "MobilePhone_1.cfr", label: "Mobile Phone Example (1 objective)", kind: "model", upstream: { ...MOO_UPSTREAM, path: "Server/Examples/MobilePhone_1.cfr" } },
    { tool: "optimize", file: "MobilePhone_2.cfr", label: "Mobile Phone Example (2 objectives)", kind: "model", upstream: { ...MOO_UPSTREAM, path: "Server/Examples/MobilePhone_2.cfr" } },
    { tool: "optimize", file: "MobilePhone_3.cfr", label: "Mobile Phone Example (3 objectives)", kind: "model", upstream: { ...MOO_UPSTREAM, path: "Server/Examples/MobilePhone_3.cfr" } },
    { tool: "optimize", file: "MobilePhone_4.cfr", label: "Mobile Phone Example (4 objectives)", kind: "model", upstream: { ...MOO_UPSTREAM, path: "Server/Examples/MobilePhone_4.cfr" } },
    { tool: "optimize", file: "MobilePhone_5.cfr", label: "Mobile Phone Example (5 objectives)", kind: "model", upstream: { ...MOO_UPSTREAM, path: "Server/Examples/MobilePhone_5.cfr" } },
    { tool: "optimize", file: "Car4D.cfr", label: "Cruise Control Example (4 objectives)", kind: "model", upstream: { ...MOO_UPSTREAM, path: "Server/Examples/Car4D.cfr" } },
    { tool: "optimize", file: "Bike.cfr", label: "Bike with decimal costs and weights (2 objectives)", kind: "model", upstream: { ...MOO_UPSTREAM, path: "Server/Examples/Bike.cfr" } },
    { tool: "optimize", file: "BikeReal.cfr", label: "Bike with real costs and weights (2 objectives)", kind: "model", upstream: { ...MOO_UPSTREAM, path: "Server/Examples/BikeReal.cfr" } },
  ]),
});

export function catalogueFor(tool: Tool): readonly CatalogueEntry[] {
  return CATALOGUES[tool];
}

// [impl->req~catalogues-routes~1]
export function findExample(tool: Tool | null, file: string): CatalogueEntry | null {
  if (!file || file.includes("/") || file.includes("\\") || file === "." || file === "..") return null;
  if (tool !== null) return CATALOGUES[tool].find(entry => entry.file === file) ?? null;
  for (const candidate of ["ide", "configure", "optimize"] as const) {
    const match = CATALOGUES[candidate].find(entry => entry.file === file);
    if (match) return match;
  }
  return null;
}

/** Deployment-prefix-aware example URL preserving tool-specific files with shared names (e.g. Bike.cfr). */
// [impl->req~catalogues-routes~1]
export function exampleUrl(origin: string, basePath: string, tool: Tool, file: string): string {
  const entry = findExample(tool, file);
  if (!entry) throw new Error(`Unknown ${tool} example: ${file}`);
  const cleanOrigin = origin.replace(/\/+$/u, "");
  const cleanBase = basePath === "/" ? "" : basePath.replace(/\/+$/u, "");
  return `${cleanOrigin}${cleanBase}/${TOOL_ROUTE_SEGMENT[tool]}/Examples/${encodeURIComponent(entry.file)}`;
}

/** Legacy-compatible //# OPTIONS --import=Examples/<file> directive for model entries. */
// [impl->req~catalogues-routes~1]
export function exampleImportDirective(tool: Tool, file: string): string {
  const entry = findExample(tool, file);
  if (!entry) throw new Error(`Unknown ${tool} example: ${file}`);
  if (entry.kind !== "model") throw new Error("Only .cfr model examples can be used as --import directives");
  return `//# OPTIONS --import=Examples/${entry.file}`;
}
