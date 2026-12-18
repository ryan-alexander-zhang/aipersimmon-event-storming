#!/usr/bin/env python3
"""Convert a DSL 5.3 model to 6.0 YAML (decision-00022).

Usage: python3 scripts/migrate.py <model.json> <model.yaml>
       python3 scripts/migrate.py <folder/domain.json> <out-folder>

A single file becomes one YAML file. A split folder becomes domain.yaml plus one
YAML file per linked context and language file. Each relation is written on the
node that owns it, so the 5.3 domain file's cross-context edges move into the
context files. Edge ids are dropped. Validate the result with validate.py.
"""

import sys
from pathlib import Path

# the validator next to this script holds the 5.3 reader and the grammar; `python3 -I`
# leaves the script's own folder off the path, so put it there
sys.path.insert(0, str(Path(__file__).resolve().parent))
import validate as v  # noqa: E402

LISTS_ON_ONE_LINE = ("transitions", "contextRelationships")


def to_groups(nodes, edges, keep_context):
    """The 6.0 node groups holding `nodes`, each node with the relations it owns."""
    owned = {}
    for e in edges:
        owner = e["target"] if e["relation"] in v.ON_TARGET else e["source"]
        owned.setdefault(owner, []).append(e)
    groups = {}
    for t, group in v.GROUPS.items():
        for n in (n for n in nodes if n["type"] == t):
            out = {"label": n["label"]}
            if keep_context and "context" in n:
                out["context"] = n["context"]
            if "order" in n:
                out["order"] = n["order"]
            props = dict(n.get("properties") or {})
            params = props.pop("parameters", None)
            out.update(props)
            if params is not None:
                out["parameters"] = {p["name"]: p["value"] for p in params}
            for rel in v.RELATIONS:
                ends = [e["source"] if rel in v.ON_TARGET else e["target"]
                        for e in owned.get(n["id"], []) if e["relation"] == rel]
                if ends:
                    out[v.ON_TARGET.get(rel, rel)] = ends
            groups.setdefault(group, {})[n["id"]] = out
    return groups


def dump(value):
    """YAML with each list of ids, each transition and each relationship on one line.
    PyYAML quotes any string a YAML 1.1 reader would take for something else, so both
    the editor and validate.py read the strings back as strings."""
    yaml, _ = v.yaml_loader()

    class Flow(list):
        pass

    class FlowMap(dict):
        pass

    class Dumper(yaml.SafeDumper):
        pass

    Dumper.add_representer(Flow, lambda d, x: d.represent_sequence("tag:yaml.org,2002:seq", x, flow_style=True))
    Dumper.add_representer(FlowMap, lambda d, x: d.represent_mapping("tag:yaml.org,2002:map", x, flow_style=True))

    def mark(x, key=None):
        if isinstance(x, dict):
            out = {k: mark(val, k) for k, val in x.items()}
            return FlowMap(out) if key in ("meta", "subdomain") else out
        if isinstance(x, list):
            items = [mark(i) for i in x]
            if key in LISTS_ON_ONE_LINE:
                return [FlowMap(i) if isinstance(i, dict) else i for i in items]
            return Flow(items) if all(not isinstance(i, (dict, list)) for i in items) else items
        return x

    return yaml.dump(mark(value), Dumper=Dumper, sort_keys=False, allow_unicode=True, width=float("inf"))


def yaml_link(f):
    return f[: -len(".json")] + ".yaml" if f.endswith(".json") else f


def main():
    if len(sys.argv) != 3:
        print("usage: python3 migrate.py <model.json | domain.json> <model.yaml | out-folder>")
        return 2
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    model = v.load_model(str(src))
    if model is None:
        return 1
    if model.get("version") not in ("5.2", "5.3"):
        print(f"ERROR expected a DSL 5.3 model, found version {model.get('version')!r}")
        return 1
    linked = any(isinstance(c, dict) and ("file" in c or "languageFile" in c)
                 for c in model.get("contexts", []) or [])
    merged = v.merge_split(model, src.resolve().parent)
    if merged is None:
        for m in v.errors:
            print(f"ERROR {m}")
        return 1

    contexts = []
    for c in merged.get("contexts", []):
        c = dict(c)
        for key in ("file", "languageFile"):
            if key in c:
                c[key] = yaml_link(c[key])
        contexts.append(c)
    head = {"version": v.DSL_VERSION, "meta": merged["meta"], "contexts": contexts,
            "contextRelationships": merged.get("contextRelationships", [])}
    nodes, edges = merged.get("nodes", []), merged.get("edges", [])

    if not linked:
        out.write_text(dump({**head, **to_groups(nodes, edges, True)}), encoding="utf-8")
        print(f"wrote {out}")
        return 0

    files = {}
    with_file = {c["id"] for c in contexts if "file" in c}
    domain_contexts = [{k: val for k, val in c.items() if not ("languageFile" in c and k == "language")}
                       for c in contexts]
    files[v.DOMAIN_FILE] = {**head, "contexts": domain_contexts,
                            **to_groups([n for n in nodes if n.get("context") not in with_file], edges, True)}
    for c in contexts:
        if "languageFile" in c:
            files[c["languageFile"]] = {"context": c["id"], "language": c.get("language", [])}
        if "file" in c:
            files[c["file"]] = {"context": c["id"],
                                **to_groups([n for n in nodes if n.get("context") == c["id"]], edges, False)}
    for rel, value in files.items():
        target = out / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(dump(value), encoding="utf-8")
        print(f"wrote {target}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
