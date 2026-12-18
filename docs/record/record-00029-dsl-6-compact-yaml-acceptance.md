---
id: record-00029-dsl-6-compact-yaml-acceptance
type: record
role: main
status: active
parent: plan-00028-dsl-6-compact-yaml
---

# Acceptance record: DSL 6.0, compact YAML and Aggregate State Machines

Acceptance evidence for [plan-00028](../plan/plan-00028-dsl-6-compact-yaml.md), which
implements [decision-00022](../decision/decision-00022-dsl-6-compact-yaml-and-aggregate-state-machines.md).
Verified 2026-12-18. An independent subagent checked each AC against the docs and the
tests (CLAUDE.md §7). It found two partial ACs, AC-7 and AC-13; both were closed in this
session and re-run, as noted below.

## Gate results

- Unit: **499 passed** (`bun run test`, 31 files). New: `lib/dsl/compact.test.ts`,
  `tests/validate-v6.test.ts`. Extended: `split.test.ts`, `source-folder.test.ts`,
  `validate-split-parity.test.ts` and `split-example.test.ts`.
- E2E: **112 passed** (`bun run test:e2e`). New: "a 5.3 folder still opens, and saving
  it writes 6.0 beside it".
- `tsc --noEmit`, `bun run lint` and `bun run build` are clean.
- Coverage on `lib/dsl/{compact,split,migrate,serialize}.ts` and
  `lib/store/source-folder.ts`: 99.5% line, 94.8% branch, 100% function. The lines
  still uncovered in `migrate.ts` are migrations older than this change.
- The user approved the edits to existing tests that the format change required.
- Python scripts need PyYAML. On this machine it is installed into Homebrew's
  python3, which `python3 -I` sees.

## AC coverage

| Id | Test(s) / check | Result |
| --- | --- | --- |
| AC-1 | `compact.test.ts` "round-trips a model, deriving each edge id from its ends" | PASS |
| AC-2 | `compact.test.ts` "groups nodes by type, flattens properties and writes triggers/updates on the target" | PASS |
| AC-3 | `compact.test.ts` "refuses %s" (9 cases); `validate-v6.test.ts` "refuses %s [AC-3]" (6 cases) | PASS |
| AC-4 | `split.test.ts` "keeps each relation with its owning node, even across files, and merges back" | PASS |
| AC-5 | `split.test.ts` "refuses a .json link, a node naming its own context, and an id in two files", "refuses bad links, mislabelled files and unreadable YAML"; `validate-v6.test.ts` "names the file of a split model's error" | PASS |
| AC-6 | `compact.test.ts` "points a 5.3 model's links at the YAML files", "still imports JSON"; `split.test.ts` "merges a 5.3 folder back unchanged"; `serialize.test.ts` migration tests; e2e "a 5.3 folder still opens" | PASS |
| AC-7 | `compact.test.ts` round trip (editor keeps both); `validate-v6.test.ts` "passes a State Machine…", "refuses states or transitions on a type other than an aggregate" | PASS: the `transitions` case was added after the check. The AC now says the validator rejects them. Like every other type-specific key, the editor's schema does not check them. |
| AC-8 | `validate-v6.test.ts` "refuses %s [AC-8]" (8 cases) | PASS |
| AC-9 | `compact.test.ts` "reads YAML 1.2…"; `validate-v6.test.ts` "reads YAML 1.2…" | PASS |
| AC-10 | e2e "the Project names the export and its file" (`.yaml`), "Save to folder writes a domain file and one file per context", "imports a split model's folder", "a 5.3 folder still opens", the rule round trip that re-imports the exported YAML; `source-folder.test.ts` "a 6.0 folder" block | PASS |
| AC-11 | `validate-split-parity.test.ts` "reports the same errors, warnings and integration lines", "judges a context at its own level…", "reports on a 5.3 file what it reports on the same model in 6.0, plus one warning to migrate" | PASS |
| AC-12 | `validate-split-parity.test.ts` "converts a 5.3 file to 6.0 that imports as the same model", "converts a 5.3 folder, moving each domain-file seam onto its owning node" | PASS |
| AC-13 | `split-example.test.ts` "merges into the whole model", "validates clean and equals the 5.3 model it was converted from", "is what splitting that model writes" | PASS: the clean-and-equal test was added after the check. |

## Recorded validator runs

- `validate.py examples/ride-hailing/domain.yaml`: 63 nodes, 78 edges, 0 errors and 4
  warnings, the same 4 as the 5.3 folder.
- `validate.py skills/event-storming/template.yaml`: 0 errors and 1 warning (open
  hotspots), the same as the 5.3 template. The template now carries a State Machine.
- `migrate.py examples/big.json`: the output has 0 errors and 9 warnings, the same as
  the input minus the warning to migrate.

## Known differences

- `migrate.py` and the editor write different YAML styles, for example `[a]` against
  `[ a ]`. Both read the same. The shipped example is the editor's output, so
  `split-example.test.ts` keeps it byte-exact.
- Edge ids differ between a model imported from 5.3 (stored ids) and the same model
  after a 6.0 round trip (derived ids). Version Compare between two such Snapshots
  shows every edge as changed. From the first 6.0 save on, the ids are stable.
