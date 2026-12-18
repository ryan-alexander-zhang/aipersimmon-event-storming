import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { toGroups, writeYaml } from "@/lib/dsl/compact";
import type { Model } from "@/lib/dsl/schema";
import { importModel } from "@/lib/dsl/serialize";
import { mergeFiles, splitModel } from "@/lib/dsl/split";

// A split model is merged before any check runs (decision-00017), so the validator
// must say exactly the same about it as about the same model in one file
// (decision-00019, plan-00026-AC-9).
const ROOT = path.join(__dirname, "../..");
const VALIDATE = path.join(ROOT, "skills/event-storming/scripts/validate.py");
const MIGRATE = path.join(ROOT, "skills/event-storming/scripts/migrate.py");
const DIR = path.join(ROOT, "examples/ride-hailing");

const run = (file: string): string[] => {
  let out: string;
  try {
    out = execFileSync("python3", ["-I", VALIDATE, file], { encoding: "utf8" });
  } catch (e) {
    out = (e as { stdout: string }).stdout; // exit 1 on errors still prints the report
  }
  // the last line names the file; a split model's messages name the file they are in
  return out
    .trim()
    .split("\n")
    .slice(0, -1)
    .map((l) => l.replace(/^(ERROR|WARN) {1,2}(domain\.(json|yaml)|contexts\/[\w-]+\.(json|yaml)): /, "$1 "))
    // a 6.0 edge id is <source>:<relation>:<target>; a 5.3 one is stored
    .map((l) => l.replace(/^(ERROR|WARN) +edge \S+: /, "$1 edge: "));
};

const rideHailing = (): Model => {
  const read = (rel: string) => readFileSync(path.join(DIR, rel), "utf8");
  const files = Object.fromEntries(
    readdirSync(path.join(DIR, "contexts")).map((f) => [`contexts/${f}`, read(`contexts/${f}`)]),
  );
  const merged = mergeFiles(read("domain.yaml"), files);
  if (!merged.ok) throw new Error(merged.error);
  return merged.model;
};

const writeBoth = (model: Model) => {
  const dir = mkdtempSync(path.join(tmpdir(), "es-parity-"));
  const inline = model.contexts.map((c) => ({ ...c, file: undefined, languageFile: undefined }));
  const { nodes, edges, ...head } = model;
  const single = path.join(dir, "model.yaml");
  writeFileSync(single, writeYaml({ ...head, contexts: inline, ...toGroups(nodes, edges, true) }));
  // the same model as a 5.3 file, which the validator still reads (plan-00028-AC-11)
  const legacy = path.join(dir, "model.json");
  writeFileSync(legacy, JSON.stringify({ ...model, version: "5.3", contexts: inline }));
  const splitDir = path.join(dir, "split");
  for (const [rel, text] of Object.entries(splitModel(model))) {
    mkdirSync(path.dirname(path.join(splitDir, rel)), { recursive: true });
    writeFileSync(path.join(splitDir, rel), text);
  }
  return { single, legacy, dir, domain: path.join(splitDir, "domain.yaml") };
};

describe("validate.py on a split model and on the same model in one file", () => {
  it("reports the same errors, warnings and integration lines", () => {
    const { single, domain } = writeBoth(rideHailing());
    const split = run(domain);
    expect(split.length).toBeGreaterThan(0);
    expect(run(single)).toEqual(split);
  });

  it("judges a context at its own level the same way in both", () => {
    const model = rideHailing();
    // Billing still at Process: its aggregate becomes an error, its policies' execution a warning
    model.contexts = model.contexts.map((c) => (c.id === "bil" ? { ...c, level: "process" as const } : c));
    const { single, domain } = writeBoth(model);
    const split = run(domain);
    expect(split.some((l) => l.includes("its context 'bil' is at 'process'"))).toBe(true);
    expect(run(single)).toEqual(split);
  });
});

describe("validate.py and migrate.py on 5.3 [plan-00028-AC-11, AC-12]", () => {
  const MIGRATE_WARN = "WARN  DSL 5.3 is superseded by 6.0 - convert it with migrate.py";

  it("reports on a 5.3 file what it reports on the same model in 6.0, plus one warning to migrate", () => {
    const { single, legacy } = writeBoth(rideHailing());
    const old = run(legacy);
    expect(old).toContain(MIGRATE_WARN);
    expect(old.filter((l) => l !== MIGRATE_WARN).sort()).toEqual(run(single).sort());
  });

  it("converts a 5.3 file to 6.0 that imports as the same model", () => {
    const { legacy, dir } = writeBoth(rideHailing());
    const out = path.join(dir, "migrated.yaml");
    execFileSync("python3", ["-I", MIGRATE, legacy, out], { encoding: "utf8" });
    const a = importModel(readFileSync(out, "utf8"));
    const b = importModel(readFileSync(legacy, "utf8"));
    if (!a.ok || !b.ok) throw new Error(a.ok ? (b as { error: string }).error : a.error);
    const byId = <T extends { id: string }>(xs: T[]) => [...xs].sort((x, y) => x.id.localeCompare(y.id));
    expect(byId(a.model.nodes)).toEqual(byId(b.model.nodes));
    const ends = (m: Model) => m.edges.map((e) => `${e.source} ${e.relation} ${e.target}`).sort();
    expect(ends(a.model)).toEqual(ends(b.model));
    expect(a.model.contexts).toEqual(b.model.contexts);
  });

  it("converts a 5.3 folder, moving each domain-file seam onto its owning node", () => {
    const model = rideHailing();
    const dir = mkdtempSync(path.join(tmpdir(), "es-migrate-"));
    const src = path.join(dir, "src");
    // the 5.3 folder: crossing edges in domain.json, the rest in each context's file
    const json = (f?: string) => f?.replace(/\.yaml$/, ".json");
    const ctxOf = new Map(model.nodes.map((n) => [n.id, n.context]));
    const crossing = (e: Model["edges"][number]) => ctxOf.get(e.source) !== ctxOf.get(e.target);
    mkdirSync(path.join(src, "contexts"), { recursive: true });
    const contexts = model.contexts.map((c) => ({ ...c, file: json(c.file) }));
    writeFileSync(path.join(src, "domain.json"), JSON.stringify({ ...model, version: "5.3", contexts, nodes: [], edges: model.edges.filter(crossing) }));
    for (const c of contexts) {
      const mine = (id: string) => ctxOf.get(id) === c.id;
      writeFileSync(path.join(src, c.file!), JSON.stringify({
        context: c.id,
        nodes: model.nodes.filter((n) => n.context === c.id).map((n) => ({ ...n, context: undefined })),
        edges: model.edges.filter((e) => mine(e.source) && mine(e.target)),
      }));
    }
    const out = path.join(dir, "out");
    execFileSync("python3", ["-I", MIGRATE, path.join(src, "domain.json"), out], { encoding: "utf8" });
    const read = (rel: string) => readFileSync(path.join(out, rel), "utf8");
    const files = Object.fromEntries(readdirSync(path.join(out, "contexts")).map((f) => [`contexts/${f}`, read(`contexts/${f}`)]));
    const merged = mergeFiles(read("domain.yaml"), files);
    if (!merged.ok) throw new Error(merged.error);
    const ends = (m: Model) => m.edges.map((e) => `${e.source} ${e.relation} ${e.target}`).sort();
    expect(ends(merged.model)).toEqual(ends(model));
    expect(model.edges.some(crossing)).toBe(true);
    expect(read("domain.yaml")).not.toMatch(/^(events|commands|policies):/m); // no node, so no relation, left in it
    expect(run(path.join(out, "domain.yaml"))).toEqual(run(path.join(splitOf(model), "domain.yaml")));
  });
});

const splitOf = (model: Model) => path.dirname(writeBoth(model).domain);
