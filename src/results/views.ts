import type { DeclarationMetadata, ResolvedBackend } from "../sessions/contract.ts";
import type { SolutionRecord } from "../toolchain/contract.ts";
import type { ResultAssociation } from "./store.ts";

/** Rendering retained records is not a solver search or a feasibility claim. */
export interface SolutionViewRequest {
  readonly association: ResultAssociation;
  readonly declarations: DeclarationMetadata;
  readonly backend: ResolvedBackend;
  readonly ordinal: number;
  readonly record: SolutionRecord;
  readonly previous: SolutionRecord | null;
}
export interface SolutionViewArtifacts {
  readonly text: string;
  readonly dot: string;
  readonly svg: string | null;
  readonly previewError: string | null;
}
export interface SolutionViews {
  readonly association: ResultAssociation;
  readonly ordinal: number;
  readonly record: SolutionRecord;
  readonly previous: SolutionRecord | null;
  readonly full: SolutionViewArtifacts;
  readonly diff: SolutionViewArtifacts;
}
