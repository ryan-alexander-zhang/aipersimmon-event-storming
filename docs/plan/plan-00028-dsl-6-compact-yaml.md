---
id: plan-00028-dsl-6-compact-yaml
type: plan
role: main
status: resolved
parent: decision-00022-dsl-6-compact-yaml-and-aggregate-state-machines
---

# Plan: DSL 6.0, compact YAML and Aggregate State Machines

Implements [decision-00022](../decision/decision-00022-dsl-6-compact-yaml-and-aggregate-state-machines.md).
Terms follow [CONTEXT.md](../../CONTEXT.md).

6.0 is an encoding. The in-memory `Model` keeps `nodes` and `edges`. Two pure
functions translate between it and the compact form, and every surface goes
through them or their Python mirror:

```mermaid
flowchart LR
  Y["6.0: one .yaml, or domain.yaml + contexts/*.yaml"] -- importModel / mergeFiles --> M["Model (6.0, nodes + edges)"]
  J["5.3 and older .json"] -- migrateToLatest --> M
  M -- exportYAML / splitModel --> Y
```

## Acceptance criteria

| Id | Given / When / Then |
|---|---|
| AC-1 | Given a Model, when it is written as one 6.0 YAML file and read back, then nodes, properties and relations are unchanged, and every edge id is `<source>:<relation>:<target>`. |
| AC-2 | Given a 6.0 file, then nodes are grouped by type and keyed by id, properties sit on the node, `parameters` is a name-to-value map, there is no `edges` array, and `triggers` / `updates` are written as `triggeredBy` on the policy / `updatedBy` on the read model. |
| AC-3 | Given a 6.0 file with an unknown group, an id in two groups, a relation key not legal on its node's type, or an id listed twice under one key, when imported, then the import fails naming the node. |
| AC-4 | Given a split Model, when saved as a 6.0 folder and merged back, then the Model is unchanged; every relation sits in its owning node's file, including relations whose other end is in another file. |
| AC-5 | Given a 6.0 folder with a `.json` link, a node carrying `context` in a Context File, or an id used in two files, when merged, then it fails naming the file. |
| AC-6 | Given any 5.3 or older file or folder, when imported, then it opens as before, and its links become `.yaml`. |
| AC-7 | Given an Aggregate with `states` and `transitions`, when written and read back (editor) or validated (skill), then they are kept unchanged; `states` or `transitions` on another type is rejected by the validator (the editor's schema, as for every type-specific key, does not check the type). |
| AC-8 | Given a transition whose `from`/`to` is not a state, whose command is not handled by its Aggregate, whose event is neither emitted by the Aggregate nor produced by the command, or whose guard is not a constraint on the command, when validated, then each is an ERROR naming the Aggregate. |
| AC-9 | Given YAML text with `on`, `no`, a date or a duplicate key, then the editor and the validator read it the same way: the first three as strings, the duplicate as an error. |
| AC-10 | Given the editor, when Export runs, then it downloads one 6.0 `.yaml`; when Save to folder runs, it writes `domain.yaml` and one `.yaml` per context; Import and Import folder accept both 6.0 and 5.3. |
| AC-11 | Given `validate.py` on a 6.0 file or folder, then it reports the same errors and warnings as on the same model in 5.3 JSON; on a 5.3 file it adds one WARN to migrate. |
| AC-12 | Given `migrate.py` on a 5.3 file or folder, then the 6.0 output imports in the editor as the same Model (edge ids aside), and the domain file's cross-context edges sit on their owning nodes. |
| AC-13 | Given the shipped 6.0 ride-hailing example, when validated and opened in the editor, then it is clean and equals the model it was converted from. |

## Phase 1 - the format, in the editor

| # | Task | Verify |
|---|---|---|
| P1.1 | Add `yaml` to `web/`. `schema.ts`: `DSL_VERSION = "6.0"`; `states` and `transitions` in `propertiesSchema`. `migrate.ts`: 5.3 to 6.0, rewriting `.json` links to `.yaml`. | unit: AC-6, AC-7 shape |
| P1.2 | New `lib/dsl/compact.ts`: `toGroups(nodes, edges, keepContext)`, `fromGroups(groups, file, context?)`, and the YAML text in and out (`readYaml`, `writeYaml`: YAML 1.2, flow lists for ids). | unit compact.test: AC-1, AC-2, AC-3, AC-9 |
| P1.3 | `serialize.ts`: import detects JSON or YAML; export writes YAML. `split.ts`: 6.0 `mergeFiles` / `splitModel` on `domain.yaml`, keeping the 5.3 JSON path for old folders. | unit split.test, serialize.test: AC-4, AC-5, AC-6 |

## Phase 2 - the editor surfaces

| # | Task | Verify |
|---|---|---|
| P2.1 | File menu: Export downloads `.yaml`; Save to folder writes 6.0 and checks for either domain file. Source file picker and folder input accept `.yaml`. `source-folder.ts` reads `domain.yaml` first, then `domain.json`. | unit source-folder.test; e2e: AC-10 |

## Phase 3 - the skill

| # | Task | Verify |
|---|---|---|
| P3.1 | `grammar.json`: `dslVersion` `6.0`, the groups and the two target-side keys. `validate.py`: a YAML 1.2 loader that refuses duplicate keys; expand 6.0 to the existing node and edge checks; State Machine checks; 5.3 still read with a WARN. | runs on good and broken copies, one per AC-3/5/8/9; parity test: AC-11 |
| P3.2 | New `scripts/migrate.py` reusing the validator's loaders. | parity test: AC-12 |
| P3.3 | `dsl.md` rewritten for 6.0; `SKILL.md` file names; `template.json` becomes `template.yaml`; `design.md` says when to write a State Machine. | read against the decision; the template validates clean |

## Phase 4 - example and glossary

| # | Task | Verify |
|---|---|---|
| P4.1 | `examples/ride-hailing/` converted by `migrate.py`; the tests that read it follow. | AC-13 |
| P4.2 | `CONTEXT.md`: **State Machine**, **Transition**; **DSL**, **Domain File** and **Context File** updated. | review against the decision |

## Out of scope

- Showing or editing a State Machine on the board.
- Health checks for State Machines in the editor; the validator holds them.
- Converting the single-file examples; they stay in 5.3 as import coverage.
- Deleting a 5.3 folder's JSON files after a 6.0 save.

## Acceptance path

`resolved` only when, per [DEVELOPMENT.md](../../DEVELOPMENT.md) and CLAUDE.md §7:

- All phases done; `tsc`, `bun run lint` and `bun run build` clean; unit and e2e
  green; new code at 90% line, branch and function coverage.
- A subagent checks every AC against a passing test or a recorded validator run, and
  the result is a `docs/record/` acceptance checklist.
