// Forward-migrate an older DSL document to the current version so old files
// still import. Unknown/newer versions are returned untouched for the schema to
// accept or reject.

const DEFAULT_CONTEXT = { id: "default", name: "Default", order: 0 };

function migrateV1toV2(v1: Record<string, unknown>): unknown {
  const rawNodes = Array.isArray(v1.nodes) ? (v1.nodes as Record<string, unknown>[]) : [];

  // Domain Events carry the timeline order; derive it from their v1 x position.
  const events = rawNodes
    .filter((n) => n.type === "domainEvent")
    .map((n) => ({ id: n.id, x: readX(n) }))
    .sort((a, b) => a.x - b.x);
  const eventOrder = new Map(events.map((e, i) => [e.id, i]));

  const nodes = rawNodes.map((n) => {
    const base: Record<string, unknown> = {
      id: n.id,
      type: n.type,
      label: n.label,
      context: DEFAULT_CONTEXT.id,
      properties: n.properties ?? {},
    };
    if (n.type === "domainEvent") base.order = eventOrder.get(n.id) ?? 0;
    return base;
  });

  return {
    version: "2.0",
    meta: v1.meta,
    contexts: [DEFAULT_CONTEXT],
    nodes,
    edges: Array.isArray(v1.edges) ? v1.edges : [],
  };
}

function readX(n: Record<string, unknown>): number {
  const p = n.position as { x?: number } | undefined;
  return typeof p?.x === "number" ? p.x : 0;
}

// v2 → v3: per-context `order` becomes a single global `order` (decision-00005).
// Sort events by their current visible sequence (context.order, per-context
// order), then dense-rank into a global order — events that were concurrent
// within a context (same context + order) keep an equal global order
// (design-00005 §2). Contexts stay as attributes; nothing is lost.
function migrateV2toV3(v2: Record<string, unknown>): unknown {
  const nodes = Array.isArray(v2.nodes) ? (v2.nodes as Record<string, unknown>[]) : [];
  const contexts = Array.isArray(v2.contexts) ? (v2.contexts as Record<string, unknown>[]) : [];
  const ctxOrder = new Map(contexts.map((c) => [c.id as string, (c.order as number) ?? 0]));
  const events = nodes
    .filter((n) => n.type === "domainEvent")
    .map((n) => ({
      id: n.id as string,
      c: ctxOrder.get(n.context as string) ?? 0,
      o: (n.order as number) ?? 0,
    }))
    .sort((a, b) => a.c - b.c || a.o - b.o);
  const rank = new Map<string, number>();
  let r = -1;
  let prev = "";
  for (const e of events) {
    const key = `${e.c}:${e.o}`;
    if (key !== prev) {
      r++;
      prev = key;
    }
    rank.set(e.id, r);
  }
  const migrated = nodes.map((n) =>
    n.type === "domainEvent" ? { ...n, order: rank.get(n.id as string) ?? 0 } : n,
  );
  return { ...v2, version: "3.0", nodes: migrated };
}

// v3 → v4: strategic layer (spec-00004). classification (on contexts) and
// contextRelationships (top-level) are additive and optional/defaulted, so the
// migration is a pure version bump — old files load unclassified with no
// relationships.
function migrateV3toV4(v3: Record<string, unknown>): unknown {
  return { ...v3, version: "4.0" };
}

// v4 → v5: a context realises one named Subdomain (decision-00016).
// `classification` moves into `subdomain.type`; the name defaults to the context's.
function migrateV4toV5(v4: Record<string, unknown>): unknown {
  const contexts = Array.isArray(v4.contexts) ? (v4.contexts as Record<string, unknown>[]) : [];
  return {
    ...v4,
    version: "5.0",
    contexts: contexts.map(({ classification, ...c }) => ({
      ...c,
      subdomain: classification === undefined ? { name: c.name } : { name: c.name, type: classification },
    })),
  };
}

// v5.0 → v5.1: contexts gain optional `purpose` and `language` (decision-00018).
function migrateV5toV51(v5: Record<string, unknown>): unknown {
  return { ...v5, version: "5.1" };
}

// v5.1 → v5.2: terms gain `avoid`, contexts gain `level` (decision-00019).
function migrateV51toV52(v51: Record<string, unknown>): unknown {
  return { ...v51, version: "5.2" };
}

/** Migrate any supported older document to the latest shape (chained). */
export function migrateToLatest(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  let r = raw as Record<string, unknown>;
  if (r.version === "1.0") r = migrateV1toV2(r) as Record<string, unknown>;
  if (r.version === "2.0") r = migrateV2toV3(r) as Record<string, unknown>;
  if (r.version === "3.0") r = migrateV3toV4(r) as Record<string, unknown>;
  if (r.version === "4.0") r = migrateV4toV5(r) as Record<string, unknown>;
  if (r.version === "5.0") r = migrateV5toV51(r) as Record<string, unknown>;
  if (r.version === "5.1") r = migrateV51toV52(r) as Record<string, unknown>;
  if (r.version === "5.2") r = { ...r, version: "5.3" };
  if (r.version === "5.3") r = migrateV53toV6(r) as Record<string, unknown>;
  return r;
}

// v5.3 → v6.0: the file format becomes compact YAML; the in-memory shape is unchanged
// (decision-00022). A 5.3 context's JSON links name the YAML files a 6.0 save writes.
function migrateV53toV6(v53: Record<string, unknown>): unknown {
  const yaml = (f: unknown) => (typeof f === "string" ? f.replace(/\.json$/, ".yaml") : f);
  const contexts = Array.isArray(v53.contexts) ? (v53.contexts as Record<string, unknown>[]) : v53.contexts;
  return {
    ...v53,
    version: "6.0",
    contexts: Array.isArray(contexts)
      ? contexts.map((c) => {
          const out = { ...c };
          if ("file" in c) out.file = yaml(c.file);
          if ("languageFile" in c) out.languageFile = yaml(c.languageFile);
          return out;
        })
      : contexts,
  };
}
