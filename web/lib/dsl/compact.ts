// DSL 6.0 on disk (decision-00022): YAML, nodes grouped by type and keyed by id,
// properties on the node, and each relation a list of ids on the node that owns it.
// In memory the Model keeps nodes and edges; these functions translate between them.

import { Document, isMap, isScalar, isSeq, parse, visit } from "yaml";
import type { ElementType } from "@/lib/eventstorming/elements";
import { CONNECTION_RULES, RELATION_TYPES, type RelationType } from "@/lib/eventstorming/relations";
import type { ModelEdge, ModelNode } from "./schema";

type Raw = Record<string, unknown>;

export const GROUPS: Record<ElementType, string> = {
  domainEvent: "events",
  command: "commands",
  actor: "actors",
  readModel: "readModels",
  policy: "policies",
  aggregate: "aggregates",
  constraint: "constraints",
  externalSystem: "externalSystems",
  hotspot: "hotspots",
  opportunity: "opportunities",
};
const TYPE_OF = new Map(Object.entries(GROUPS).map(([t, g]) => [g, t as ElementType]));

// A policy shows what starts it and a read model what feeds it: these two are written
// on their target. Every other relation is written on its source, under its own name.
export const ON_TARGET: Partial<Record<RelationType, string>> = { triggers: "triggeredBy", updates: "updatedBy" };
const KEY = new Map(RELATION_TYPES.map((r) => [r, ON_TARGET[r] ?? r]));
const RELATION_OF = new Map([...KEY].map(([r, k]) => [k, r]));

/** The node a relation is written on. */
const ownerOf = (e: ModelEdge): string => (ON_TARGET[e.relation] ? e.target : e.source);

/** In memory a relation needs an id; 6.0 stores none, so it is derived from its ends
 *  and stays the same on every import. */
export const edgeId = (source: string, relation: string, target: string): string =>
  `${source}:${relation}:${target}`;

/** A file that cannot be read as 6.0. The message names the file and the node. */
export class CompactError extends Error {}

/** The node groups of a 6.0 file that holds `nodes`, each node with the relations it
 *  owns among `edges`. `keepContext` is false in a Context File, where the file is
 *  the context. */
export function toGroups(nodes: ModelNode[], edges: ModelEdge[], keepContext: boolean): Raw {
  const owned = new Map<string, ModelEdge[]>();
  for (const e of edges) owned.set(ownerOf(e), [...(owned.get(ownerOf(e)) ?? []), e]);
  const groups: Record<string, Raw> = {};
  for (const type of Object.keys(GROUPS) as ElementType[]) {
    for (const n of nodes.filter((m) => m.type === type)) {
      const { parameters, ...props } = n.properties;
      const out: Raw = { label: n.label };
      if (keepContext && n.context !== undefined) out.context = n.context;
      if (n.order !== undefined) out.order = n.order;
      Object.assign(out, props);
      if (parameters) out.parameters = Object.fromEntries(parameters.map((p) => [p.name, p.value]));
      const mine = owned.get(n.id) ?? [];
      for (const r of RELATION_TYPES) {
        const ends = mine.filter((e) => e.relation === r).map((e) => (ON_TARGET[r] ? e.source : e.target));
        if (ends.length > 0) out[KEY.get(r)!] = ends;
      }
      (groups[GROUPS[type]] ??= {})[n.id] = out;
    }
  }
  return groups;
}

const isObject = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

/** Read the node groups of one 6.0 file back into nodes and edges. `context` is set
 *  for a Context File: its nodes belong to it and may not say so themselves. */
export function fromGroups(groups: Raw, file: string, context?: string): { nodes: Raw[]; edges: Raw[] } {
  const fail = (msg: string): never => {
    throw new CompactError(`${file}: ${msg}`);
  };
  const nodes: Raw[] = [];
  const edges: Raw[] = [];
  const seen = new Set<string>();
  for (const [group, members] of Object.entries(groups)) {
    const type = TYPE_OF.get(group);
    if (!type) fail(`unknown key "${group}" - node groups are ${Object.values(GROUPS).join(", ")}`);
    if (!isObject(members)) fail(`${group} must map ids to nodes`);
    for (const [id, value] of Object.entries(members as Raw)) {
      if (seen.has(id)) fail(`node ${id} appears in two groups`);
      seen.add(id);
      if (!isObject(value)) fail(`node ${id} must be a map with a label`);
      const { label, context: ctx, order, parameters, ...rest } = value as Raw;
      if (context !== undefined && ctx !== undefined) fail(`node ${id} carries context - the file is its context`);
      const properties: Raw = {};
      for (const [key, v] of Object.entries(rest)) {
        if (key in ON_TARGET) fail(`node ${id}: ${key} is written on its target, as ${KEY.get(key as RelationType)}`);
        const relation = RELATION_OF.get(key);
        if (!relation) {
          properties[key] = v;
          continue;
        }
        const onTarget = ON_TARGET[relation] !== undefined;
        const rule = CONNECTION_RULES.find((r) => r.relation === relation)!;
        if (!(onTarget ? rule.targets : rule.sources).includes(type!)) {
          fail(`node ${id}: ${key} is not written on a ${type}`);
        }
        if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) fail(`node ${id}: ${key} must be a list of ids`);
        const ends = v as string[];
        if (new Set(ends).size !== ends.length) fail(`node ${id}: ${key} lists an id twice`);
        for (const other of ends) {
          const [source, target] = onTarget ? [other, id] : [id, other];
          edges.push({ id: edgeId(source, relation, target), source, target, relation });
        }
      }
      if (parameters !== undefined) {
        if (!isObject(parameters)) fail(`node ${id}: parameters must map names to values`);
        properties.parameters = Object.entries(parameters as Raw).map(([name, v]) => ({ name, value: v }));
      }
      nodes.push({
        id,
        type,
        label,
        ...(context !== undefined ? { context } : ctx !== undefined ? { context: ctx } : {}),
        ...(order !== undefined ? { order } : {}),
        properties,
      });
    }
  }
  return { nodes, edges };
}

/** Parse YAML the way the skill's validator does: YAML 1.2, so `on`, `no` and dates
 *  stay strings, and a key written twice is an error. */
export function readYaml(text: string, file: string): unknown {
  try {
    return parse(text, { version: "1.2", uniqueKeys: true });
  } catch (e) {
    throw new CompactError(`${file} is not valid YAML: ${(e as Error).message.split("\n")[0]}`);
  }
}

/** Write YAML with each list of ids, each transition and each relationship on one line. */
export function writeYaml(value: unknown): string {
  const doc = new Document(value, { version: "1.2" });
  visit(doc, {
    Seq(_, seq) {
      if (seq.items.every(isScalar)) seq.flow = true;
    },
    Pair(_, pair) {
      const key = isScalar(pair.key) ? pair.key.value : null;
      if ((key === "transitions" || key === "contextRelationships") && isSeq(pair.value)) {
        for (const item of pair.value.items) if (isMap(item)) item.flow = true;
      }
      if ((key === "meta" || key === "subdomain") && isMap(pair.value)) pair.value.flow = true;
    },
  });
  return doc.toString({ lineWidth: 0 });
}
