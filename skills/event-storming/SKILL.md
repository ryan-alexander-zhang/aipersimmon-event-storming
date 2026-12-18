---
name: event-storming
description: Discover a business process with domain experts or build, extend, review and validate an EventStorming model for the editor. Use for business events, process design, bounded contexts and aggregate boundaries.
---

# EventStorming

Use the model to explain a concrete business outcome. The interview produces a draft.
The people who own the work confirm the story, its exceptions and what should change.

## Start with a case

Ask who loses what today, how they cope and what would count as improvement.
Would changing an existing practice achieve that result? Compare doing nothing
and the simplest viable change before accepting a proposed feature.
Let the affected roles retell one occurrence from trigger to consequence.
Separate what they observed, what you infer and what they want to change.
Code can establish current behavior. Ask who wants it preserved.

## Work one phase at a time

Read [the DSL](reference/dsl.md) before writing. Load only the relevant guide.
Start with the Big Picture event spine. Grow one model in place, preserving mature
contexts. For an extension, revisit the affected path and its handoffs.

| Phase | What the user confirms |
|---|---|
| [Big Picture](reference/big-picture.md) | Current story, pivotal events, alternate outcomes and unresolved questions |
| [Process](reference/process.md) | Target story, actors, decisions, information, commands and consequences |
| [Design](reference/design.md) | Which invariants must hold together, who enforces them and how failures converge |
| [Context Map](reference/context-map.md) | Language boundaries, responsibilities, dependencies and direction |

Run Context Map any time after Big Picture. For a direct Design request, explore
Process and Design together and confirm both in order. Stop at the requested phase.
Validate the candidate at the target level. Advance after confirmation. Preserve
the levels of unrelated contexts. Context Map alone changes no level.

## Interview and challenge

1. Show the affected story as a short sequence in domain language. Explain disputed
   classifications using the relevant event, boundary or aggregate heuristic.
2. Pick the smallest change in facts or timing that could change the result. Replay
   both paths. Ask at most four unresolved questions per round with options, reasons
   and room for another answer. Never infer approval from an existing implementation.
3. Capture disputed outcomes as hotspots. Name the decision owner and the
   case separating the options. Ask that owner. Leave affected work open until
   settled. Preserve the answer and retrace any invalidated paths.
4. After every write run `python3 <skill-dir>/scripts/validate.py <model.yaml>`
   (use `domain.yaml` for a folder; it needs PyYAML). Fix errors. Investigate warnings with the affected
   roles. Report assumptions, outstanding hotspots, warnings and changes by type.
5. Before asking for phase confirmation, replay each case from starting facts
   through the decision and its owner to the observed result. Point to the
   supporting model elements. Change one fact and predict the different result.
   A path that cannot explain the difference goes back to its first gap.
   Show this comparison in the conversation. Reuse cases instead of copying them.

## Files

Default to `<slug>.eventstorming.yaml`. After the Context Map, offer a split folder
with `domain.yaml`, `contexts/` and `language/`. Use **Import a model folder** for a
folder and **Import a model file** for a standalone export. See [template](template.yaml).
Convert a 5.3 JSON model once with `scripts/migrate.py` before editing it.
