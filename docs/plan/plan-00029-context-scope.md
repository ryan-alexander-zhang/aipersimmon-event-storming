---
id: plan-00029-context-scope
type: plan
role: main
status: resolved
parent: decision-00023-context-scope-replaces-focus-and-composes-with-the-walkthrough
---

# Plan: Context Scope

Implements [decision-00023](../decision/decision-00023-context-scope-replaces-focus-and-composes-with-the-walkthrough.md).
Terms follow [CONTEXT.md](../../CONTEXT.md).

The scope is computed in one pure function and fed into the board's existing hide
and relayout path (`isoNodeIds`, then `computeIsolateLayout`). Element Isolate and
the Walkthrough compute their own slice over the scoped graph instead of the whole
one. Nothing new is stored in the model.

## Acceptance criteria

| Id | Given / When / Then |
|---|---|
| AC-1 | Given a board with three contexts, when a context chip is clicked, then only that context's members, their Ungrouped support and the far side of its seams remain, re-laid out with empty bands collapsed, and the far-side elements are drawn muted. |
| AC-2 | Given a scope of one context, when another chip is clicked, then the scope is that other context alone; when the only selected chip is clicked again, the whole board returns. |
| AC-3 | Given a scope of one context, when a second chip is Cmd-clicked or Shift-clicked, then both contexts' slices remain; Cmd-clicking one of them again removes it. |
| AC-4 | Given a non-empty scope, then the toolbar names its contexts, and its clear button, or Esc, empties it; a click on empty board does not. |
| AC-5 | Given a scope, when element Isolate is turned on, then its neighbourhood contains only elements the scope keeps; Esc leaves Isolate first and keeps the scope. |
| AC-6 | Given a scope, when a walkthrough starts, then its steps are the scope's member events in Timeline order, the scope stays, and each step shows only scoped elements; with no scope it behaves as today. |
| AC-7 | Given a running walkthrough, when the scope changes, then the walkthrough restarts at the first event of the new scope. |
| AC-8 | Given the Context Map, when contexts are clicked (with the same Cmd/Shift rule), then the board's scope is the same set, and the map keeps them, their one-hop neighbours and those relationships vivid. |
| AC-9 | Given a context in the scope, when it is removed, then it leaves the scope; when another model is loaded, the scope is empty. |
| AC-10 | The chip menu no longer offers "Isolate this context", and nothing dims the board without hiding. |

## Phase 1 - the slice

| # | Task | Verify |
|---|---|---|
| P1.1 | `focus.ts`: `computeContextScope(contextIds, nodes, edges)` returning the kept node ids and the far-side ids. It replaces `computeContextFocus` and `computeContextNeighborhood`. | unit: AC-1 members, Ungrouped support, far side, two contexts, empty scope |
| P1.2 | `store.ts`: `contextScope: string[]` with `selectContext(id, additive)` and `clearContextScope()`. Remove `focusedContext`, `setFocusedContext`, `isolateContext` and the context anchor kind. Removing a context and `setModel`/`clear` update the scope. `startWalkthrough` keeps the scope. | unit store.test: AC-2, AC-3, AC-9 |

## Phase 2 - the board

| # | Task | Verify |
|---|---|---|
| P2.1 | `editor.tsx`: the scope drives `isoNodeIds`. Element Isolate and the Walkthrough compute their slice over the edges among scoped elements. Far-side elements get the muted CSS. Esc order: element Isolate, then the scope. A click on empty board keeps the scope. The camera fits the slice when the scope changes. | e2e: AC-1, AC-4, AC-5 |
| P2.2 | `board-chrome.tsx`: chip click and Cmd/Shift-click; selected ring; remove the menu item. `toolbar.tsx`: the scope chip with clear. | e2e: AC-2, AC-3, AC-4, AC-10 |
| P2.3 | Walkthrough: steps from the scope; restart when the scope changes. | unit store.test and e2e: AC-6, AC-7 |
| P2.4 | `context-map-canvas.tsx`: clicks set the scope; vivid set over all selected contexts. | e2e: AC-8 |

## Phase 3 - docs

| # | Task | Verify |
|---|---|---|
| P3.1 | `CONTEXT.md`: **Context Scope** replaces **Bounded Context Focus**; **Isolate** element-only; **Reading Scope** within the scope. Notes pointing at decision-00023 in spec-00010, us-00024, us-00029, spec-00005 and design-00003. | review against the decision |

## Out of scope

- Keeping a scope across a reload. It is a transient view, as Focus was.
- Scoping by anything other than contexts, such as a subdomain type; the filter
  covers attribute-based hiding.
- The reaction-cycle warning count changing with edge order, which cao-sdlc
  reported. That is a separate issue.

## Acceptance path

`resolved` only when, per [DEVELOPMENT.md](../../DEVELOPMENT.md) and CLAUDE.md §7:

- All phases done; `tsc`, `bun run lint` and `bun run build` clean; unit and e2e
  green; new code at 90% line, branch and function coverage.
- A subagent checks every AC against a passing test, and the result is a
  `docs/record/` acceptance checklist.
