// Focus set: given the node under attention (hover or selection), the nodes and
// edges that make up its immediate neighbourhood. The board dims everything
// outside this set so a large model is read one chain at a time (design-00003
// §2/§3 Tier A). Pure — no store or React Flow dependency.

import type { ESEdge, ESNode } from "./types";

export interface FocusSet {
  /** true when a node is focused; false means "show everything at full opacity". */
  active: boolean;
  nodeIds: Set<string>;
  edgeIds: Set<string>;
}

const EMPTY: FocusSet = { active: false, nodeIds: new Set(), edgeIds: new Set() };

/** All a neighbourhood needs of an edge. Board relations and Context Map
 *  relationships both qualify, so `computeFocus` serves either graph. */
export interface FocusEdge {
  id: string;
  source: string;
  target: string;
}

/** The node that drives the focus set: a hovered node takes precedence over the
 *  selected one, so pointing at a node previews its chain without changing the
 *  selection. */
export function focusSource(
  hoveredId: string | null | undefined,
  selectedId: string | null | undefined,
): string | null {
  return hoveredId ?? selectedId ?? null;
}

export type IsolateDirection = "up" | "down" | "both";

/** The anchor node's N-hop neighbourhood as an induced subgraph, for isolate/focus
 *  mode (design-00003 §3 Tier C). `down` walks source→target (downstream causes),
 *  `up` walks target→source (upstream), `both` is undirected. Returns the reached
 *  nodes and every edge whose endpoints are both reached. */
export function computeNeighborhood(
  anchorId: string | null | undefined,
  edges: ESEdge[],
  opts: { depth: number; direction: IsolateDirection },
): { nodeIds: Set<string>; edgeIds: Set<string> } {
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  if (!anchorId) return { nodeIds, edgeIds };
  nodeIds.add(anchorId);
  const down = opts.direction !== "up";
  const up = opts.direction !== "down";
  let frontier = [anchorId];
  for (let d = 0; d < opts.depth && frontier.length; d++) {
    const fset = new Set(frontier);
    const next: string[] = [];
    for (const e of edges) {
      if (down && fset.has(e.source) && !nodeIds.has(e.target)) {
        nodeIds.add(e.target);
        next.push(e.target);
      }
      if (up && fset.has(e.target) && !nodeIds.has(e.source)) {
        nodeIds.add(e.source);
        next.push(e.source);
      }
    }
    frontier = next;
  }
  for (const e of edges) {
    if (nodeIds.has(e.source) && nodeIds.has(e.target)) edgeIds.add(e.id);
  }
  return { nodeIds, edgeIds };
}

/** The Context Scope's slice (decision-00023): what the board keeps while some
 *  contexts are selected, or null for an empty scope (the whole board). `nodeIds` =
 *  every member of a selected context plus every element directly related to one,
 *  so a member's Ungrouped support stays, and so does the element on the far side
 *  of a seam — a cross-context relation still reads as a relation. `farIds` = those
 *  far-side elements: in a context outside the scope, kept but drawn muted. */
export function computeContextScope(
  contextIds: readonly string[],
  nodes: ESNode[],
  edges: ESEdge[],
): { nodeIds: Set<string>; farIds: Set<string> } | null {
  if (contextIds.length === 0) return null;
  const scope = new Set(contextIds);
  const contextOf = new Map(nodes.map((n) => [n.id, n.data.context]));
  const members = new Set(
    nodes.filter((n) => n.data.context !== undefined && scope.has(n.data.context)).map((n) => n.id),
  );
  const nodeIds = new Set(members);
  const farIds = new Set<string>();
  for (const e of edges) {
    const s = members.has(e.source);
    if (s === members.has(e.target)) continue;
    const other = s ? e.target : e.source;
    nodeIds.add(other);
    if (contextOf.get(other) !== undefined) farIds.add(other);
  }
  return { nodeIds, farIds };
}

/** The focused node plus its direct neighbours, and the edges incident to it. */
export function computeFocus(focusId: string | null | undefined, edges: FocusEdge[]): FocusSet {
  if (!focusId) return EMPTY;
  const nodeIds = new Set<string>([focusId]);
  const edgeIds = new Set<string>();
  for (const e of edges) {
    if (e.source === focusId || e.target === focusId) {
      edgeIds.add(e.id);
      nodeIds.add(e.source);
      nodeIds.add(e.target);
    }
  }
  return { active: true, nodeIds, edgeIds };
}
