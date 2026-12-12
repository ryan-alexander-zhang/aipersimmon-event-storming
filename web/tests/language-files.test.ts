import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { DSL_VERSION } from "@/lib/dsl/schema";
import { mergeFiles } from "@/lib/dsl/split";

const validator = path.resolve(__dirname, "../../skills/event-storming/scripts/validate.py");
const term = { term: "Order", meaning: "An agreed purchase.", avoid: ["cart"] };
const language = { context: "orders", language: [term] };

it.each([
  ["valid", language, true],
  ["wrong context", { ...language, context: "shipping" }, false],
  ["duplicate term", { ...language, language: [term, { ...term, term: "ORDER" }] }, false],
  ["conflicting synonym", { ...language, language: [{ ...term, avoid: ["Order"] }] }, false],
  ["missing file", null, false],
] as const)("the editor and skill agree on a language-only link (%s)", (_, part, valid) => {
  const dir = mkdtempSync(path.join(tmpdir(), "language-test-"));
  try {
    const root = JSON.stringify({
      version: DSL_VERSION,
      meta: { name: "Orders", createdAt: "2026-12-12T00:00:00Z", level: "big-picture" },
      contexts: [{ id: "orders", name: "Orders", order: 0, languageFile: "terms.json" }],
      nodes: [], edges: [], contextRelationships: [],
    });
    const domain = path.join(dir, "domain.json");
    writeFileSync(domain, root);
    if (part) writeFileSync(path.join(dir, "terms.json"), JSON.stringify(part));
    const result = spawnSync("python3", ["-I", validator, domain], { encoding: "utf8" });
    expect(result.status, result.stderr + result.stdout).toBe(valid ? 0 : 1);
    const loaded = mergeFiles(root, part ? { "terms.json": JSON.stringify(part) } : {});
    expect(loaded.ok).toBe(valid);
    if (loaded.ok) expect(loaded.model.contexts[0].language).toEqual([term]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
