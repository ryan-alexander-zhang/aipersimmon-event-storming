import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Context } from "@/lib/dsl/schema";
import type { ESEdge, ESNode } from "@/lib/store/types";
import { exportJSON, fromModel, importJSON, importModel, toModel } from "./serialize";

const META = { name: "Order flow", createdAt: "2026-07-20T00:00:00Z", level: "design" as const };
const CONTEXTS: Context[] = [{ id: "ord", name: "Ordering", order: 0 }];

function sampleCanvas(): { nodes: ESNode[]; edges: ESEdge[] } {
  const nodes: ESNode[] = [
    { id: "a1", type: "actor", position: { x: 0, y: 0 }, data: { label: "Customer", context: "ord" } },
    {
      id: "c1",
      type: "command",
      position: { x: 40, y: 0 },
      data: { label: "Place Order", context: "ord" },
    },
    {
      id: "e1",
      type: "domainEvent",
      position: { x: 80, y: 0 },
      data: { label: "Order Placed", context: "ord", order: 0, pivotal: true, description: "exists" },
    },
  ];
  const edges: ESEdge[] = [
    { id: "r1", source: "a1", target: "c1", data: { relation: "issues" }, label: "issues" },
  ];
  return { nodes, edges };
}

describe("serialize v2 (T2/RT1)", () => {
  it("round-trips canvas -> model -> canvas preserving context and order, dropping position", () => {
    const { nodes, edges } = sampleCanvas();
    const back = fromModel(toModel(nodes, edges, CONTEXTS, META));
    expect(back.contexts).toEqual(CONTEXTS);
    // data (context/order/label/props) preserved; position is a computed placeholder
    expect(back.nodes.map((n) => ({ id: n.id, type: n.type, data: n.data }))).toEqual(
      nodes.map((n) => ({ id: n.id, type: n.type, data: n.data })),
    );
    expect(back.nodes.every((n) => n.position.x === 0 && n.position.y === 0)).toBe(true);
  });

  it("round-trips hotspot state/kind/priority [us-00012-AC-1.1/2.1]", () => {
    const nodes: ESNode[] = [
      {
        id: "h1",
        type: "hotspot",
        position: { x: 0, y: 0 },
        data: { label: "reserve when?", state: "resolved", kind: "question", priority: "high" },
      },
    ];
    const back = fromModel(toModel(nodes, [], [], META));
    expect(back.nodes[0].data).toMatchObject({
      state: "resolved",
      kind: "question",
      priority: "high",
    });
  });

  it("round-trips a temporal Domain Event's clock marker [issue-00039]", () => {
    const nodes: ESNode[] = [
      {
        id: "e1",
        type: "domainEvent",
        position: { x: 0, y: 0 },
        data: { label: "Billing Month Ended", order: 0, temporal: true },
      },
    ];
    const back = fromModel(toModel(nodes, [], [], META));
    expect(back.nodes[0].data).toMatchObject({ temporal: true });
  });

  it("round-trips a Hotspot's resolution and when it was resolved [us-00033-AC-6.1]", () => {
    const nodes: ESNode[] = [
      {
        id: "h1",
        type: "hotspot",
        position: { x: 0, y: 0 },
        data: {
          label: "who owns stock?",
          description: "warehouse and ordering both claim it",
          state: "resolved",
          resolution: "warehouse owns it; ordering asks",
          resolvedAt: "2026-08-17T09:00:00.000Z",
        },
      },
    ];
    const back = fromModel(toModel(nodes, [], [], META));
    expect(back.nodes[0].data).toMatchObject({
      description: "warehouse and ordering both claim it",
      resolution: "warehouse owns it; ordering asks",
      resolvedAt: "2026-08-17T09:00:00.000Z",
    });
  });

  it("reads a Hotspot written before resolutions existed [us-00033-AC-6.2]", () => {
    const model = importJSON(
      JSON.stringify({
        version: "4.0",
        meta: META,
        contexts: [],
        contextRelationships: [],
        nodes: [{ id: "h1", type: "hotspot", label: "who owns stock?", properties: { state: "resolved" } }],
        edges: [],
      }),
    );
    expect(model.ok).toBe(true);
    if (!model.ok) return;
    const back = fromModel(model.model);
    expect(back.nodes[0].data.state).toBe("resolved");
    expect(back.nodes[0].data.resolution).toBeUndefined();
  });

  it("round-trips a Policy's rule fields and a Constraint's rule [us-00026-AC-4.1, us-00027-AC-2.1]", () => {
    const nodes: ESNode[] = [
      {
        id: "p1",
        type: "policy",
        position: { x: 0, y: 0 },
        data: {
          label: "Re-match on decline",
          condition: "retry count < 3",
          execution: "manual",
          parameters: [{ name: "retry", value: "3" }, { name: "radius", value: "2km" }],
        },
      },
      {
        id: "k1",
        type: "constraint",
        position: { x: 0, y: 0 },
        data: { label: "Credit limit", description: "credit check", rule: "total <= limit" },
      },
    ];
    const back = fromModel(toModel(nodes, [], [], META));
    expect(back.nodes[0].data).toMatchObject({
      condition: "retry count < 3",
      execution: "manual",
      parameters: [{ name: "retry", value: "3" }, { name: "radius", value: "2km" }],
    });
    expect(back.nodes[1].data).toMatchObject({ description: "credit check", rule: "total <= limit" });
    const out = JSON.parse(exportJSON(nodes, [], [], META));
    expect(out.nodes[0].properties.execution).toBe("manual");
  });

  it("round-trips an alternative set, across both member types [us-00035-AC-3.1/2.1]", () => {
    const nodes: ESNode[] = [
      {
        id: "e1",
        type: "domainEvent",
        position: { x: 0, y: 0 },
        data: { label: "Payment Captured", order: 0, alternativeSet: "charge-outcome" },
      },
      {
        id: "e2",
        type: "domainEvent",
        position: { x: 0, y: 0 },
        data: { label: "Payment Failed", order: 0, alternativeSet: "charge-outcome" },
      },
      // a mixed set is legal: the customer confirms, or the hold expires
      {
        id: "c1",
        type: "command",
        position: { x: 0, y: 0 },
        data: { label: "Confirm Booking", alternativeSet: "hold-outcome" },
      },
      {
        id: "e3",
        type: "domainEvent",
        position: { x: 0, y: 0 },
        data: { label: "Hold Expired", order: 1, alternativeSet: "hold-outcome" },
      },
    ];
    const back = fromModel(toModel(nodes, [], [], META));
    expect(back.nodes.map((n) => n.data.alternativeSet)).toEqual([
      "charge-outcome",
      "charge-outcome",
      "hold-outcome",
      "hold-outcome",
    ]);
    const out = JSON.parse(exportJSON(nodes, [], [], META));
    expect(out.nodes[0].properties.alternativeSet).toBe("charge-outcome");
  });

  it("omits absent rule fields on export [us-00026-AC-4.1]", () => {
    const nodes: ESNode[] = [
      { id: "p1", type: "policy", position: { x: 0, y: 0 }, data: { label: "P" } },
    ];
    const out = JSON.parse(exportJSON(nodes, [], [], META));
    expect(out.nodes[0].properties.condition).toBeUndefined();
    expect(out.nodes[0].properties.execution).toBeUndefined();
    expect(out.nodes[0].properties.parameters).toBeUndefined();
    expect(out.nodes[0].properties.rule).toBeUndefined();
    // an element in no set says nothing about alternatives (us-00035-FR-4)
    expect(out.nodes[0].properties.alternativeSet).toBeUndefined();
  });

  it("imports a pre-spec v4.0 file without the rule fields unchanged [spec-00011-XAC-1.1]", () => {
    const model = {
      version: "4.0",
      meta: { name: "old", level: "design", createdAt: "2026-01-01T00:00:00Z" },
      contexts: [],
      nodes: [
        { id: "p1", type: "policy", label: "P", properties: {} },
        { id: "k1", type: "constraint", label: "K", properties: {} },
      ],
      edges: [],
    };
    const result = importJSON(JSON.stringify(model));
    expect(result.ok).toBe(true);
    if (result.ok) {
      const back = fromModel(result.model);
      expect(back.nodes[0].data.condition).toBeUndefined();
      expect(back.nodes[0].data.execution).toBeUndefined();
      expect(back.nodes[0].data.alternativeSet).toBeUndefined(); // us-00035-AC-3.2
      expect(back.nodes[1].data.rule).toBeUndefined();
    }
  });

  it("imports a pre-spec v2.0 file without the new fields [spec-00003-XAC-1.1]", () => {
    const model = {
      version: "2.0",
      meta: { name: "old", level: "design", createdAt: "2026-01-01T00:00:00Z" },
      contexts: [],
      nodes: [{ id: "h1", type: "hotspot", label: "old", properties: {} }],
      edges: [],
    };
    const result = importJSON(JSON.stringify(model));
    expect(result.ok).toBe(true);
    if (result.ok) {
      const back = fromModel(result.model);
      expect(back.nodes[0].data.state).toBeUndefined(); // absent = open, resolved at read time
    }
  });

  it("migrates a v2 per-context doc to one global order, preserving concurrency [spec-00009-XAC-1.1]", () => {
    const v2 = JSON.stringify({
      version: "2.0",
      meta: { name: "old", level: "design", createdAt: "t" },
      contexts: [
        { id: "ord", name: "Ordering", order: 0 },
        { id: "pay", name: "Payment", order: 1 },
      ],
      nodes: [
        { id: "A", type: "domainEvent", label: "A", context: "ord", order: 0, properties: {} },
        { id: "A2", type: "domainEvent", label: "A2", context: "ord", order: 0, properties: {} },
        { id: "C", type: "domainEvent", label: "C", context: "ord", order: 1, properties: {} },
        { id: "B", type: "domainEvent", label: "B", context: "pay", order: 0, properties: {} },
      ],
      edges: [],
    });
    const result = importJSON(v2);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.model.version).toBe("6.0");
      const o = Object.fromEntries(result.model.nodes.map((n) => [n.id, n.order]));
      // dense-rank by (context.order, per-context order): {A, A2} concurrent → 0,
      // C → 1, then Payment's B → 2 (block-sequential, design-00005 §2).
      expect(o.A).toBe(0);
      expect(o.A2).toBe(0);
      expect(o.C).toBe(1);
      expect(o.B).toBe(2);
    }
  });

  it("export omits position and includes contexts + order + level [us-00004]", () => {
    const { nodes, edges } = sampleCanvas();
    const out = JSON.parse(exportJSON(nodes, edges, CONTEXTS, META));
    expect(out.version).toBe("6.0");
    expect(out.contexts).toEqual(CONTEXTS);
    expect(out.meta.level).toBe("design");
    expect(out.nodes[0].position).toBeUndefined();
    expect(out.nodes[2].order).toBe(0);
  });

  it("import round-trips a v2 export equal to the model [us-00004-AC-3.1]", () => {
    const { nodes, edges } = sampleCanvas();
    const model = toModel(nodes, edges, CONTEXTS, META);
    const result = importJSON(exportJSON(nodes, edges, CONTEXTS, META));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.model).toEqual(model);
  });

  it("round-trips a node with no context (global participant)", () => {
    const global: ESNode[] = [
      { id: "g", type: "actor", position: { x: 0, y: 0 }, data: { label: "Global" } },
    ];
    const back = fromModel(toModel(global, [], [], META));
    expect(back.nodes[0].data.context).toBeUndefined();
    const out = JSON.parse(exportJSON(global, [], [], META));
    expect(out.nodes[0].context).toBeUndefined();
  });

  it("migrates a v1 document on import (drops position, default context)", () => {
    const v1 = JSON.stringify({
      version: "1.0",
      meta: { name: "old", level: "process", createdAt: "t" },
      nodes: [
        { id: "e1", type: "domainEvent", label: "E1", position: { x: 200, y: 0 }, properties: {} },
        { id: "e2", type: "domainEvent", label: "E0", position: { x: 10, y: 0 }, properties: {} },
      ],
      edges: [],
    });
    const result = importJSON(v1);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.model.version).toBe("6.0"); // chained v1 → v2 → v3 → v4 → v5 → v5.1 → v5.2 → v5.3 → v6.0
      expect(result.model.contexts).toEqual([
        { id: "default", name: "Default", order: 0, subdomain: { name: "Default" } },
      ]);
      const byId = Object.fromEntries(result.model.nodes.map((n) => [n.id, n]));
      expect(byId.e1.context).toBe("default");
      // order derived from v1 x: e2 (x=10) before e1 (x=200)
      expect(byId.e2.order).toBe(0);
      expect(byId.e1.order).toBe(1);
    }
  });

  it("migrates a v1 doc with a non-event node and missing arrays", () => {
    const v1 = JSON.stringify({
      version: "1.0",
      meta: { name: "x", level: "process", createdAt: "t" },
      nodes: [{ id: "c1", type: "command", label: "C" }], // no position, no edges key
    });
    const result = importJSON(v1);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.model.nodes[0].context).toBe("default");
      expect(result.model.nodes[0].order).toBeUndefined(); // non-event carries no order
      expect(result.model.edges).toEqual([]);
    }
  });

  it("round-trips a context's subdomain [us-00019-AC-3.1, decision-00016]", () => {
    const classified: Context[] = [
      { id: "ord", name: "Ordering", order: 0, subdomain: { name: "Sales", type: "core" } },
    ];
    const back = fromModel(toModel([], [], classified, META));
    expect(back.contexts).toEqual(classified);
    const out = JSON.parse(exportJSON([], [], classified, META));
    expect(out.contexts[0].subdomain).toEqual({ name: "Sales", type: "core" });
  });

  it("imports a v4.0 file, moving classification into a subdomain named after its context [decision-00016]", () => {
    const v4 = JSON.stringify({
      version: "4.0",
      meta: { name: "old", level: "design", createdAt: "t" },
      contexts: [
        { id: "ord", name: "Ordering", order: 0, classification: "core", bigBallOfMud: true },
        { id: "pay", name: "Payment", order: 1 },
      ],
      nodes: [],
      edges: [],
    });
    const result = importJSON(v4);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.model.version).toBe("6.0");
      expect(result.model.contexts).toEqual([
        { id: "ord", name: "Ordering", order: 0, bigBallOfMud: true, subdomain: { name: "Ordering", type: "core" } },
        { id: "pay", name: "Payment", order: 1, subdomain: { name: "Payment" } },
      ]);
    }
  });

  it("exports one file with no context links, which imports as a single file [plan-00024-AC-11]", () => {
    const linked: Context[] = [{ id: "ord", name: "Ordering", order: 0, file: "contexts/ord.json" }];
    const json = exportJSON([], [], linked, META);
    expect(JSON.parse(json).contexts[0]).not.toHaveProperty("file");
    expect(importJSON(json).ok).toBe(true);
  });

  // Required written text has content, not just length: the validator strips it, so
  // the schema must reject a blank one too (issue-00041). One case per field.
  it.each([
    ["a blank purpose", { purpose: "   " }],
    ["a blank term", { language: [{ term: "  ", meaning: "m" }] }],
    ["a blank meaning", { language: [{ term: "Order", meaning: " \t" }] }],
    ["a blank avoided word", { language: [{ term: "Order", meaning: "m", avoid: [" "] }] }],
    ["a blank subdomain name", { subdomain: { name: "  " } }],
  ])("rejects %s, as the validator does [issue-00041]", (_, ctx) => {
    const bad = JSON.stringify({
      version: "5.2",
      meta: { name: "m", level: "design", createdAt: "t" },
      contexts: [{ id: "ord", name: "Ordering", order: 0, ...ctx }],
      nodes: [],
      edges: [],
    });
    expect(importJSON(bad).ok).toBe(false);
  });

  it("rejects a subdomain with an empty name [decision-00016]", () => {
    const bad = JSON.stringify({
      version: "5.0",
      meta: { name: "m", level: "design", createdAt: "t" },
      contexts: [{ id: "ord", name: "Ordering", order: 0, subdomain: { name: "" } }],
      nodes: [],
      edges: [],
    });
    expect(importJSON(bad).ok).toBe(false);
  });

  describe("a context's purpose and language [decision-00018, plan-00025-AC-1, AC-2]", () => {
    const withContext = (ctx: Record<string, unknown>, version = "5.2") =>
      JSON.stringify({
        version,
        meta: { name: "m", level: "design", createdAt: "t" },
        contexts: [{ id: "ord", name: "Ordering", order: 0, ...ctx }],
        nodes: [],
        edges: [],
      });
    const LANG = [
      { term: "Order", meaning: "A confirmed basket." },
      { term: "Basket", meaning: "Items not yet committed." },
    ];

    it("keeps both through import and export", () => {
      const r = importJSON(withContext({ purpose: "Take orders.", language: LANG }));
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.model.contexts[0]).toMatchObject({ purpose: "Take orders.", language: LANG });
      const back = importJSON(exportJSON([], [], r.model.contexts, r.model.meta));
      expect(back.ok && back.model.contexts[0]).toMatchObject({ purpose: "Take orders.", language: LANG });
    });

    it.each([
      ["an empty purpose", { purpose: "" }],
      ["an empty term", { language: [{ term: "", meaning: "x" }] }],
      ["an empty meaning", { language: [{ term: "Order", meaning: "" }] }],
      ["a term twice, in any case", { language: [...LANG, { term: "order", meaning: "again" }] }],
    ])("rejects %s", (_, ctx) => {
      expect(importJSON(withContext(ctx)).ok).toBe(false);
    });

    it("migrates a 5.0 file by its version alone", () => {
      const r = importJSON(withContext({ subdomain: { name: "Ordering" } }, "5.0"));
      expect(r.ok && r.model).toMatchObject({
        version: "6.0",
        contexts: [{ id: "ord", name: "Ordering", order: 0, subdomain: { name: "Ordering" } }],
      });
    });
  });

  describe("avoided words and a context's level [decision-00019, plan-00026-AC-1, AC-2, AC-6]", () => {
    const model = (ctx: Record<string, unknown>, level = "design", version = "5.2") =>
      JSON.stringify({
        version,
        meta: { name: "m", level, createdAt: "t" },
        contexts: [{ id: "ord", name: "Ordering", order: 0, ...ctx }],
        nodes: [],
        edges: [],
      });
    const PROXY = { term: "Proxy", meaning: "An endpoint minted from a Pool.", avoid: ["gateway", "reverse proxy"] };

    it("keeps avoided words and the level through import and export", () => {
      const r = importJSON(model({ language: [PROXY], level: "process" }));
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.model.contexts[0]).toMatchObject({ language: [PROXY], level: "process" });
      const back = importJSON(exportJSON([], [], r.model.contexts, r.model.meta));
      expect(back.ok && back.model.contexts[0]).toMatchObject({ language: [PROXY], level: "process" });
    });

    it.each([
      ["an empty avoided word", { language: [{ ...PROXY, avoid: [""] }] }],
      ["a blank avoided word", { language: [{ ...PROXY, avoid: ["   "] }] }],
      ["a word avoided twice, in any case", { language: [{ ...PROXY, avoid: ["gateway", "Gateway"] }] }],
      [
        "an avoided word that is a term of the same context",
        { language: [PROXY, { term: "Gateway", meaning: "The ingress." }] },
      ],
    ])("rejects %s", (_, ctx) => {
      expect(importJSON(model(ctx)).ok).toBe(false);
    });

    it("keeps a context above the model's level - the model's level caps it, it is not an error", () => {
      const r = importJSON(model({ level: "design" }, "process"));
      expect(r.ok && r.model.contexts[0].level).toBe("design");
    });

    it("migrates a 5.1 file by its version alone", () => {
      const r = importJSON(model({ purpose: "p" }, "design", "5.1"));
      expect(r.ok && r.model).toMatchObject({ version: "6.0", contexts: [{ id: "ord", purpose: "p" }] });
    });
  });

  it("imports a pre-strategic v3.0 file as an untyped v5 model [us-00019-AC-4.1, spec-00004-XAC-1.1]", () => {
    const v3 = JSON.stringify({
      version: "3.0",
      meta: { name: "old", level: "design", createdAt: "t" },
      contexts: [{ id: "ord", name: "Ordering", order: 0 }],
      nodes: [{ id: "e1", type: "domainEvent", label: "E1", context: "ord", order: 0, properties: {} }],
      edges: [],
    });
    const result = importJSON(v3);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.model.version).toBe("6.0"); // v3 → v4 → v5 → v5.1 → v5.2 → v5.3 → v6.0
      expect(result.model.contexts[0].subdomain).toEqual({ name: "Ordering" }); // untyped
    }
  });

  it("round-trips context relationships [us-00020-AC-6.1]", () => {
    const rels = [{ id: "cr1", source: "ord", target: "pay", type: "conformist" as const }];
    const model = toModel([], [], CONTEXTS, META, rels);
    expect(model.contextRelationships).toEqual(rels);
    const back = fromModel(model);
    expect(back.contextRelationships).toEqual(rels);
    const reimported = importJSON(exportJSON([], [], CONTEXTS, META, rels));
    expect(reimported.ok).toBe(true);
    if (reimported.ok) expect(reimported.model.contextRelationships).toEqual(rels);
  });

  it("passes through non-object input for the schema to reject", () => {
    expect(importJSON("null").ok).toBe(false);
  });

  it("rejects malformed JSON [spec-00001-XFR-2]", () => {
    const r = importJSON("{ not json ]");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/not valid JSON/i);
  });

  it("reports a root error when JSON is not a model object", () => {
    const r = importJSON("42");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/\(root\)/);
  });

  it("rejects an unknown DSL version [spec-00001-XFR-3]", () => {
    const r = importJSON(
      JSON.stringify({ version: "9.9", meta: { name: "x", level: "process", createdAt: "t" }, nodes: [], edges: [] }),
    );
    expect(r.ok).toBe(false);
  });
});

describe("a split model's domain file on its own [issue-00042]", () => {
  it("is refused, naming its linked files and the folder import", () => {
    const domain = readFileSync(path.join(__dirname, "../../../examples/ride-hailing/domain.yaml"), "utf8");
    const r = importModel(domain);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toBe(
      "This is the domain file of a split model - its contexts live in contexts/ord.yaml, contexts/dsp.yaml, contexts/trp.yaml, contexts/bil.yaml. Use Import a model folder… and pick the folder that holds it.",
    );
  });
});
