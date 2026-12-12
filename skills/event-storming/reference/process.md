# Phase 2 - Process

Goal: explain every event. What causes it, who decided, what information they needed, what reacts to it.

Adds: `command`, `policy`, `readModel`. Keep the phase 1 events and their `order` - do not renumber unless you add an event.

## Test the decision with examples

For each material change, pair the actor's intended result with an example and
the nearest case that would change it. Vary one fact at a time. Ask what the actor
knows at that instant and when the decision becomes binding. For many interacting
conditions, sketch a decision table and find gaps or conflicting rows. Keep the
answer at its owner. Examples used for discussion need no separate record.

For example, compare a request refused before acceptance with one accepted and
then failed by another party. What commitment survives, and who sees it?
Walk both paths to a final business outcome, including recovery when needed.

## Steps

Work event by event, in `order`. For each event ask the four questions:

1. **What command caused it?** Add `command --produces--> domainEvent`. If an outside system caused it instead: `command --handledBy--> externalSystem --emits--> domainEvent`, or just the external system emitting it. If time caused it - a deadline reached, a date arrived, a schedule fired - mark the event `temporal: true`; it needs no producer, and a fake `Clock` system is wrong (see `reference/dsl.md`). A timeout our own system runs is not temporal: the starting event triggers a policy that invokes the expiring command.
2. **Who issues that command?** A person or role -> `actor --issues--> command`. An outside system asking us to act (a provider callback we may still refuse) -> `externalSystem --issues--> command`. Nobody -> it is automatic, so a policy invokes it (step 4).
3. **What does the actor need to know first?** -> `readModel`, wired `domainEvent --updates--> readModel --informs--> actor`.
4. **What reacts to this event automatically?** -> `policy`, wired `domainEvent --triggers--> policy --invokes--> command`. If the reaction goes different ways depending on a condition, that one policy is the branch point: give it the `condition`, wire an `invokes` to each command, and put those commands in one `alternativeSet` so they read as alternatives instead of all firing. Two genuinely different rules are still two policies.

Validate the candidate at Process or its existing higher level.

## Policy parameters - do not skip

Every policy gets, when they exist:

- `condition` - the guard only, no "if": `"the rider has a valid payment method"`, `"retry attempts < maxRetries"`.
- `execution` - `automatic` (system reacts on its own) or `manual` (a human is asked to act).
- `parameters` - thresholds, limits and timing owned by this policy, as `{ "name": "...", "value": "..." }` string pairs.

Ask for the numbers. "Retry a few times" is not an answer: how many, how long between tries, then what? If the number is genuinely undecided, add a hotspot and leave the parameter out.

## Question bank

- What triggers `<command>` - a person or the system reacting?
- Which events happen because a date arrives, a window closes or a period ends - with nobody commanding them? (-> `temporal: true`)
- Who is allowed to do this? Are there several roles with different rights?
- What does `<actor>` look at before deciding?
- When `<event>` happens, what has to happen automatically?
- Under what condition does that reaction not fire?
- How long do we wait? How many times do we retry? What is the limit?
- Is this reaction automatic, or does someone have to click it?
- Does this reaction always do the same thing, or does it go different ways? What decides which way?
- Which command can fail, and what event does the failure produce? Is that failure event an alternative to the success one, or can both happen?

## Gate

- [ ] Identify which facts are fixed at commitment and which are checked again on action or retry. Change one between those instants. Explain the result to each role.
- [ ] For overlapping conditions, exhibit the winner or raise a question. For uncovered inputs, show the fallback or leave it undecided.

- [ ] Every `domainEvent` has an incoming `produces` or `emits`, or is marked `temporal`.
- [ ] Every `command` has an `issues` from an actor or an external system, or an `invokes` from a policy.
- [ ] Every actor decision that needs data has a read model informing it.
- [ ] Every policy has `execution`, plus `condition` and `parameters` where they exist. (Missing `execution` is a WARN here and an ERROR once the policy's context is at `design`.)
- [ ] Wherever one moment has several outcomes - a policy invoking several commands, a command producing several events - you asked whether they all happen or one happens instead of the others, and the alternatives share an `alternativeSet`. Nothing warns about this: a fan-out is often legitimate (saga steps all fire), so it is a question to ask, not a smell to flag.
- [ ] Reaction loops are intentional (the validator flags policy cycles - confirm each one is a real retry loop with a bound).
- [ ] No validation errors. Explain remaining warnings with the case that justifies them.
