---
id: decision-00022-dsl-6-compact-yaml-and-aggregate-state-machines
type: decision
role: main
status: active
parent: decision-00017-a-model-splits-into-one-file-per-bounded-context
---

# DSL 6.0: a compact YAML file, relations on their owning node, and Aggregate State Machines

> Changes the file format of [decision-00017](./decision-00017-a-model-splits-into-one-file-per-bounded-context.md):
> the split stays, but a relation is no longer placed by where its two ends live.

## Context

A model file is too large for an agent to read. In creator-agency-operations (CAO),
the Payment context file is 4206 lines and 37146 tokens (tiktoken `o200k_base` as a
proxy). Its 392 edge objects are 48% of those tokens. Each one repeats `id`,
`source`, `target` and `relation`, and every node repeats `id`, `type` and
`properties`.

Changing the modelling language does not help. CAO tried the same slice as BPMN
without diagram interchange plus PlantUML: 98% of the current size, and 165% with it.
The cost is in how relations are encoded.

A prototype in CAO (`refactor/process-notation-demo`, commit 69465513c) converts each
context file to a compact YAML form and back without loss. Payment goes from 37146 to
17150 tokens. All six CAO contexts go from 144197 to 66946. The same compact shape
written as JSON measures 19721 tokens for Payment.

Two more gaps showed up:

- **Cross-context edges have no home but the domain file.** CAO's `domain.json`
  holds 196 of them, because a context file may not reference another file.
- **There are no states.** In CAO's Payment, the states `OPEN`, `VOID_REQUESTED` and
  `VOIDED` had to be guessed from constraint labels.

Confirmed with the user, 2026-12-18 (via cao-sdlc, then in this session): YAML,
`triggeredBy` and `updatedBy` on the target, the State Machine in the same release,
and a structured transition.

## Decision

### 1. One file is YAML, with nodes grouped by type and keyed by id

```yaml
version: "6.0"
meta: { name: Order Fulfilment, level: design, createdAt: "2026-08-17T00:00:00Z" }
contexts:
  - { id: ord, name: Ordering, order: 0, subdomain: { name: Ordering, type: core } }
contextRelationships:
  - { id: cr-1, source: ord, target: pay, type: customerSupplier }
events:
  ord-e-placed:
    label: Order Placed
    context: ord
    order: 0
commands:
  ord-c-place:
    label: Place Order
    context: ord
    produces: [ ord-e-placed ]
```

- The groups are `events`, `commands`, `actors`, `readModels`, `policies`,
  `aggregates`, `constraints`, `externalSystems`, `hotspots` and `opportunities`.
  The group gives the type and the key gives the id.
- The node's properties sit on the node itself, beside `label`, `context` and
  `order`. There is no `properties` object.
- A policy's `parameters` is a map from name to value, and every value is a string.
- `contexts` and `contextRelationships` keep their 5.3 shape.
- YAML is read as YAML 1.2. A word like `on`, `no` or a date stays a string; only
  `true` and `false` are booleans.

### 2. A relation is a list of ids on the node that owns it

There is no `edges` array and there are no edge ids. A relation is written on its
source node, under the relation's name. There are two exceptions:

| relation | written on | key |
| --- | --- | --- |
| `triggers` | the policy | `triggeredBy: [event ids]` |
| `updates` | the read model | `updatedBy: [event ids]` |

So a policy shows what starts it, and a read model shows what feeds it. Every
other relation is written on its source, under its own name.

The editor still needs an id for each relation, so it derives one from the
relation's ends: `<source>:<relation>:<target>`. The same relation therefore gets
the same id on every import, and Version Compare stays stable across saves.
Listing an id twice under one key is an ERROR.

### 3. A split model keeps each relation in its owning node's file

The folder layout of decision-00017 stays, in YAML: `domain.yaml`,
`contexts/<id>.yaml` and `language/<id>.yaml`. Links must end in `.yaml`.

The placement rule changes. A relation lives with the node that owns it, in that
node's file. The ids it lists may be in any file of the folder. So a seam between
two contexts lives in one of the two Context Files:

- an event in Billing that triggers a policy in Payment: in Payment's file, on the
  policy;
- a command in Payment handled by an external system in Platform: in Payment's file,
  on the command.

`domain.yaml` only holds relations owned by its own nodes: the Ungrouped nodes and
the nodes of contexts that have no link. Ids stay unique across the folder.

### 4. An Aggregate may carry a State Machine

```yaml
aggregates:
  pay-ag-payment:
    label: Payment
    states: [ OPEN, VOID_REQUESTED, VOIDED ]
    transitions:
      - { command: pay-c-open-payment, event: pay-e-payment-opened, to: OPEN }
      - { from: OPEN, command: pay-c-void-payment, guard: [ pay-cons-voidable ], event: pay-e-void-requested, to: VOID_REQUESTED }
      - { from: OPEN, command: pay-c-void-payment, guard: [ pay-cons-voidable ], event: pay-e-payment-voided, to: VOIDED }
      - { from: VOID_REQUESTED, command: pay-c-complete-void, guard: [ pay-cons-void-complete ], event: pay-e-payment-voided, to: VOIDED }
```

- `states` lists the state names. A name is unique within its Aggregate.
- A transition reads: in state `from`, `command` passes its `guard` constraints,
  emits `event`, and the Aggregate is in state `to`.
- A transition without `from` creates the Aggregate in state `to`.
- One command with two possible outcomes is two transitions.
- A transition only refers to the model. It does not restate a label or a rule.
  So the validator checks that it agrees with the relations:
  - `from` and `to` are among `states`;
  - `command` is a command handled by this Aggregate;
  - `event` is a domain event that this Aggregate emits or the command produces;
  - each `guard` is a constraint on the command.

  Any of these failing is an ERROR. A business-rule number such as BR-109 belongs in
  the guard constraint's text, not in the transition.
- `states` and `transitions` are legal on an Aggregate only. `transitions` needs
  `states`.

### 5. The editor reads every older file and writes 6.0

- **Import** reads a 6.0 YAML file and every older JSON file, 5.3 included.
- **Import folder** reads a folder with `domain.yaml`, or a 5.3 folder with
  `domain.json`.
- **Export** writes one 6.0 YAML file, and **Save to folder** writes a 6.0 folder.
- Saving a 5.3 folder adds the YAML files beside the JSON ones, because the editor
  never deletes files. From then on `domain.yaml` is the one that is read.
- A context's 5.3 link `contexts/pay.json` becomes `contexts/pay.yaml`.
- The editor keeps the State Machine through import and export. It does not show
  it or edit it.

### 6. The skill writes 6.0 and converts 5.3

- `validate.py` reads 6.0 YAML. A 5.3 JSON file still validates, with a WARN to
  migrate.
- `migrate.py` converts a 5.3 file or folder to 6.0. It moves each cross-context
  edge from the domain file onto its owning node.
- Both need PyYAML. Without it they stop with an install hint.

## Alternatives rejected

**Every relation on its source.** This is one rule instead of two, but a policy then
shows nothing about what starts it. A reacting context would also not hold its own
subscriptions.

**Compact JSON.** It needs no new dependency, but it is 15% larger than YAML for
the same file, and agent reading cost is the reason for this change.

**An arrow string per transition** (`OPEN --pay-c-void-payment [g] / e--> VOIDED`).
It is shorter, but the TypeScript editor, the Python validator and CAO's JavaScript
validators would each need their own parser for it.

**A State Machine outside the Aggregate.** The states belong to one consistency
boundary. A separate section would only repeat the Aggregate's id.

**Keeping edge ids.** CAO cites none of them outside the model. Ids derived from the
relation's ends do everything stored ids did for the editor.

## Consequences

- `DSL_VERSION` and `grammar.json` `dslVersion` become `6.0`. A file or folder
  saved in 6.0 cannot be read by an editor older than this change.
- `web/` adds the `yaml` package, and the skill's scripts add PyYAML.
- The in-memory `Model` keeps nodes and edges. Only the file encoding changes, so
  the board, health, Context Map and Compare are untouched.
- `examples/ride-hailing/` and the skill's template move to 6.0. The single-file
  examples stay in their older JSON and keep proving that older files import.
- In CAO, the domain file's 196 cross-context edges move into the Context Files.
