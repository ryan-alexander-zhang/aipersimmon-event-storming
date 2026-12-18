---
id: decision-00023-context-scope-replaces-focus-and-composes-with-the-walkthrough
type: decision
role: main
status: active
parent: spec-00010-bounded-context-focus
---

# Context Scope: clicking contexts hides and re-lays out the board, and the Walkthrough reads inside it

> Supersedes, for the board's reading modes, "Focus dims, never hides"
> ([spec-00010](../spec/spec-00010-bounded-context-focus.md),
> [us-00024](../us/us-00024-focus-bounded-context.md)), the context anchor of Isolate
> ([design-00003](../design/design-00003-board-readability-at-scale.md) Tier C), and
> "Isolate is unavailable during a walkthrough" for contexts
> ([spec-00005](../spec/spec-00005-narrative-walkthrough.md),
> [us-00029](../us/us-00029-walkthrough-reading-scope.md) FR-5).

## Context

CAO's model, opened in the editor after its 6.0 migration, has 6 contexts and 802
elements. A reader can take in a few dozen at a time. Today:

- **Clicking a context** gives Bounded Context Focus. It only dims, so all 802
  elements stay on the board, and the reader sees no less.
- **Hiding and re-laying out a context** exists, but behind the chip's menu
  ("Isolate this context"), for one context at a time.
- **The Walkthrough** always keeps every Domain Event of the model, and Isolate is
  switched off while it runs. So the story of one context cannot be walked on its
  own.

A reader asks three questions of a large board:

| Question | What answers it |
| --- | --- |
| What happens in these contexts, and how do they connect to the rest? | a **scope** over contexts: hide the rest, re-lay out |
| What does this element cause, or what causes it? | a **scope** over reachability from one element: Isolate |
| Does the story hold up, in order? | a **traversal** of Domain Events in time order: the Walkthrough |

The first two decide which elements are on the board. The third decides the order
they are read in. A traversal can run inside a scope; nothing about them conflicts.
Two different answers to the first question (Focus and context Isolate) are what
made the modes confusing.

Confirmed with the user, 2026-12-18.

## Decision

### 1. A Context Scope replaces Bounded Context Focus and context Isolate

The board has one **Context Scope**: a set of Bounded Contexts, empty by default.

- **Empty** means the whole board, as today.
- **Not empty** means the board keeps only:
  - every member of a context in the scope;
  - every Ungrouped element directly related to a member;
  - the element on the far side of each relation between a member and another
    context, so that each seam still reads as a relation.

  Everything else is hidden. The survivors are re-laid out as their own compact
  board, with the relayout Isolate already uses.
- Far-side elements are drawn **muted**, the same way dimming draws them today. Their
  relations to members are drawn normally. Members and Ungrouped support are vivid.
- Dimming a context without hiding it is gone from the board. Selecting an element still dims everything outside its slice.

### 2. Selecting contexts

- **Click** a context chip: the scope becomes that context alone. Clicking the
  only context in the scope clears it.
- **Cmd-click or Shift-click** a chip: add the context to the scope, or remove it if
  it is already there.
- A chip in the scope shows as selected.
- **The toolbar shows the scope** while it is not empty: the names of its contexts
  and a button that clears it.
- **Esc** leaves element Isolate first when it is on; otherwise it clears the scope.
- **A click on empty board** clears the selection and leaves element Isolate, as
  today. It keeps the scope, because rebuilding a multi-context scope by accident is
  costly.
- "Isolate this context" leaves the chip's menu.
- Removing a context removes it from the scope. Loading another model clears the
  scope.

### 3. Element Isolate works inside the scope

Isolate keeps its element anchor, hops and direction. With a scope, it walks only the
relations between elements the scope keeps. So it narrows the scope, and never brings
back an element the scope hid.

### 4. The Walkthrough runs inside the scope

- The steps are the Domain Events that are members of the scope's contexts, in
  global Timeline order. An empty scope gives every Domain Event, as today.
- The Reading Scope keeps those events. Within the elements the scope keeps, it shows
  the Current Step's slice out to the chosen number of hops, and hides the rest.
- Starting a walkthrough keeps the Context Scope. It still leaves element Isolate,
  which stays unavailable while walking; the Reading Scope does that job.
- Changing the scope during a walkthrough restarts it at the first step of the new
  scope.

### 5. The Context Map selects the same scope

Clicking a context on the Context Map, with the same Cmd/Shift rule, sets the same
Context Scope. The map hides nothing, because it is small. Contexts in the scope,
the contexts one relationship away from any of them, and those relationships stay
vivid. The rest dims, as today.

## Alternatives rejected

**Keeping Focus beside Context Scope.** Dimming does not reduce what a reader has to
look at, which is the problem at this size. Two context modes are what confused the
user.

**Single click toggles membership.** It is one rule instead of two. But a reader who
wants a different context has to remember to remove the old one first, and the scope
grows without anyone noticing.

**Clearing the scope on a click on empty board.** It matches how selection clears.
But a scope of several contexts takes several clicks to rebuild, and empty board is
easy to hit.

**A Walkthrough that keeps every event inside a scope.** The point of a scope is to
read one part of the story; the other contexts' events would bring back the width.

## Consequences

- `focusedContext` and `isolateContext` give way to one `contextScope: string[]` in
  the store.
- The board's precedence chain (edge hover, committed scope, node hover) keeps working
  inside the scope: within the scope, selecting an element still highlights its slice.
- The Context Map's focus becomes multi-context.
- Glossary: **Bounded Context Focus** is replaced by **Context Scope**. **Isolate**
  is anchored on an element only. **Reading Scope** keeps the scope's events.
- The e2e and unit tests of Focus and of context Isolate change with the behaviour.
  The user approves those edits before they are made.
- spec-00010, us-00024, us-00029, spec-00005 and design-00003 get a note pointing
  here; their other content stays.
