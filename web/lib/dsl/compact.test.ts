import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { edgeId, readYaml, writeYaml } from "./compact";
import { migrateToLatest } from "./migrate";
import { exportYAML, fromModel, importModel, parseModel } from "./serialize";
import type { Model } from "./schema";

const MODEL = {
  version: "6.0",
  meta: { name: "Payments", level: "design", createdAt: "2026-08-17T00:00:00Z" },
  contexts: [{ id: "pay", name: "Payment", order: 0, subdomain: { name: "Payment", type: "core" }, purpose: "Take money." }],
  contextRelationships: [],
  nodes: [
    { id: "pay-billing", type: "actor", label: "Billing", context: "pay", properties: {} },
    { id: "pay-c-void", type: "command", label: "Void Payment", context: "pay", properties: {} },
    { id: "pay-cons-voidable", type: "constraint", label: "Payment is open", context: "pay", properties: { rule: "state = OPEN" } },
    {
      id: "pay-ag-payment",
      type: "aggregate",
      label: "Payment",
      context: "pay",
      properties: {
        states: ["OPEN", "VOIDED", "on"],
        transitions: [
          { from: "OPEN", command: "pay-c-void", guard: ["pay-cons-voidable"], event: "pay-e-voided", to: "VOIDED" },
        ],
      },
    },
    { id: "pay-e-voided", type: "domainEvent", label: "Payment Voided", context: "pay", order: 0, properties: { pivotal: true } },
    {
      id: "pay-p-notify",
      type: "policy",
      label: "Notify Policy",
      context: "pay",
      properties: { execution: "automatic", parameters: [{ name: "delay", value: "3" }] },
    },
    { id: "pay-rm-status", type: "readModel", label: "Status View", context: "pay", properties: {} },
  ],
  edges: [
    { id: "x1", source: "pay-billing", target: "pay-c-void", relation: "issues" },
    { id: "x2", source: "pay-c-void", target: "pay-ag-payment", relation: "handledBy" },
    { id: "x3", source: "pay-c-void", target: "pay-cons-voidable", relation: "constrainedBy" },
    { id: "x4", source: "pay-ag-payment", target: "pay-e-voided", relation: "emits" },
    { id: "x5", source: "pay-e-voided", target: "pay-p-notify", relation: "triggers" },
    { id: "x6", source: "pay-e-voided", target: "pay-rm-status", relation: "updates" },
  ],
};

const model = (): Model => {
  const r = parseModel(MODEL);
  if (!r.ok) throw new Error(r.error);
  return r.model;
};

const toYaml = (m: Model): string => {
  const { nodes, edges, contexts, contextRelationships, level } = fromModel(m);
  return exportYAML(nodes, edges, contexts, { ...m.meta, level }, contextRelationships);
};

describe("DSL 6.0 compact YAML [decision-00022]", () => {
  it("round-trips a model, deriving each edge id from its ends [plan-00028-AC-1, AC-7]", () => {
    const back = importModel(toYaml(model()));
    if (!back.ok) throw new Error(back.error);
    const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
    expect([...back.model.nodes].sort(byId)).toEqual([...model().nodes].sort(byId));
    const withIds = model().edges.map((e) => ({ ...e, id: edgeId(e.source, e.relation, e.target) }));
    expect([...back.model.edges].sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      withIds.sort((a, b) => a.id.localeCompare(b.id)),
    );
  });

  it("groups nodes by type, flattens properties and writes triggers/updates on the target [AC-2]", () => {
    const text = toYaml(model());
    const doc = parse(text);
    expect(doc.edges).toBeUndefined();
    expect(doc.nodes).toBeUndefined();
    expect(doc.events["pay-e-voided"]).toEqual({ label: "Payment Voided", context: "pay", order: 0, pivotal: true });
    expect(doc.commands["pay-c-void"]).toMatchObject({ handledBy: ["pay-ag-payment"], constrainedBy: ["pay-cons-voidable"] });
    expect(doc.policies["pay-p-notify"]).toMatchObject({ parameters: { delay: "3" }, triggeredBy: ["pay-e-voided"] });
    expect(doc.readModels["pay-rm-status"].updatedBy).toEqual(["pay-e-voided"]);
    expect(doc.events["pay-e-voided"].triggers).toBeUndefined();
    expect(text).toContain("issues: [ pay-c-void ]");
    expect(text).toContain("- { from: OPEN, command: pay-c-void, guard: [ pay-cons-voidable ], event: pay-e-voided, to: VOIDED }");
    expect(text).toContain('version: "6.0"');
  });

  it.each([
    ["an unknown group", "widgets: { w: { label: W } }", 'unknown key "widgets"'],
    ["a group that is not a map", "events: [ a ]", "events must map ids to nodes"],
    ["a node that is not a map", "events: { e: Placed }", "node e must be a map"],
    ["an id in two groups", "events: { x: { label: X } }\ncommands: { x: { label: X } }", "node x appears in two groups"],
    ["a relation not written on that type", "events: { e: { label: E, produces: [ c ] } }", "node e: produces is not written on a domainEvent"],
    ["triggers on the source", "events: { e: { label: E, triggers: [ p ] } }", "node e: triggers is written on its target, as triggeredBy"],
    ["a relation that is not a list", "commands: { c: { label: C, produces: e } }", "node c: produces must be a list of ids"],
    ["an id listed twice", "commands: { c: { label: C, produces: [ e, e ] } }", "node c: produces lists an id twice"],
    ["parameters as a list", "policies: { p: { label: P, parameters: [ a ] } }", "node p: parameters must map names to values"],
  ])("refuses %s [AC-3]", (_, body, message) => {
    const r = importModel(`version: "6.0"\nmeta: { name: M, createdAt: "2026-01-01" }\n${body}\n`, "m.yaml");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(message);
  });

  it("reads YAML 1.2: on, no and dates stay strings, a duplicate key is an error [AC-9]", () => {
    expect(readYaml("a: on\nb: no\nc: 2026-01-01T00:00:00Z\nd: true", "x")).toEqual({
      a: "on",
      b: "no",
      c: "2026-01-01T00:00:00Z",
      d: true,
    });
    expect(() => readYaml("a: 1\na: 2", "x.yaml")).toThrow(/x\.yaml is not valid YAML/);
    expect(writeYaml({ s: ["on", "6.0", "true"] })).toBe('s: [ on, "6.0", "true" ]\n');
  });

  it("refuses YAML that is not a 6.0 model, and a 6.0 domain file on its own", () => {
    expect(importModel("version: '5.3'\nnodes: []")).toEqual({
      ok: false,
      error: "The file is neither JSON nor a DSL 6.0 YAML model.",
    });
    expect(importModel("- a\n- b").ok).toBe(false);
    const linked = importModel(
      'version: "6.0"\nmeta: { name: M, createdAt: x }\ncontexts: [ { id: a, name: A, order: 0, file: contexts/a.yaml } ]\n',
    );
    expect(linked.ok).toBe(false);
    if (!linked.ok) expect(linked.error).toContain("domain file of a split model");
  });

  it("still imports JSON, of 5.3 and older", () => {
    const old = { ...MODEL, version: "5.3", contexts: [{ ...MODEL.contexts[0] }] };
    const r = importModel(JSON.stringify(old));
    expect(r.ok && r.model.version).toBe("6.0");
  });

  it("points a 5.3 model's links at the YAML files a 6.0 save writes [plan-00028-AC-6]", () => {
    const contexts = [{ id: "a", file: "contexts/a.json", languageFile: "language/a.json" }, { id: "b" }];
    expect(migrateToLatest({ version: "5.3", contexts })).toEqual({
      version: "6.0",
      contexts: [{ id: "a", file: "contexts/a.yaml", languageFile: "language/a.yaml" }, { id: "b" }],
    });
    expect(migrateToLatest({ version: "5.3", contexts: "junk" })).toEqual({ version: "6.0", contexts: "junk" });
    expect(migrateToLatest({ version: "5.3", contexts: [{ id: "c", file: 3 }] })).toEqual({ version: "6.0", contexts: [{ id: "c", file: 3 }] });
  });
});
