import { describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import type { Model } from "./schema";
import { exportJSON, fromModel, importJSON, parseModel } from "./serialize";
import { DOMAIN_FILE, defaultLink, linkAll, linkProblem, mergeFiles, splitModel } from "./split";

const META = { name: "m", level: "design" as const, createdAt: "t" };
const ev = (id: string, context?: string) => ({
  id,
  type: "domainEvent",
  label: id,
  ...(context && { context }),
  order: 0,
  properties: {},
});
const cmd = (id: string, context?: string) => ({ id, type: "command", label: id, ...(context && { context }), properties: {} });
const produces = (id: string, source: string, target: string) => ({ id, source, target, relation: "produces" });

// Ordering and Payment linked, Shipping inline, one Ungrouped event; one edge inside
// each linked context, one crossing them, one inside the inline context.
const MODEL = {
  version: "5.0",
  meta: META,
  contexts: [
    {
      id: "ord",
      name: "Ordering",
      order: 0,
      subdomain: { name: "Ordering", type: "core" },
      purpose: "Take orders.",
      language: [{ term: "Order", meaning: "A committed basket.", avoid: ["basket"] }],
      level: "process",
      file: "contexts/ord.json",
    },
    { id: "pay", name: "Payment", order: 1, subdomain: { name: "Payment", type: "generic" }, file: "contexts/pay.json" },
    { id: "shp", name: "Shipping", order: 2, subdomain: { name: "Shipping", type: "supporting" } },
  ],
  contextRelationships: [{ id: "r1", source: "ord", target: "pay", type: "customerSupplier" }],
  nodes: [
    cmd("c1", "ord"),
    ev("e1", "ord"),
    cmd("c2", "pay"),
    ev("e2", "pay"),
    cmd("c3", "shp"),
    ev("e3", "shp"),
    ev("loose"),
  ],
  edges: [produces("x1", "c1", "e1"), produces("x2", "c2", "e2"), produces("x3", "c1", "e2"), produces("x4", "c3", "e3")],
};

const model = (): Model => {
  const r = parseModel(MODEL); // a model in memory keeps its links; importJSON refuses them (issue-00042)
  if (!r.ok) throw new Error(r.error);
  return r.model;
};

// A 5.3 folder as the editor wrote it before 6.0 (decision-00017): an edge lives where
// both its ends live. The reader for it stays, so old folders keep opening.
function legacySplit(model6: Model): Record<string, string> {
  // in memory a 5.3 link already names its 6.0 file; on a 5.3 disk it was .json
  const json = (f?: string) => f?.replace(/\.yaml$/, ".json");
  const m = { ...model6, contexts: model6.contexts.map((c) => ({ ...c, file: json(c.file), languageFile: json(c.languageFile) })) };
  const linked = new Set(m.contexts.filter((c) => c.file).map((c) => c.id));
  const ctxOf = new Map(m.nodes.map((n) => [n.id, n.context]));
  const homeOf = (id: string) => {
    const ctx = ctxOf.get(id);
    return ctx !== undefined && linked.has(ctx) ? ctx : null;
  };
  const edgeHome = (e: Model["edges"][number]) => {
    const h = homeOf(e.source);
    return h !== null && h === homeOf(e.target) ? h : null;
  };
  const out: Record<string, string> = {
    "domain.json": JSON.stringify({
      ...m,
      version: "5.3",
      contexts: m.contexts.map((c) => (c.languageFile ? { ...c, language: undefined } : c)),
      nodes: m.nodes.filter((n) => homeOf(n.id) === null),
      edges: m.edges.filter((e) => edgeHome(e) === null),
    }),
  };
  for (const c of m.contexts) {
    if (c.languageFile) out[c.languageFile] = JSON.stringify({ context: c.id, language: c.language });
    if (!c.file) continue;
    out[c.file] = JSON.stringify({
      context: c.id,
      nodes: m.nodes.filter((n) => n.context === c.id).map((n) => ({ ...n, context: undefined })),
      edges: m.edges.filter((e) => edgeHome(e) === c.id),
    });
  }
  return out;
}

const files = () => legacySplit(model());
const merge = (f: Record<string, string>) => mergeFiles(f["domain.json"], f);
const edit = (f: Record<string, string>, path: string, change: (v: Record<string, unknown>) => void) => {
  const v = JSON.parse(f[path]);
  change(v);
  return { ...f, [path]: JSON.stringify(v) };
};
const error = (f: Record<string, string>) => {
  const r = merge(f);
  expect(r.ok).toBe(false);
  return r.ok ? "" : r.error;
};

describe("mergeFiles on a 5.3 folder [decision-00017]", () => {
  it("reads a domain file with no links exactly as a single-file import [AC-1]", () => {
    const single = JSON.stringify({ ...MODEL, contexts: MODEL.contexts.map((c) => ({ ...c, file: undefined })) });
    expect(mergeFiles(single, {})).toEqual(importJSON(single));
  });

  it("merges a 5.3 folder back unchanged, its links now naming 6.0 files [AC-2, AC-3, plan-00028-AC-6]", () => {
    const back = merge(files());
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    const byId = <T extends { id: string }>(xs: T[]) => [...xs].sort((a, b) => a.id.localeCompare(b.id));
    expect(byId(back.model.nodes)).toEqual(byId(model().nodes));
    expect(byId(back.model.edges)).toEqual(byId(model().edges));
    expect(back.model.contexts.map((c) => c.file)).toEqual(["contexts/ord.yaml", "contexts/pay.yaml", undefined]);
  });

  it("refuses a node that names its context inside a context file [AC-4]", () => {
    const f = edit(files(), "contexts/ord.json", (v) => {
      (v.nodes as Record<string, unknown>[])[0].context = "ord";
    });
    expect(error(f)).toBe("contexts/ord.json: node c1 carries context - the file is its context");
  });

  it("refuses a domain-file node naming a linked context [AC-4]", () => {
    const f = edit(files(), "domain.json", (v) => {
      (v.nodes as unknown[]).push(ev("stray", "pay"));
    });
    expect(error(f)).toContain("node stray names context pay, whose elements live in contexts/pay.json");
  });

  it.each([
    ["/abs/ord.json", "must be a relative path"],
    ["C:/x.json", "must be a relative path"],
    ["contexts\\ord.json", "must be a relative path"],
    ["../ord.json", "must stay inside the model's folder"],
    ["contexts//ord.json", "must stay inside the model's folder"],
    ["contexts/ord.yaml", "must be a .json file"],
    ["domain.json", "cannot be the domain file"],
  ])("refuses the link %s [AC-5]", (link, problem) => {
    expect(linkProblem(link, true)).toBe(problem);
    const f = edit(files(), "domain.json", (v) => {
      (v.contexts as Record<string, unknown>[])[0].file = link;
    });
    expect(error(f)).toBe(`context ord: file "${link}" ${problem}`);
  });

  it("refuses a link that is not a string, shared, or missing [AC-5]", () => {
    const notPath = edit(files(), "domain.json", (v) => {
      (v.contexts as Record<string, unknown>[])[0].file = 3;
    });
    expect(error(notPath)).toBe("context ord: file must be a path");
    const shared = edit(files(), "domain.json", (v) => {
      (v.contexts as Record<string, unknown>[])[1].file = "contexts/ord.json";
    });
    expect(error(shared)).toBe('contexts ord and pay both link "contexts/ord.json" - one file each');
    const missing = files();
    delete missing["contexts/pay.json"];
    expect(error(missing)).toBe('context pay: linked file "contexts/pay.json" is missing');
  });

  it("refuses an id used in two files [AC-6]", () => {
    const node = edit(files(), "contexts/pay.json", (v) => {
      (v.nodes as Record<string, unknown>[])[0].id = "c1";
    });
    expect(error(node)).toBe("id c1 is used in both contexts/ord.json and contexts/pay.json");
    const edge = edit(files(), "domain.json", (v) => {
      (v.edges as Record<string, unknown>[])[0].id = "x1";
    });
    expect(error(edge)).toBe("id x1 is used in both domain.json and contexts/ord.json");
  });

  it("refuses an edge filed in the wrong place [AC-3]", () => {
    const inDomain = edit(files(), "domain.json", (v) => {
      (v.edges as unknown[]).push(produces("x9", "c2", "e2"));
    });
    expect(error(inDomain)).toBe("domain.json: edge x9 joins two elements of pay - it belongs in contexts/pay.json");
    const leaving = edit(files(), "contexts/ord.json", (v) => {
      (v.edges as unknown[]).push(produces("x9", "c1", "e3"));
    });
    expect(error(leaving)).toBe("contexts/ord.json: edge x9 leaves context ord - it belongs in domain.json");
  });

  it("refuses unreadable or mislabelled context files", () => {
    expect(error({ ...files(), "contexts/ord.json": "{" })).toBe("contexts/ord.json is not valid JSON.");
    expect(error({ ...files(), "contexts/ord.json": "[]" })).toBe(
      'contexts/ord.json: must be { "context", "nodes", "edges" }',
    );
    const wrong = edit(files(), "contexts/ord.json", (v) => {
      v.context = "pay";
    });
    expect(error(wrong)).toBe('contexts/ord.json: says context "pay", but context ord links it');
  });

  it("reports an unreadable domain file the way an import does", () => {
    // not JSON, so read as a 6.0 domain file
    expect(mergeFiles("{", {})).toMatchObject({ ok: false, error: expect.stringMatching(/^domain\.yaml is not valid YAML/) });
    expect(mergeFiles("[]", {}).ok).toBe(false);
  });

  it("validates the merged model with the schema", () => {
    const f = edit(files(), "contexts/ord.json", (v) => {
      (v.nodes as Record<string, unknown>[])[0].type = "nonsense";
    });
    expect(error(f)).toMatch(/^Invalid model at nodes\.\d+\.type/);
  });

  it("refuses a context id reused as another context's or a node's id [AC-6]", () => {
    const ctx = edit(files(), "domain.json", (v) => {
      (v.contexts as Record<string, unknown>[])[2].id = "ord";
    });
    expect(error(ctx)).toBe("id ord is used in both domain.json and domain.json");
    const node = edit(files(), "contexts/ord.json", (v) => {
      (v.nodes as Record<string, unknown>[])[0].id = "pay";
    });
    expect(error(node)).toBe("id pay is used in both domain.json and contexts/ord.json");
  });

  it("never gives two contexts the same default file [AC-9]", () => {
    const ctxs = [
      { id: "a b", name: "A", order: 0 },
      { id: "a-b", name: "B", order: 1 },
      { id: "x", name: "X", order: 2, file: "contexts/a-b-2.yaml" },
    ];
    expect(linkAll(ctxs).map((c) => c.file)).toEqual(["contexts/a-b.yaml", "contexts/a-b-3.yaml", "contexts/a-b-2.yaml"]);
  });

  it("links every context that has no file, keeping existing links [AC-9]", () => {
    expect(defaultLink("a b/c")).toBe("contexts/a-b-c.yaml");
    expect(linkAll(model().contexts).map((c) => c.file)).toEqual([
      "contexts/ord.yaml",
      "contexts/pay.yaml",
      "contexts/shp.yaml",
    ]);
  });
});

describe("a context's own language file in a 5.3 folder", () => {
  const file = "language/ord.json";
  const linked = () => {
    const m = model();
    m.contexts = m.contexts.map((c) => (c.id === "ord" ? { ...c, languageFile: file } : c));
    return legacySplit(m);
  };

  it("keeps terms and avoid words through a folder round trip", () => {
    const f = linked();
    const owner = JSON.parse(f["domain.json"]).contexts[0];
    expect(owner.language).toBeUndefined();
    expect(owner.languageFile).toBe(file);
    expect(JSON.parse(f[file])).toEqual({ context: "ord", language: MODEL.contexts[0].language });
    const result = merge(f);
    expect(result.ok && result.model.contexts[0].language).toEqual(MODEL.contexts[0].language);
    if (!result.ok) throw new Error(result.error);
    const { nodes, edges, contexts, contextRelationships } = fromModel(result.model);
    const flat = exportJSON(nodes, edges, contexts, result.model.meta, contextRelationships);
    expect(flat).not.toContain("languageFile");
    const restored = importJSON(flat);
    expect(restored.ok && restored.model.contexts[0].language).toEqual(MODEL.contexts[0].language);
  });

  it("refuses links in a single file and checks every source of language", () => {
    const f = linked();
    const d = JSON.parse(f["domain.json"]);
    const c = d.contexts[0];
    expect(importJSON(JSON.stringify({ ...d, contexts: [{ ...c, file: undefined }] })).ok).toBe(false);
    for (const overrides of [{ language: [] }, { languageFile: "../bad.json" },
      { languageFile: "missing.json" }, { languageFile: c.file }]) {
      const root = { ...d, contexts: [{ ...c, ...overrides }, ...d.contexts.slice(1)] };
      expect(mergeFiles(JSON.stringify(root), f).ok).toBe(false);
    }
    for (const part of [{ context: "pay", language: [] }, { context: "ord" },
      { context: "ord", language: [{ term: "Order", meaning: "a", avoid: ["Order"] }] }]) {
      expect(merge({ ...f, [file]: JSON.stringify(part) }).ok).toBe(false);
    }
    expect(merge(edit(files(), "contexts/ord.json", (v) => { v.language = []; })).ok).toBe(false);
  });
});

describe("a 6.0 folder [decision-00022]", () => {
  const files6 = (m = model()) => {
    m.contexts = m.contexts.map((c) => (c.id === "ord" ? { ...c, file: "contexts/ord.yaml", languageFile: "language/ord.yaml" } : c.id === "pay" ? { ...c, file: "contexts/pay.yaml" } : c));
    return splitModel(m);
  };
  const merge6 = (f: Record<string, string>) => mergeFiles(f[DOMAIN_FILE], f);
  const fails = (f: Record<string, string>) => {
    const r = merge6(f);
    expect(r.ok).toBe(false);
    return r.ok ? "" : r.error;
  };
  const edit6 = (f: Record<string, string>, p: string, change: (v: Record<string, Record<string, unknown>>) => void) => {
    const v = parse(f[p]);
    change(v);
    return { ...f, [p]: stringify(v) };
  };

  it("keeps each relation with its owning node, even across files, and merges back [plan-00028-AC-4]", () => {
    const f = files6();
    expect(Object.keys(f).sort()).toEqual(["contexts/ord.yaml", "contexts/pay.yaml", "domain.yaml", "language/ord.yaml"]);
    const ord = parse(f["contexts/ord.yaml"]);
    expect(ord.context).toBe("ord");
    // c1 -> e2 crosses into Payment, and still sits on c1 in Ordering's file
    expect(ord.commands.c1).toEqual({ label: "c1", produces: ["e1", "e2"] });
    expect(ord.events.e1).toEqual({ label: "e1", order: 0 });
    const domain = parse(f[DOMAIN_FILE]);
    expect(Object.keys(domain.commands)).toEqual(["c3"]);
    expect(domain.commands.c3).toEqual({ label: "c3", context: "shp", produces: ["e3"] });
    expect(domain.contexts[0].language).toBeUndefined();
    expect(parse(f["language/ord.yaml"])).toEqual({ context: "ord", language: MODEL.contexts[0].language });

    const back = merge6(f);
    if (!back.ok) throw new Error(back.error);
    const byId = <T extends { id: string }>(xs: T[]) => [...xs].sort((a, b) => a.id.localeCompare(b.id));
    expect(byId(back.model.nodes)).toEqual(byId(model().nodes));
    expect(byId(back.model.edges).map((e) => e.id)).toEqual(["c1:produces:e1", "c1:produces:e2", "c2:produces:e2", "c3:produces:e3"]);
    expect(back.model.contexts[0].language).toEqual(MODEL.contexts[0].language);
    expect(splitModel(back.model)).toEqual(f);
  });

  it("refuses a .json link, a node naming its own context, and an id in two files [AC-5]", () => {
    const json = edit6(files6(), DOMAIN_FILE, (v) => {
      (v.contexts as unknown as Record<string, unknown>[])[1].file = "contexts/pay.json";
    });
    expect(fails({ ...json, "contexts/pay.json": "{}" })).toBe('context pay: file "contexts/pay.json" must be a .yaml file');
    const own = edit6(files6(), "contexts/ord.yaml", (v) => {
      v.commands.c1 = { label: "c1", context: "ord" };
    });
    expect(fails(own)).toBe("contexts/ord.yaml: node c1 carries context - the file is its context");
    const twice = edit6(files6(), "contexts/pay.yaml", (v) => {
      v.commands.c1 = { label: "c1" };
    });
    expect(fails(twice)).toBe("id c1 is used in both contexts/ord.yaml and contexts/pay.yaml");
    const stray = edit6(files6(), DOMAIN_FILE, (v) => {
      v.events.stray = { label: "stray", context: "pay" };
    });
    expect(fails(stray)).toContain("node stray names context pay, whose elements live in contexts/pay.yaml");
    const ctxId = edit6(files6(), "contexts/ord.yaml", (v) => {
      v.events.pay = { label: "x" };
    });
    expect(fails(ctxId)).toBe("id pay is used in both domain.yaml and contexts/ord.yaml");
  });

  it("refuses bad links, mislabelled files and unreadable YAML", () => {
    const ctx = (change: Record<string, unknown>, i = 1) =>
      edit6(files6(), DOMAIN_FILE, (v) => {
        Object.assign((v.contexts as unknown as Record<string, unknown>[])[i], change);
      });
    expect(fails(ctx({ file: 3 }))).toBe("context pay: file must be a path");
    expect(fails(ctx({ file: "contexts/ord.yaml" }))).toBe('contexts ord and pay both link "contexts/ord.yaml" - one file each');
    expect(fails(ctx({ file: "contexts/none.yaml" }))).toBe('context pay: linked file "contexts/none.yaml" is missing');
    expect(fails(ctx({ language: [] }, 0))).toBe("context ord: choose language or languageFile");
    expect(fails({ ...files6(), "language/ord.yaml": "context: pay\nlanguage: []" })).toBe(
      'language/ord.yaml: expected context "ord" and its language list',
    );
    expect(fails({ ...files6(), "contexts/pay.yaml": "- a" })).toBe("contexts/pay.yaml: expected a map");
    expect(fails({ ...files6(), "contexts/pay.yaml": "context: ord" })).toBe(
      'contexts/pay.yaml: says context "ord", but context pay links it',
    );
    expect(fails({ ...files6(), "contexts/pay.yaml": "context: pay\nlanguage: []" })).toBe(
      "contexts/pay.yaml: declare language or languageFile on the context in domain.yaml",
    );
    expect(fails({ ...files6(), "contexts/pay.yaml": "a: 1\na: 2" })).toMatch(/^contexts\/pay\.yaml is not valid YAML/);
    expect(fails({ ...files6(), [DOMAIN_FILE]: "version: '5.3'" })).toBe('domain.yaml: must be DSL version "6.0"');
  });
});
