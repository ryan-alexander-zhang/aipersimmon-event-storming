import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Model } from "@/lib/dsl/schema";
import { mergeFiles, splitModel } from "@/lib/dsl/split";

// The shipped split example (decision-00017, in 6.0 since decision-00022) must open,
// and must be exactly what the editor would write for it - so hand edits that break
// the layout rules show up here.
const DIR = path.join(__dirname, "../../examples/ride-hailing");
const VALIDATE = path.join(__dirname, "../../skills/event-storming/scripts/validate.py");

const read = (rel: string) => readFileSync(path.join(DIR, rel), "utf8");
const onDisk: Record<string, string> = Object.fromEntries([
  ["domain.yaml", read("domain.yaml")],
  ...readdirSync(path.join(DIR, "contexts")).map((f) => [`contexts/${f}`, read(`contexts/${f}`)]),
]);

describe("the split ride-hailing example [plan-00024-AC-13, plan-00028-AC-13]", () => {
  it("merges into the whole model", () => {
    const merged = mergeFiles(onDisk["domain.yaml"], onDisk);
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    expect(merged.model.contexts).toHaveLength(4);
    expect(merged.model.nodes).toHaveLength(63); // 56 + 7 constraints (plan-00025 P6.2)
    expect(merged.model.edges).toHaveLength(78); // 69 + 9 constrainedBy edges
  });

  it("validates clean and equals the 5.3 model it was converted from", () => {
    const out = execFileSync("python3", ["-I", VALIDATE, path.join(DIR, "domain.yaml")], { encoding: "utf8" });
    expect(out).toMatch(/- 0 error\(s\)/);
    const legacyDir = path.join(__dirname, "../e2e/fixtures/ride-hailing-5.3");
    const old = (rel: string) => readFileSync(path.join(legacyDir, rel), "utf8");
    const was = mergeFiles(old("domain.json"), Object.fromEntries(
      readdirSync(path.join(legacyDir, "contexts")).map((f) => [`contexts/${f}`, old(`contexts/${f}`)]),
    ));
    const now = mergeFiles(onDisk["domain.yaml"], onDisk);
    if (!was.ok || !now.ok) throw new Error("both must merge");
    const byId = <T extends { id: string }>(xs: T[]) => [...xs].sort((a, b) => a.id.localeCompare(b.id));
    const ends = (m: Model) => m.edges.map((e) => `${e.source} ${e.relation} ${e.target}`).sort();
    expect(byId(now.model.nodes)).toEqual(byId(was.model.nodes));
    expect(ends(now.model)).toEqual(ends(was.model));
    expect({ ...now.model, nodes: [], edges: [] }).toEqual({ ...was.model, nodes: [], edges: [] });
  });

  it("is what splitting that model writes, file for file", () => {
    const merged = mergeFiles(onDisk["domain.yaml"], onDisk);
    if (!merged.ok) throw new Error(merged.error);
    expect(splitModel(merged.model)).toEqual(onDisk);
  });
});
