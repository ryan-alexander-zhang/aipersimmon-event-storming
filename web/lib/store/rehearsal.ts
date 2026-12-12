import { z } from "zod";
import type { ESEdge, ESEdgeData, ESNode } from "./types";

const text = z.string().trim().min(1);
const facts = z.array(text).min(1);
const packet = z.object({
  title: text, anchors: facts,
  cases: z.array(z.object({ id: text, title: text, given: facts, when: facts, then: facts })).min(1)
    .refine((cases) => new Set(cases.map((c) => c.id)).size === cases.length),
});

export function loadCases(input: unknown, nodes: ESNode[]) {
  const parsed = packet.safeParse(input);
  if (!parsed.success) throw Error("Expected a title, anchors and unique cases with id, title, given, when and then.");
  for (const id of parsed.data.anchors) {
    const node = nodes.find((n) => n.id === id);
    if (node?.type !== "command" && node?.type !== "readModel")
      throw Error(`No command or read model named ${id} on this board.`);
  }
  return parsed.data;
}

// Only one hop at a time. Conditions are shown to the participant, never evaluated.
export function suggest(nodes: ESNode[], edges: ESEdge[], anchors: string[], last?: string) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const linked = (id: string, relation: ESEdgeData["relation"], reverse = false) =>
    edges.filter((e) => e.data?.relation === relation && (reverse ? e.target : e.source) === id)
      .map((e) => reverse ? e.source : e.target);
  const options = new Map<string, string[]>();
  const add = (event: string, path: string) =>
    options.set(event, [...(options.get(event) ?? []), path]);
  function outcomes(id: string, via = "") {
    const label = via + byId.get(id)?.data.label;
    const direct = linked(id, "produces");
    for (const e of direct) add(e, label);
    if (direct.length) return;
    for (const handler of linked(id, "handledBy"))
      for (const e of linked(handler, "emits"))
        add(e, `${label} → possible via ${byId.get(handler)?.data.label}`);
  }
  if (last) {
    for (const policy of linked(last, "triggers")) {
      const data = byId.get(policy)?.data;
      const via = [data?.label, data?.condition].filter(Boolean).join(" · ");
      for (const id of linked(policy, "invokes")) outcomes(id, via + " → ");
    }
  } else {
    for (const id of anchors) {
      const anchor = byId.get(id);
      if (anchor?.type === "readModel") {
        for (const e of linked(id, "updates", true)) add(e, `Updates ${anchor.data.label}`);
      } else outcomes(id);
    }
  }
  return options;
}
