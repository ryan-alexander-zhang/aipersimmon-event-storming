# DSL v6.0 - full grammar

`scripts/grammar.json` is the machine-readable copy of the element types, level gating,
edge rules and context-relationship types below - it is what `scripts/validate.py`
enforces, and what the editor's own test suite checks itself against. The tables here
are for reading; if one ever disagrees with the JSON, the JSON is right and the
validator will say so.

## Contents
- File shape
- Element types
- Node keys per type (all special parameters)
- Timeline order
- Temporal events (time is the producer)
- Relations (edge rules)
- Alternative sets (things that happen instead of each other)
- State machines (an aggregate's states and transitions)
- Contexts and context relationships
- Integration style (read from the seams)
- Split models (one file per context)
- Level gating
- Migrating a 5.3 file
- Id and label conventions
- Common errors

## File shape

A model is YAML. Nodes are grouped by type and keyed by id. A node's keys sit on it
directly, and each relation is a list of ids on the node that owns it. There is no
`edges` list and there are no edge ids.

```yaml
version: "6.0"
meta: { name: Order Fulfilment, level: design, createdAt: "2026-08-17T00:00:00Z" }
contexts:
  - id: ord
    name: Ordering
    order: 0
    subdomain: { name: Ordering, type: core }
    purpose: Turn a customer's intent into a confirmed, payable order.
    language:
      - { term: Order, meaning: A basket the customer has committed to pay., avoid: [ cart, basket ] }
contextRelationships:
  - { id: cr-1, source: ord, target: pay, type: customerSupplier }
events:
  ord-e-placed: { label: Order Placed, context: ord, order: 0 }
commands:
  ord-c-place: { label: Place Order, context: ord, produces: [ ord-e-placed ] }
```

- `version` must be the string `"6.0"` - quote it, or YAML reads a number.
- `meta.level` is one of `big-picture` | `process` | `design`. It is the view filter and the ceiling of every context's level: raise it as phases complete. See Level gating.
- `meta.createdAt` is an ISO 8601 string.
- `contexts` and `contextRelationships` are lists; both may be empty or left out.
- The node groups are `events`, `commands`, `actors`, `readModels`, `policies`, `aggregates`, `constraints`, `externalSystems`, `hotspots`, `opportunities`. The group gives the type, the key gives the id. Leave out a group with no nodes. An id appears in one group only.
- Every node needs `label`. `context` names its bounded context; leave it out for an Ungrouped node.
- No positions. Layout is computed from `order` and the relations.
- The file is read as YAML 1.2: only `true` and `false` are booleans; `on`, `no` and dates stay strings. A key written twice in one map is an ERROR.

## Element types

| type | means | note |
| --- | --- | --- |
| `domainEvent` | something that happened, past tense | the spine; carries `order` |
| `command` | an intent, present tense | |
| `actor` | person or role issuing a command | |
| `readModel` | the information an actor needs to decide | |
| `policy` | "when X happened, do Y" | carries `condition`, `execution`, `parameters` |
| `aggregate` | consistency boundary handling a command | design output |
| `constraint` | precondition that must hold to run a command | design input; carries `rule` |
| `externalSystem` | outside system, black box | can issue and handle commands, and emit events |
| `hotspot` | conflict, question or risk on any element | carries `state`, `kind`, `priority`, and once closed `resolution` + `resolvedAt` |
| `opportunity` | idea or value to pursue on any element | positive counterpart of hotspot |

## Node keys per type

Beside `label`, `context`, `order` and its relations, a node may carry these keys. Each is optional, but only legal on its own type.

| key | type | values | only on |
| --- | --- | --- | --- |
| `description` | string | free text, one or two sentences | any type |
| `pivotal` | boolean | `true` = one of the few key events | `domainEvent` |
| `temporal` | boolean | `true` = raised by time passing: a deadline reached, a date arrived, a schedule fired. Needs no producer | `domainEvent` |
| `state` | enum | `open` \| `resolved` (absent = open) | `hotspot` |
| `kind` | enum | `conflict` \| `question` \| `risk` | `hotspot` |
| `priority` | enum | `low` \| `medium` \| `high` | `hotspot` |
| `resolution` | string | what closed it: the answer, the decision, the mitigation (or "accepted"). Beside `description`, never over it - the description holds the question and has to survive being answered | `hotspot` |
| `resolvedAt` | string | ISO timestamp of when it was resolved. Reverting `state` to `open` leaves it: it *was* resolved then | `hotspot` |
| `condition` | string | the guard, no "if": `"retry attempts < maxRetries"` | `policy` |
| `execution` | enum | `automatic` \| `manual` | `policy` |
| `parameters` | map | name to value, every value a string: `{ maxRetries: "3" }` | `policy` |
| `alternativeSet` | string | shared key; members happen instead of each other, at most one of them does | `domainEvent`, `command` |
| `rule` | string | the invariant itself: `"total <= credit limit"` | `constraint` |
| `states` | list | the aggregate's state names, each once | `aggregate` |
| `transitions` | list | see State machines | `aggregate` |

Policy full form:

```yaml
policies:
  pay-p-retry:
    label: Retry Payment Policy
    context: pay
    description: When a payment fails, charge again.
    condition: retry attempts < maxRetries
    execution: automatic
    parameters: { maxRetries: "3", backoff: 1h }
    triggeredBy: [ pay-e-failed ]
    invokes: [ pay-c-charge ]
```

`description` is the prose "when X, do Y". `condition` is the guard only. `parameters` are the named numbers inside the condition or description - name every threshold, timeout, limit and retry count you hear.

## Alternative sets - things that happen instead of each other

A fork is not drawn on this board (the layout is banded and `order`-driven), so it is written down: give each outcome the same `alternativeSet` key and at most one of them happens.

```yaml
events:
  pay-e-captured: { label: Payment Captured, order: 4, alternativeSet: charge-outcome }
  pay-e-declined: { label: Payment Declined, order: 4, alternativeSet: charge-outcome }
```

- Only `domainEvent` and `command` can be in a set - the two types that represent something happening at a moment. Not an aggregate, not a policy, not a read model.
- Membership is the key alone. It does not come from edges or from `order`, so it works at Big Picture where there are no commands, for a fact arriving from outside, and for a deadline elapsing.
- Mixing the two types in one set is legal: `Confirm Booking` (command) and `Hold Expired` (event) are one fork.
- A set needs at least two members; the validator warns about a set of one (usually a typo in the key). Nothing warns about a *missing* set - a moment with several outcomes is often legitimately "all of them" (saga steps), so declaring a fork is your statement, never an inference.
- The key is a slug you choose, same style as node ids: `charge-outcome`, `review-route`.
- Where a policy branches, the set goes on the **commands it invokes** and `condition` says which way it goes; the policy itself carries no marker.

Constraint full form:

```yaml
constraints:
  ord-cons-stock: { label: Item in stock, context: ord, description: Why it exists., rule: requested quantity <= available stock }
```

Hotspot full form:

```yaml
hotspots:
  ord-h-tax:
    label: Which tax rules apply abroad?
    context: ord
    kind: question
    priority: high
    state: open
    description: Blocks pricing.
    annotates: [ ord-c-place ]
```

## State machines - an aggregate's states and transitions

An aggregate may list the states it moves through and the transitions between them.
A transition only refers to the model by id. It never restates a label or a rule.

```yaml
aggregates:
  pay-ag-payment:
    label: Payment
    states: [ OPEN, VOID_REQUESTED, VOIDED ]
    transitions:
      - { command: pay-c-open, event: pay-e-opened, to: OPEN }
      - { from: OPEN, command: pay-c-void, guard: [ pay-cons-voidable ], event: pay-e-void-requested, to: VOID_REQUESTED }
      - { from: OPEN, command: pay-c-void, guard: [ pay-cons-voidable ], event: pay-e-voided, to: VOIDED }
      - { from: VOID_REQUESTED, command: pay-c-complete-void, guard: [ pay-cons-void-complete ], event: pay-e-voided, to: VOIDED }
```

- Read a transition as: in state `from`, `command` passes its `guard` constraints, emits `event`, and the aggregate is now in state `to`.
- A transition without `from` creates the aggregate.
- A command with two possible outcomes is two transitions, one per event.
- `command`, `event` and `to` are required; `from` and `guard` are optional.
- Each of these is an ERROR when it fails:
  - `from` and `to` are among `states`, and no state is listed twice.
  - `command` is a command handled by this aggregate (`handledBy`).
  - `event` is a domain event this aggregate `emits`, or that the command `produces`.
  - each `guard` id is a constraint on the command (`constrainedBy`).
- A business-rule number such as BR-109 goes in the guard constraint's `description` or `rule`, not in the transition.
- Write a state machine when the business names the states: they appear in the people's own words, or in constraint labels such as "Payment is open". Leave it out otherwise.

## Timeline order

- `order` is an integer on `domainEvent` only. Never put `order` on other types.
- It is one global sequence across all contexts, starting at 0. Contexts do not restart it.
- Equal `order` = events at the same point on the timeline. It says nothing about exclusivity: genuinely concurrent events and mutually exclusive outcomes both sit there. An `alternativeSet` is what says "one of these" (see below), and its members may even sit at different `order` values when one branch resolves later.
- Gaps are allowed but keep it dense; renumber when you insert events.
- Every `domainEvent` should have an `order`.

## Temporal events - time is the producer

An event nothing commands and no outside system sends - `Billing Month Ended`,
`Hold Expired`, `Review Window Closed` - is raised by time passing. Mark it:

```yaml
events:
  bil-e-month-ended: { label: Billing Month Ended, order: 0, temporal: true }
```

- A temporal event needs no incoming `produces` or `emits` - the validator and the
  editor's health check both exempt it. Everything else is ordinary: it carries
  `order`, may be `pivotal`, may join an `alternativeSet`, and `triggers` policies.
- Do **not** invent a `Clock` or `Scheduler` external system to produce it. An
  external system is a real outside integration; a calendar is not, and the fake
  node shows up as a context seam that does not exist.
- A timeout the system itself runs is **not** temporal - it is a reaction with the
  numbers on the policy: `Booking Held --triggers--> Hold Expiry Policy` (condition
  `not confirmed within holdWindow`, parameter `holdWindow`) `--invokes--> Expire
  Hold --produces--> Hold Expired`. Use `temporal` only where the clock itself is
  the source.

## Relations

A relation is a list of ids under the relation's name, on its owning node. The owner is
the source, except for `triggers` and `updates`, which are written on their target:

| relation | source -> target | written on | key |
| --- | --- | --- | --- |
| `issues` | actor -> command, externalSystem -> command | source | `issues` |
| `produces` | command -> domainEvent | source | `produces` |
| `constrainedBy` | command -> constraint | source | `constrainedBy` |
| `handledBy` | command -> aggregate, command -> externalSystem | source | `handledBy` |
| `emits` | aggregate -> domainEvent, externalSystem -> domainEvent | source | `emits` |
| `triggers` | domainEvent -> policy | the policy | `triggeredBy` |
| `invokes` | policy -> command | source | `invokes` |
| `updates` | domainEvent -> readModel | the read model | `updatedBy` |
| `informs` | readModel -> actor | source | `informs` |
| `annotates` | hotspot -> any type | source | `annotates` |
| `highlights` | opportunity -> any type | source | `highlights` |

So a policy shows what starts it (`triggeredBy`) and a read model what feeds it
(`updatedBy`). Writing `triggers` or `updates` on an event is an ERROR, as is a key the
node's type cannot own, or an id listed twice in one list.

Nothing else connects. There is no event -> event, command -> command, or policy -> event edge; chain them: event `triggers` policy `invokes` command `produces` event.

Causal spine:
- Process level: `command --produces--> domainEvent`.
- Design level: refine it to `command --handledBy--> aggregate --emits--> domainEvent`. Keeping the `produces` edge as well is allowed.
- No aggregate for a step (an external system does the work): `command --handledBy--> externalSystem --emits--> domainEvent`.

Relations cross contexts freely - that is how seams show up.

## Contexts and context relationships

- `contexts[].order` sets left-to-right reading order of the map, starting at 0.
- `subdomain` is the business capability the context realises: `{ "name": "...", "type": "core" | "supporting" | "generic" }`. `name` is required and defaults to the context's name; `type` is optional. One context realises one subdomain, and no two contexts may name the same one (compared case-insensitively) - an ERROR at any level. At `design` every context must have a `subdomain` with a `type` - an ERROR; below design both are optional, because the boundaries are not drawn yet.
- `purpose` is one sentence: the business problem the context solves. At `design` every context must have one - an ERROR. When present it must be a non-empty string.
- `language` is optional: the terms that mean something specific inside this context, `[{ "term": "...", "meaning": "...", "avoid": ["..."] }]`, `term` and `meaning` non-empty. A term may appear only once per context (compared case-insensitively) - an ERROR. The same term in two contexts with different meanings is allowed: it is the reason the boundary exists (`reference/context-map.md`, B1).
- `avoid` is optional on a term: the words this context does not use for it - rejected synonyms, the names people reach for by mistake. Only words someone can search code and docs for; an explanation of what the term does not mean goes in `meaning`. A word listed twice for one term, or an `avoid` word that is itself a `term` of the same context, is an ERROR (the context would both use and forbid it).
- `level` is optional on a context: how far that context has been taken (`big-picture` | `process` | `design`). Absent, it is at `meta.level`; above `meta.level`, it is capped there (not an error). See Level gating.
- `bigBallOfMud` is an optional boolean on a context: Evans's designation for a model that is a recognised mess - draw the boundary, mark it, do not let its model propagate. It marks the context itself, never a relationship; downstreams usually defend with `acl`. Orthogonal to `subdomain`: a muddy context still realises one subdomain, and the other capabilities it covers are recorded as hotspots.
- `nodes[].context` is optional; a node without it is Ungrouped. Any `context` you use should be declared in `contexts`.
- `contextRelationships[].type` is one of `partnership`, `sharedKernel`, `customerSupplier`, `conformist`, `acl`, `openHostService`, `publishedLanguage`, `separateWays`. `source` = upstream, `target` = downstream. One pair may carry several. See `reference/context-map.md` for when to use which.

## Integration style - read from the seams

A seam is a relation whose ends lie in two contexts, neither an actor, that is not `annotates` or `highlights`. The style of a Context Relationship is never written on it; the validator derives it from its pair's seams and prints it as `INFO integration: ...`:

| Relation across contexts | Style | Upstream is the context of the |
| --- | --- | --- |
| `triggers`, `updates`, `emits` | events | source (the other side reacts to it) |
| `invokes`, `handledBy`, `produces`, `issues`, `constrainedBy` | api | target (the other side calls it, or reads its state synchronously) |

A directional relationship (`source` = upstream) whose pair has a seam making the declared upstream depend on the declared downstream gets `WARN reversed dependency`. A pair passes when any of its relationships points the derived way; `partnership`, `sharedKernel` and `separateWays` are never checked. A pair whose seams depend both ways gets `WARN mutual dependency` instead, unless it declares `partnership` or `sharedKernel` - DDD's names for mutual reliance, which the teams must accept openly. A relationship in each direction does not silence it: that states the cycle twice. Straighten one direction (one side calls, the other replies on that channel), declare the partnership, or merge the two (B5 in `reference/context-map.md`).

## Split models - one file per context

A model may live in a folder: `domain.yaml` plus optional graph and language files per context. A context that carries `file` (a path relative to `domain.yaml`) keeps its nodes in that file; a context without it keeps them inline. No `file` anywhere is an ordinary single-file model.

```text
<slug>/
  domain.yaml        # version, meta, contexts (+ file), contextRelationships,
                     # Ungrouped nodes and inline contexts' nodes
  contexts/ord.yaml  # context: ord, then its node groups
  language/ord.yaml  # context: ord, then language: [ { term, meaning } ]
```

```yaml
# contexts/pay.yaml
context: pay
policies:
  pay-p-charge:
    label: Auto-Charge Policy
    triggeredBy: [ ord-e-placed ]   # an event in contexts/ord.yaml
    invokes: [ pay-c-charge ]
```

- **Membership is the file.** A node in a context file has no `context` key - writing one is an ERROR. A node in `domain.yaml` may only name a context that has no `file`.
- **A relation lives with its owning node, in that node's file.** The ids it lists may be in any file of the folder, so a seam sits in the context file of the node that owns it: an event in Ordering triggering a policy in Payment is written on the policy, in Payment's file.
- **Language.** On the context in `domain.yaml`, set `languageFile: language/ord.yaml` instead of inline `language`. The file holds exactly `context` and `language`. Keep terms out of graph files. A merged export embeds every term and removes both links.
- **Ids are unique across all files**; `order` stays one global sequence across them.
- **`file`** is relative, stays inside the folder, ends `.yaml`, is not `domain.yaml`, and no two contexts share one. Default `contexts/<context id>.yaml`.
- Validate the folder with `validate.py <slug>/domain.yaml`; errors name the file they are in.

Split when the user agrees after the Context Map; Big Picture stays one file, because there are no contexts to split by yet. To split: give every context a `file`, move its nodes (dropping `context`) with their relations into that file, move its language into its linked language file, and leave everything else in `domain.yaml`.

## Level gating

Each node is judged at its **effective level**: its context's `level`, capped by `meta.level`; an Ungrouped node is at `meta.level`. The effective level decides which node types it may be:

| level | allowed types |
| --- | --- |
| `big-picture` | actor, externalSystem, domainEvent, hotspot, opportunity |
| `process` | + command, policy, readModel |
| `design` | + constraint, aggregate |

Levels are cumulative. Raising the level never removes anything.

Everything else that depends on level also uses the effective level, element by element: at `design` a context needs a typed `subdomain` and a `purpose`, a policy needs `execution` (an ERROR at design, a WARN below), and aggregates are checked for guards; at `big-picture` events are never orphans. So a design model can hold a context still at `big-picture` - it is not dragged to the design requirements, and its events, actors and hotspots stay legal. A split model behaves exactly like the same model in one file.

## Migrating a 5.3 file

DSL 5.3 was JSON with `nodes` and `edges` lists. Convert a file or a folder once:

```text
python3 scripts/migrate.py model.json model.yaml
python3 scripts/migrate.py <slug>/domain.json <slug>     # writes domain.yaml beside it
```

It moves each relation onto its owning node, so a 5.3 domain file's cross-context
edges land in the context files. Edge ids are dropped. `validate.py` still reads a 5.3
file and warns that it should be migrated. The editor imports both.

## Id and label conventions

- Ids are stable, lowercase, hyphenated, unique across nodes. Relations have no ids.
- Node pattern `<ctx>-<tag>-<slug>`: `e` event, `c` command, `p` policy, `ag` aggregate, `cons` constraint, `rm` read model, `ex` external system, `h` hotspot, `op` opportunity, actors plain (`ord-customer`).
- Context relationship pattern `cr-<nn>`.
- Labels: events past tense, naming the business fact (`Order Placed`, not `Order Created`; see E1-E5 in `reference/big-picture.md`), commands imperative (`Place Order`), policies end in `Policy`, read models end in `View`, hotspots are the open question itself.

## Common errors

- `order` on a command or read model - only events carry it.
- `temporal` on a command or policy - only events are raised by time.
- A `Clock`/`Scheduler` external system emitting deadline events - mark the events `temporal` instead.
- `condition` on a constraint, or `rule` on a policy - swapped.
- `parameters` values as numbers - quote them: `{ maxRetries: "3" }`.
- `triggers` on an event or `updates` on an event - write `triggeredBy` on the policy, `updatedBy` on the read model.
- `version: 6.0` unquoted - YAML reads a number; write `"6.0"`.
- A transition naming a command the aggregate does not handle, or an event neither it emits nor the command produces.
- A relation the type pair does not allow (`policy -> domainEvent`, `command -> command`).
- A node type not allowed at its effective level - for example a command in a context still at `big-picture`.
- A design-level policy without `execution`.
- A `separateWays` pair that shares a seam or carries another relationship - the model says both that they do not integrate and that they do. Use the relationship the seams show, or remove the seam.
- In a split model: a `context` key on a node in a context file, or a `.json` link.
- `context` id that is not declared in `contexts`.
- A design-level context without `purpose`, a term listed twice in one context's `language`, or an `avoid` word that is a term of the same context.
- Two events with the same `order` that are not actually concurrent.
