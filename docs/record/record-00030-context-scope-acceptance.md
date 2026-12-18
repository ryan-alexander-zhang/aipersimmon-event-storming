---
id: record-00030-context-scope-acceptance
type: record
role: main
status: active
parent: plan-00029-context-scope
---

# Acceptance record: Context Scope

Acceptance evidence for [plan-00029](../plan/plan-00029-context-scope.md), which
implements [decision-00023](../decision/decision-00023-context-scope-replaces-focus-and-composes-with-the-walkthrough.md).
Verified 2026-12-18. An independent subagent checked each AC against the docs and the
tests (CLAUDE.md §7). It found AC-1 and AC-8 partial; both gaps were closed in this
session and re-run, as noted below.

## Gate results

- Unit: **492 passed** (`bun run test`, 31 files).
  - `focus.test.ts` "computeContextScope" replaces the tests of the two removed
    context functions.
  - `store.test.ts` "context scope [decision-00023]" replaces "bounded context
    focus", and gains the scoped walkthrough test.
- E2E: **114 passed** (`bun run test:e2e`).
  - The Focus test, the Context Map Focus test and the context-Isolate test were
    rewritten for the new behaviour, with the user's approval.
  - New: the walkthrough-in-scope test and the multi-context Context Map test.
- The wheel-zoom performance test failed once under full-suite load: its ratio was
  12.5 against a limit of 8. It passed 3 times alone, and in the final full run. The
  subagent traced every code path this change adds: with an empty scope, each returns
  early and keeps the identity of the values it hands on, so wheel zoom does no new
  work.
- `tsc --noEmit`, `bun run lint` and `bun run build` are clean.
- Coverage:
  - `focus.ts`: 100% line, 97.3% branch, 100% function.
  - `store.ts`: 98.9% line, 86% branch, 97.3% function. Its branch coverage was
    85.7% before this change; the new scope and walk code is fully covered, and the
    uncovered branches are older.
  - The UI is covered by e2e, per `vitest.config.ts`.

## AC coverage

| Id | Test(s) | Result |
| --- | --- | --- |
| AC-1 | `focus.test.ts` "keeps the members, their Ungrouped support and the far side…"; e2e "a context scope keeps the far side of a seam muted…" (survivors re-positioned, far side muted, members vivid) and "a context click keeps only its slice…" | PASS: the relayout assertion was added after the check. Band collapse itself is `computeIsolateLayout`'s, proven in `layout.test.ts` "isolate relayout". |
| AC-2 | `store.test.ts` "a click reads one context…"; e2e "a context click keeps only its slice…" | PASS |
| AC-3 | `store.test.ts` "Cmd/Shift-click adds a context and removes it again"; same e2e (Shift; Cmd shares the handler) | PASS |
| AC-4 | e2e "a context click keeps only its slice…" (toolbar names, clear button, Esc, empty-board click keeps) | PASS |
| AC-5 | e2e "a context scope keeps the far side of a seam muted, and element Isolate narrows inside it" | PASS |
| AC-6 | `store.test.ts` "walks only the context scope's events…", "starting a walkthrough leaves element isolate and keeps the context scope"; e2e "a walkthrough reads inside the context scope…" | PASS |
| AC-7 | same unit test and e2e | PASS |
| AC-8 | e2e "the Context Map selects the board's context scope…" and "a scope of several contexts keeps each one's neighbours on the Context Map" | PASS: the multi-context test was added after the check. |
| AC-9 | `store.test.ts` "drops a removed context and empties on setModel and clear"; "resets view-only state when a Project becomes active" | PASS |
| AC-10 | e2e "a context click keeps only its slice…" (menu item gone; a click hides rather than dims) | PASS |
