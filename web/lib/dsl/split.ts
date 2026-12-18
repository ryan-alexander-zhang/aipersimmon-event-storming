// A model on disk may be one file or a domain file plus one file per linked Bounded
// Context (decision-00017). In memory it is always one Model: mergeFiles reads the
// files into it, splitModel writes it back out. Nothing else knows files exist.

import { CompactError, fromGroups, readYaml, toGroups, writeYaml } from "./compact";
import { DSL_VERSION, type Context, type Model } from "./schema";
import { type ImportResult, parseModel } from "./serialize";

// 6.0 writes YAML (decision-00022); a 5.3 folder keeps its JSON domain file.
export const DOMAIN_FILE = "domain.yaml";
export const LEGACY_DOMAIN_FILE = "domain.json";

type Raw = Record<string, unknown>;

const isObject = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter(isObject) : []);

/** Why a link cannot be followed, or null when it is a usable path: relative, inside
 *  the domain file's directory, a `.yaml` file (`.json` in a 5.3 folder) other than
 *  the domain file itself. */
export function linkProblem(file: string, legacy = false): string | null {
  const [ext, domain] = legacy ? [".json", LEGACY_DOMAIN_FILE] : [".yaml", DOMAIN_FILE];
  if (file.startsWith("/") || file.includes("\\") || /^[a-zA-Z]:/.test(file)) return "must be a relative path";
  if (file.split("/").some((seg) => seg === ".." || seg === "." || seg === "")) {
    return "must stay inside the model's folder";
  }
  if (!file.endsWith(ext)) return `must be a ${ext} file`;
  if (file === domain) return "cannot be the domain file";
  return null;
}

/** The path a context gets when the editor splits it out. */
export const defaultLink = (id: string): string => `contexts/${id.replace(/[^A-Za-z0-9_-]/g, "-")}.yaml`;

/** Every context links to a file of its own; ones already linked keep their link. Two
 *  ids that clean up to one path (`a b`, `a-b`) get numbered, never a shared file. */
export function linkAll(contexts: Context[]): Context[] {
  const taken = new Set(contexts.flatMap((c) => [c.file, c.languageFile]));
  function allocate(path: string) {
    let file = path;
    for (let n = 2; taken.has(file); n++) file = path.replace(/\.yaml$/, `-${n}.yaml`);
    taken.add(file);
    return file;
  }
  return contexts.map((c) => {
    const file = c.file ?? allocate(defaultLink(c.id));
    if (!c.language || c.languageFile) return { ...c, file };
    return { ...c, file, languageFile: allocate(defaultLink(c.id).replace(/^contexts\//, "language/")) };
  });
}

function parse(text: string, name: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, error: `${name} is not valid JSON.` };
  }
}

/** Read a domain file and the files its contexts link to into one Model. `files` maps
 *  paths relative to the domain file to their text. A JSON domain file is a 5.3
 *  folder; anything else is read as 6.0 YAML. */
export function mergeFiles(domainText: string, files: Record<string, string>): ImportResult {
  if (parse(domainText, "").ok) return mergeJsonFiles(domainText, files);
  try {
    return mergeYamlFiles(domainText, files);
  } catch (e) {
    if (e instanceof CompactError) return { ok: false, error: e.message };
    throw e;
  }
}

/** A 6.0 folder (decision-00022): each relation sits on the node that owns it, in that
 *  node's file, and may name ids in any file of the folder. */
function mergeYamlFiles(domainText: string, files: Record<string, string>): ImportResult {
  const fail = (error: string): never => {
    throw new CompactError(error);
  };
  const domain = readYaml(domainText, DOMAIN_FILE);
  if (!isObject(domain) || domain.version !== DSL_VERSION) fail(`${DOMAIN_FILE}: must be DSL version "${DSL_VERSION}"`);
  const { version, meta, contexts, contextRelationships, ...groups } = domain as Raw;
  const read = (file: string) => {
    const part = readYaml(files[file], file);
    return isObject(part) ? part : fail(`${file}: expected a map`);
  };

  const linkOf = new Map<string, string>();
  const owner = new Map<string, string>();
  for (const c of list(contexts)) {
    const id = String(c.id);
    for (const key of ["file", "languageFile"]) {
      const file = c[key];
      if (file === undefined) continue;
      if (typeof file !== "string") fail(`context ${id}: ${key} must be a path`);
      const problem = linkProblem(file as string);
      if (problem) fail(`context ${id}: ${key} "${file}" ${problem}`);
      if (owner.has(file as string)) fail(`contexts ${owner.get(file as string)} and ${id} both link "${file}" - one file each`);
      if (files[file as string] === undefined) fail(`context ${id}: linked file "${file}" is missing`);
      owner.set(file as string, id);
      if (key === "file") {
        linkOf.set(id, file as string);
        continue;
      }
      if ("language" in c) fail(`context ${id}: choose language or languageFile`);
      const part = read(file as string);
      if (part.context !== id || !Array.isArray(part.language) || Object.keys(part).length !== 2) {
        fail(`${file}: expected context "${id}" and its language list`);
      }
      c.language = part.language;
    }
  }

  const seen = new Map<string, string>();
  const claim = (id: unknown, where: string) => {
    const first = seen.get(String(id));
    if (first) fail(`id ${String(id)} is used in both ${first} and ${where}`);
    seen.set(String(id), where);
  };
  for (const c of list(contexts)) claim(c.id, DOMAIN_FILE);

  const inline = fromGroups(groups, DOMAIN_FILE);
  const nodes = [...inline.nodes];
  const edges = [...inline.edges];
  for (const n of inline.nodes) {
    if (typeof n.context === "string" && linkOf.has(n.context)) {
      fail(`${DOMAIN_FILE}: node ${String(n.id)} names context ${n.context}, whose elements live in ${linkOf.get(n.context)}`);
    }
    claim(n.id, DOMAIN_FILE);
  }
  for (const [id, file] of linkOf) {
    const { context, ...parts } = read(file);
    if (context !== id) fail(`${file}: says context "${String(context)}", but context ${id} links it`);
    if ("language" in parts || "languageFile" in parts) {
      fail(`${file}: declare language or languageFile on the context in ${DOMAIN_FILE}`);
    }
    const part = fromGroups(parts, file, id);
    for (const n of part.nodes) claim(n.id, file);
    nodes.push(...part.nodes);
    edges.push(...part.edges);
  }
  return parseModel({ version, meta, contexts, contextRelationships, nodes, edges });
}

/** A 5.3 folder (decision-00017): an edge lives where both its ends live. */
function mergeJsonFiles(domainText: string, files: Record<string, string>): ImportResult {
  const DOMAIN_FILE = LEGACY_DOMAIN_FILE;
  const fail = (error: string): ImportResult => ({ ok: false, error });
  const parsed = parse(domainText, DOMAIN_FILE);
  if (!parsed.ok) return fail(parsed.error);
  if (!isObject(parsed.value)) return parseModel(parsed.value);
  const domain = parsed.value;

  const linkOf = new Map<string, string>(); // context id -> its file
  const owner = new Map<string, string>(); // file -> context id
  for (const c of list(domain.contexts)) {
    const id = String(c.id);
    for (const key of ["file", "languageFile"]) {
      const file = c[key];
      if (file === undefined) continue;
      if (typeof file !== "string") return fail(`context ${id}: ${key} must be a path`);
      const problem = linkProblem(file, true);
      if (problem) return fail(`context ${id}: ${key} "${file}" ${problem}`);
      const other = owner.get(file);
      if (other) return fail(`contexts ${other} and ${id} both link "${file}" - one file each`);
      if (files[file] === undefined) return fail(`context ${id}: linked file "${file}" is missing`);
      owner.set(file, id);
      if (key === "file") {
        linkOf.set(id, file);
        continue;
      }
      if (domain.version !== "5.3") return fail("languageFile requires DSL 5.3");
      if ("language" in c) return fail(`context ${id}: choose language or languageFile`);
      const read = parse(files[file], file);
      if (!read.ok) return fail(read.error);
      const part = read.value;
      if (!isObject(part) || part.context !== id || !Array.isArray(part.language) ||
          "nodes" in part || "edges" in part) {
        return fail(`${file}: expected context "${id}" and its language array`);
      }
      c.language = part.language;
    }
  }

  if (linkOf.size === 0) return parseModel(domain);

  // Where each id was seen, so a duplicate names both files.
  const seen = new Map<string, string>();
  const claim = (id: unknown, where: string): string | null => {
    const key = String(id);
    const first = seen.get(key);
    if (first) return `id ${key} is used in both ${first} and ${where}`;
    seen.set(key, where);
    return null;
  };
  // The linked context a node lives in, or null for the domain file.
  const home = new Map<string, string | null>();
  for (const c of list(domain.contexts)) {
    const dup = claim(c.id, DOMAIN_FILE);
    if (dup) return fail(dup);
  }

  const nodes: Raw[] = [];
  for (const n of list(domain.nodes)) {
    if (typeof n.context === "string" && linkOf.has(n.context)) {
      return fail(
        `${DOMAIN_FILE}: node ${String(n.id)} names context ${n.context}, whose elements live in ${linkOf.get(n.context)}`,
      );
    }
    const dup = claim(n.id, DOMAIN_FILE);
    if (dup) return fail(dup);
    home.set(String(n.id), null);
    nodes.push(n);
  }

  const contextFiles: { id: string; file: string; edges: Raw[] }[] = [];
  for (const [id, file] of linkOf) {
    const read = parse(files[file], file);
    if (!read.ok) return fail(read.error);
    if (!isObject(read.value) || !Array.isArray(read.value.nodes) || !Array.isArray(read.value.edges)) {
      return fail(`${file}: must be { "context", "nodes", "edges" }`);
    }
    if ("language" in read.value || "languageFile" in read.value) {
      return fail(`${file}: declare language or languageFile on the context in domain.json`);
    }
    if (read.value.context !== id) {
      return fail(`${file}: says context "${String(read.value.context)}", but context ${id} links it`);
    }
    for (const n of list(read.value.nodes)) {
      if ("context" in n) return fail(`${file}: node ${String(n.id)} carries context - the file is its context`);
      const dup = claim(n.id, file);
      if (dup) return fail(dup);
      home.set(String(n.id), id);
      nodes.push({ ...n, context: id });
    }
    contextFiles.push({ id, file, edges: list(read.value.edges) });
  }

  // An edge lives where both its ends live (decision-00017), so a context file is
  // readable on its own and never points into another file.
  const edges: Raw[] = [];
  for (const e of list(domain.edges)) {
    const dup = claim(e.id, DOMAIN_FILE);
    if (dup) return fail(dup);
    const s = home.get(String(e.source));
    if (s && s === home.get(String(e.target))) {
      return fail(`${DOMAIN_FILE}: edge ${String(e.id)} joins two elements of ${s} - it belongs in ${linkOf.get(s)}`);
    }
    edges.push(e);
  }
  for (const f of contextFiles) {
    for (const e of f.edges) {
      const dup = claim(e.id, f.file);
      if (dup) return fail(dup);
      if (home.get(String(e.source)) !== f.id || home.get(String(e.target)) !== f.id) {
        return fail(`${f.file}: edge ${String(e.id)} leaves context ${f.id} - it belongs in ${DOMAIN_FILE}`);
      }
      edges.push(e);
    }
  }

  return parseModel({ ...domain, nodes, edges });
}

/** Write a Model out as its 6.0 domain file plus one file per linked context, keyed by
 *  path relative to the domain file. Contexts without a link stay inline. Each
 *  relation goes with the node that owns it (decision-00022). */
export function splitModel(model: Model): Record<string, string> {
  const linked = new Set(model.contexts.filter((c) => c.file).map((c) => c.id));
  const { nodes, edges, ...head } = model;
  const out: Record<string, string> = {
    [DOMAIN_FILE]: writeYaml({
      ...head,
      contexts: model.contexts.map((c) => (c.languageFile ? { ...c, language: undefined } : c)),
      ...toGroups(nodes.filter((n) => n.context === undefined || !linked.has(n.context)), edges, true),
    }),
  };
  for (const c of model.contexts) {
    if (c.languageFile) {
      if (!c.language) throw new Error(`Missing language for ${c.id}`);
      out[c.languageFile] = writeYaml({ context: c.id, language: c.language });
    }
    if (!c.file) continue;
    out[c.file] = writeYaml({ context: c.id, ...toGroups(nodes.filter((n) => n.context === c.id), edges, false) });
  }
  return out;
}
