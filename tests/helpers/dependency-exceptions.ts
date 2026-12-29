import type { ImportKind } from "./dependency-graph";

export type DependencyException = Readonly<{
  source: string;
  target: string;
  kind: ImportKind;
  owner: string;
  issue: string;
  reason: string;
}>;

/** Exact temporary edges. Extraction owners delete their entries; unused entries fail. */
export const dependencyExceptions: readonly DependencyException[] = [];
