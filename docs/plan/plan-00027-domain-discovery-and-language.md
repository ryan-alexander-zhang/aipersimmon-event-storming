---
id: plan-00027-domain-discovery-and-language
type: plan
role: main
status: open
parent: decision-00017-a-model-splits-into-one-file-per-bounded-context
---

# Discover and replay a business scenario

The user approved the discovery, glossary and walkthrough plan on 2026-12-12.
Keep one model. Separate each context's vocabulary on disk so editing a term
does not rewrite the context map.

1. Reconstruct a real case, distinguish observations from intended changes and
   challenge the model with the smallest case that changes the outcome.
2. Extend the folder format. A context can link its language separately.
   The loader resolves links before validation. Single-file export embeds all
   terms. A new version keeps older readers from silently dropping links.
3. Give the modeler a searchable glossary and a way to replay chosen events in
   an explicit order, without modifying the global timeline or creating a second spec.

## Checks

- A legacy inline model and a split folder retain terms, avoided words, nodes
  and edges after import and export. Missing, shared, unsafe, mismatched and
  conflicting links fail. Python and the editor agree.
- Find a shared term across contexts, then inspect one context's definition.
- Play two selected events, skip unrelated events, then restore the timeline.
  Opening another model clears the selection.
- Import a temporary case with command or read-model IDs. Reject unknown
  links. Show one hop of alternatives and let the participant select each
  step, including retries, before comparing with the expected result.
