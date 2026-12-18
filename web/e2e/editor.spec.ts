import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { parse } from "yaml";
import { importModel } from "../lib/dsl/serialize";

const fixture = (name: string) => path.join(__dirname, "fixtures", name);

// Export writes one 6.0 YAML file (decision-00022); read it back the way the editor
// does, into the in-memory model shape the assertions below are written against.
const readExport = (file: string) => {
  const r = importModel(readFileSync(file, "utf8"));
  if (!r.ok) throw new Error(r.error);
  return r.model;
};

// Tier-A dimming repaints a muted copy of the element's own colours — it is never
// expressed as opacity, which turned every dimmed element into its own transparency
// group and stuttered the camera (issue-00029). "Dimmed" therefore reads as "does
// not paint its own colour": for a sticky, a background other than its `--es-fill`;
// for an edge, the shared muted stroke.
const MUTED_STROKE = "rgb(216, 216, 220)";
const stickyDimmed = (node: Locator) =>
  node.locator(".es-sticky").first().evaluate((el) => {
    const style = getComputedStyle(el);
    const probe = document.createElement("div");
    probe.style.background = style.getPropertyValue("--es-fill").trim();
    document.body.append(probe);
    const own = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return style.backgroundColor !== own;
  });
const edgeDimmed = (edge: Locator) =>
  edge
    .locator(".react-flow__edge-path")
    .evaluate((el, muted) => getComputedStyle(el).stroke === muted, MUTED_STROKE);
const expectDimmed = (node: Locator, dimmed: boolean) =>
  expect.poll(() => stickyDimmed(node)).toBe(dimmed);
// The Walkthrough's Step Ring (us-00028) is violet — the colour is what identifies
// it on a computed box-shadow, and keeps it apart from the blue search-hit ring.
const STEP_RING = "rgb(109, 40, 217)";
const stickyStyle = (node: Locator, prop: string) =>
  node
    .locator(".es-sticky")
    .first()
    .evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);
const expectEdgeDimmed = (edge: Locator, dimmed: boolean) =>
  expect.poll(() => edgeDimmed(edge)).toBe(dimmed);

// A board only exists inside a Project (spec-00012), so a fresh browser lands on
// Recent with no canvas. Every test that wants a board creates one first.
const createProject = async (page: Page, name: string) => {
  await page.getByLabel("Project name").fill(name);
  await page.getByRole("button", { name: "Create Project" }).click();
  // The dialog unmounts once the Project is open; waiting here keeps its buttons
  // from shadowing the toolbar's in later steps.
  await expect(page.getByTestId("projects-dialog")).toHaveCount(0);
};
const openBoard = async (page: Page, name = "Test Project") => {
  await page.goto("/");
  // A second visit inside one test reopens the Project that is already active, so
  // Recent never appears — only create one when it does.
  const dialog = page.getByTestId("projects-dialog");
  const file = page.getByRole("button", { name: "File", exact: true });
  await expect(dialog.or(file).first()).toBeVisible();
  if (await dialog.isVisible()) await createProject(page, name);
};

// File-scoped actions (Projects / Add context / Import / Export) live in the File menu.
const openFileMenu = (page: Page) =>
  page.getByRole("button", { name: "File", exact: true }).click();
const openProjects = async (page: Page) => {
  await openFileMenu(page);
  await page.getByRole("button", { name: "Projects…" }).click();
  await expect(page.getByTestId("projects-dialog")).toBeVisible();
};
const addContext = async (page: Page) => {
  await openFileMenu(page);
  await page.getByRole("button", { name: "Add context" }).click();
};
const addEvent = (page: Page) =>
  page.getByRole("button", { name: "Add Event", exact: true }).first().click();
// add a Domain Event (via the context header) and label it, so tests can track it
const addLabeledEvent = async (page: Page, label: string) => {
  await addEvent(page);
  await page.getByLabel("Label", { exact: true }).fill(label);
};
// flow-space left edge of the event whose label matches
const xOf = async (page: Page, label: string) =>
  (await nodes(page, "domainEvent").filter({ hasText: label }).boundingBox())!.x;
// The node's own transform — its position in flow space, so it does not move when
// the camera does. `xOf` above is a screen coordinate and only comparable while the
// viewport is still.
const layoutXOf = (page: Page, label: string) =>
  nodes(page, "domainEvent")
    .filter({ hasText: label })
    .evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m41);
const layoutYOf = (page: Page, selector: string, label: string) =>
  page
    .locator(selector)
    .filter({ hasText: label })
    .evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m42);
const addUngroupedEvent = (page: Page) =>
  page.getByRole("button", { name: "Add Domain Event" }).click();
const palette = (page: Page, label: string) =>
  page.getByRole("button", { name: `Add ${label}` }).click();
const slice = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const nodes = (page: Page, type: string) => page.locator(`.react-flow__node-${type}`);
const edges = (page: Page) => page.locator(".react-flow__edge");

// 6.0 stores no edge ids, so an edge is compared by its ends and relation.
type Ends = { source: string; target: string; relation: string };
const normalize = (m: { nodes: { id: string }[]; edges: Ends[]; contexts: { id: string }[] }) => ({
  nodes: [...m.nodes].sort((a, b) => a.id.localeCompare(b.id)),
  edges: m.edges.map((e) => `${e.source} ${e.relation} ${e.target}`).sort(),
  contexts: [...m.contexts].sort((a, b) => a.id.localeCompare(b.id)),
});

test("adds a Domain Event into its band via a context header [us-00001-AC-1.1, us-00006-AC-1.1]", async ({
  page,
}) => {
  await openBoard(page);
  await addContext(page);
  await addEvent(page);
  await expect(nodes(page, "domainEvent")).toHaveCount(1);
  await expect(nodes(page, "domainEvent")).toContainText("Domain Event");
  // conventional colour (orange #F6A623)
  const body = nodes(page, "domainEvent").locator("[data-testid=node-body]");
  expect(await body.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(246, 166, 35)");
});

test("creates ungrouped Domain Events on the timeline — no context bar or tint [issue-00006, issue-00011]", async ({
  page,
}) => {
  await openBoard(page);
  // empty board — no context created first
  await addUngroupedEvent(page);
  await expect(nodes(page, "domainEvent")).toHaveCount(1);
  // decision-00005: no spanning "Ungrouped" group bar; an ungrouped event has no tint
  await expect(page.getByText("Ungrouped", { exact: true })).toHaveCount(0);
  await expect(nodes(page, "domainEvent").locator("[data-testid=node-body]")).not.toHaveAttribute(
    "data-context-tint",
  );

  // deselect (the palette lives in the empty panel) so a second ungrouped event
  // can be added; it takes the next global timeline slot
  await page.locator(".react-flow__pane").click({ position: { x: 10, y: 10 } });
  await addUngroupedEvent(page);
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
  const xs = await nodes(page, "domainEvent").evaluateAll((els) =>
    els.map((e) => e.getBoundingClientRect().x),
  );
  expect(Math.max(...xs)).toBeGreaterThan(Math.min(...xs)); // distinct global columns
});

test("creates an Actor directly at Big Picture, no Command needed [us-00007-AC-5.1, decision-00003]", async ({
  page,
}) => {
  await openBoard(page);
  await page.getByRole("button", { name: "Big Picture" }).click();
  // the empty-panel palette offers Big Picture stickies only (assert before adding,
  // while nothing is selected and the palette is shown)
  await expect(page.getByRole("button", { name: "Add Actor" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add Command" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add Aggregate" })).toHaveCount(0);
  await palette(page, "Actor");
  await expect(nodes(page, "actor")).toHaveCount(1);
});

test("a Command produces a Domain Event without an Aggregate [us-00007-AC-1.2, decision-00003]", async ({
  page,
}) => {
  await openBoard(page); // default Design level
  await addUngroupedEvent(page); // event created and selected
  await slice(page, "+ Command (produces)");
  await expect(nodes(page, "command")).toHaveCount(1);
  await expect(nodes(page, "aggregate")).toHaveCount(0); // no aggregate invented
  await expect(page.getByText("produces", { exact: true })).toBeVisible();
});

test("Constraint and Aggregate are offered only at Design [us-00008-AC-1.2, decision-00003]", async ({ page }) => {
  await openBoard(page); // Design
  await palette(page, "Command"); // command created and selected
  await expect(page.getByRole("button", { name: "+ Constraint (constrains)" })).toBeVisible();
  await expect(page.getByRole("button", { name: "+ Aggregate (handled by)" })).toBeVisible();
  // drop to Process → the Design-only slice actions disappear (selection kept)
  await page.getByRole("button", { name: "Process", exact: true }).click();
  await expect(page.getByRole("button", { name: "+ Constraint (constrains)" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "+ Aggregate (handled by)" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "+ Actor (issues)" })).toBeVisible(); // Process-level still there
});

test("adds events across two contexts on one global timeline [us-00006-AC-1.1, us-00015-AC-1.1]", async ({
  page,
}) => {
  await openBoard(page);
  await addContext(page);
  await addContext(page);
  const evBtns = page.getByRole("button", { name: "Add Event", exact: true });
  await evBtns.nth(0).click(); // global order 0
  await evBtns.nth(1).click(); // global order 1 (across contexts, one timeline)
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
  const xs = await nodes(page, "domainEvent").evaluateAll((els) =>
    els.map((e) => e.getBoundingClientRect().x),
  );
  expect(Math.max(...xs)).toBeGreaterThan(Math.min(...xs)); // sequential global order → distinct columns
});

test("a context'd event shows a context tint stripe [us-00015-AC-3.1]", async ({ page }) => {
  await openBoard(page);
  await addContext(page);
  await addEvent(page);
  const body = nodes(page, "domainEvent").locator("[data-testid=node-body]");
  await expect(body).toHaveAttribute("data-context-tint", /^#[0-9a-f]{6}$/i);
});

test("only timeline elements are drag-enabled; others stay locked [us-00007-AC-4.1]", async ({
  page,
}) => {
  await openBoard(page);
  await addContext(page);
  await addEvent(page); // one event, selected
  await slice(page, "+ Command (produces)");
  // non-timeline elements cannot be dragged at all (no free positioning)
  await expect(nodes(page, "command")).not.toHaveClass(/draggable/);
  // Domain Events are drag-enabled — but only to reorder the timeline; their
  // position is still computed (a drag edits `order`, verified at the store level
  // in store.test.ts and by the layout tests; RF pointer-drag isn't simulable in
  // Playwright, so the drag itself is verified manually per design-00004 §9).
  await expect(nodes(page, "domainEvent")).toHaveClass(/draggable/);
});

test("moves an event to the start with the panel button [us-00010-AC-4.1]", async ({ page }) => {
  await openBoard(page);
  await addContext(page);
  await addLabeledEvent(page, "Alpha");
  await addLabeledEvent(page, "Bravo");
  await addLabeledEvent(page, "Charlie"); // x order: Alpha < Bravo < Charlie
  await nodes(page, "domainEvent").filter({ hasText: "Charlie" }).click();
  await page.getByRole("button", { name: "Move to start" }).click();
  expect(await xOf(page, "Charlie")).toBeLessThan(await xOf(page, "Alpha"));
  expect(await xOf(page, "Alpha")).toBeLessThan(await xOf(page, "Bravo"));
});

test("nudges the selected event one column with the arrow keys [us-00010-AC-5.1]", async ({ page }) => {
  await openBoard(page);
  await addContext(page);
  await addLabeledEvent(page, "Alpha");
  await addLabeledEvent(page, "Bravo");
  await addLabeledEvent(page, "Charlie");
  await nodes(page, "domainEvent").filter({ hasText: "Bravo" }).click();
  await page.keyboard.press("ArrowLeft"); // Bravo moves before Alpha
  expect(await xOf(page, "Bravo")).toBeLessThan(await xOf(page, "Alpha"));
  expect(await xOf(page, "Alpha")).toBeLessThan(await xOf(page, "Charlie"));
});

test("builds a slice: event triggers a policy and updates a read model [us-00007-AC-1.1/2.1, us-00002-AC-1.1]", async ({
  page,
}) => {
  await openBoard(page);
  await addContext(page);
  await addEvent(page); // event selected
  await slice(page, "+ Policy (triggers)");
  await expect(nodes(page, "policy")).toHaveCount(1);
  await expect(page.getByText("triggers", { exact: true })).toBeVisible();

  await nodes(page, "domainEvent").click(); // reselect the event
  await slice(page, "+ Read Model (updates)");
  await expect(nodes(page, "readModel")).toHaveCount(1);
  await expect(page.getByText("updates", { exact: true })).toBeVisible();
});

test("editing the label updates the node [us-00001-AC-2.1]", async ({ page }) => {
  await openBoard(page);
  await addContext(page);
  await addEvent(page);
  await nodes(page, "domainEvent").click();
  await page.getByLabel("Label", { exact: true }).fill("Order Placed");
  await expect(nodes(page, "domainEvent")).toContainText("Order Placed");
});

test("toggling pivotal shows the marker [us-00001-AC-3.1]", async ({ page }) => {
  await openBoard(page);
  await addContext(page);
  await addEvent(page);
  await nodes(page, "domainEvent").click();
  await page.getByLabel("Pivotal event").check();
  await expect(nodes(page, "domainEvent").locator("[aria-label=pivotal]")).toBeVisible();
});

test("toggling temporal shows the clock badge [issue-00039]", async ({ page }) => {
  await openBoard(page);
  await addContext(page);
  await addEvent(page);
  await nodes(page, "domainEvent").click();
  await page.getByLabel("Temporal event (raised by time)").check();
  await expect(nodes(page, "domainEvent").locator("[aria-label=temporal]")).toBeVisible();
});

test("attaches and edits a hotspot [us-00003-AC-1.1/2.1]", async ({ page }) => {
  await openBoard(page);
  await addContext(page);
  await addEvent(page);
  await nodes(page, "domainEvent").click();
  await slice(page, "+ Hotspot");
  await expect(nodes(page, "hotspot")).toHaveCount(1);
  await expect(page.getByText("annotates", { exact: true })).toBeVisible();

  await nodes(page, "hotspot").click();
  await page.getByLabel("Text", { exact: true }).fill("Stock when?");
  await expect(nodes(page, "hotspot")).toContainText("Stock when?");
});

test("deletes a node and its attached edges [us-00001-AC-4.1]", async ({ page }) => {
  await openBoard(page);
  await addContext(page);
  await addEvent(page);
  await slice(page, "+ Policy (triggers)");
  await expect(edges(page)).toHaveCount(1);
  await nodes(page, "domainEvent").click();
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(nodes(page, "domainEvent")).toHaveCount(0);
  await expect(edges(page)).toHaveCount(0);
});

test("level filter hides types without deleting them [us-00008-AC-1.1]", async ({ page }) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await expect(nodes(page, "command")).toHaveCount(2);
  await page.getByRole("button", { name: "Big Picture" }).click();
  // Big Picture hides commands, aggregates, read models…
  await expect(nodes(page, "command")).toHaveCount(0);
  await expect(nodes(page, "aggregate")).toHaveCount(0);
  await expect(nodes(page, "readModel")).toHaveCount(0);
  // …and keeps actors/systems, events, hotspots
  await expect(nodes(page, "actor")).toHaveCount(1);
  await expect(nodes(page, "externalSystem")).toHaveCount(1);
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
  await page.getByRole("button", { name: "Design" }).click();
  await expect(nodes(page, "command")).toHaveCount(2); // restored (never deleted)
  await expect(nodes(page, "aggregate")).toHaveCount(1);
});

test("import then export round-trips the model incl. level [us-00004-AC-3.1, us-00008-AC-2.1]", async ({
  page,
}) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await expect(nodes(page, "domainEvent")).toHaveCount(2);

  await openFileMenu(page);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export" }).click(),
  ]);
  const exported = readExport(await download.path());
  const original = JSON.parse(readFileSync(fixture("model.json"), "utf8"));
  expect(normalize(exported)).toEqual(normalize(original));
  expect(exported.meta.level).toBe("process");
});

test("shows an error on invalid import and keeps the model [spec-00001-XAC-2.1]", async ({ page }) => {
  await openBoard(page);
  await addContext(page);
  await addEvent(page);
  await page.setInputFiles("input[type=file]", fixture("invalid.json"));
  await expect(page.getByTestId("import-error")).toBeVisible();
  await expect(nodes(page, "domainEvent")).toHaveCount(1);
});

test("keeps the model local — no request carries it [spec-00001-XAC-1.1]", async ({ page }) => {
  const mutating: string[] = [];
  page.on("request", (req) => {
    if (["POST", "PUT", "PATCH"].includes(req.method())) mutating.push(req.url());
  });
  await openBoard(page);
  await addContext(page);
  await addEvent(page);
  await slice(page, "+ Policy (triggers)");
  await page.waitForTimeout(700);
  expect(mutating).toEqual([]);
});

test("autosaves and restores on reload [us-00005-AC-1.1]", async ({ page }) => {
  await openBoard(page);
  await addContext(page);
  await addEvent(page);
  await expect(nodes(page, "domainEvent")).toHaveCount(1);
  await page.waitForTimeout(600); // autosave debounce is 400ms
  await page.reload();
  await expect(nodes(page, "domainEvent")).toHaveCount(1);
});

test("relation labels appear only for the focused node [design-00003]", async ({ page }) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
  // Nothing focused → the un-focused board carries no relation labels.
  await expect(page.getByText("emits", { exact: true })).toHaveCount(0);
  await expect(page.getByText("updates", { exact: true })).toHaveCount(0);
  // Focusing a node reveals the labels of its incident edges only.
  await nodes(page, "readModel").click(); // rm1 ← "updates" from the event
  await expect(page.getByText("updates", { exact: true })).toBeVisible();
  await expect(page.getByText("emits", { exact: true })).toHaveCount(0); // not incident to rm1
});

test("focusing a node dims the rest of the board [design-00003]", async ({ page }) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await expect(nodes(page, "readModel")).toHaveCount(1);
  await nodes(page, "readModel").click(); // focus rm1
  // The focused node keeps its own colour; an unrelated node (Payment Gateway) mutes.
  await expectDimmed(nodes(page, "readModel"), false);
  await expectDimmed(nodes(page, "externalSystem"), true);
});

test("focused edges flow (animated); the rest stay static [design-00003]", async ({ page }) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await expect(nodes(page, "readModel")).toHaveCount(1);
  // Nothing focused → no edge flows.
  await expect(page.locator(".react-flow__edge.animated")).toHaveCount(0);
  // Focusing rm1 flows its single incident edge (the "updates" from the event).
  await nodes(page, "readModel").click();
  await expect(page.locator(".react-flow__edge.animated")).toHaveCount(1);
});

test("isolate keeps only the selected node's neighbourhood [design-00003]", async ({ page }) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
  await nodes(page, "domainEvent").filter({ hasText: "Order Placed" }).click();
  await page.getByRole("button", { name: "Off", exact: true }).click(); // toggle Isolate on
  await page.getByRole("button", { name: "Downstream" }).click();
  // downstream of "Order Placed" is just its Read Model; the rest is hidden
  await expect(nodes(page, "domainEvent")).toHaveCount(1); // Payment Authorized hidden
  await expect(nodes(page, "readModel")).toHaveCount(1);
  await expect(nodes(page, "command")).toHaveCount(0); // upstream hidden
  // upstream shows the producers instead of the read model
  await page.getByRole("button", { name: "Upstream" }).click();
  await expect(nodes(page, "command")).toHaveCount(1);
  await expect(nodes(page, "readModel")).toHaveCount(0);
  // toggling off restores the whole board
  await page.getByRole("button", { name: "On", exact: true }).click();
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
});

test("semantic zoom drops detail when zoomed out [design-00003]", async ({ page }) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await page.getByRole("button", { name: "Design" }).click(); // model.json loads at Process
  await expect(nodes(page, "aggregate")).toHaveCount(1); // Design detail at fit zoom
  const zoomOut = page.locator(".react-flow__controls-zoomout");
  for (let i = 0; i < 4; i++) await zoomOut.click();
  // zoomed out past the Design threshold → aggregates drop, backbone stays
  await expect(nodes(page, "aggregate")).toHaveCount(0);
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
});

test("hovering an edge isolates it and dims the rest [design-00003]", async ({ page }) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await page.getByRole("button", { name: "Design" }).click(); // show every edge
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
  const edge = (id: string) => page.locator(`.react-flow__edge[data-id="${id}"]`);
  const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
  await edge("r1").hover({ force: true }); // the "issues" edge a1→c1
  await expect(edge("r1")).toHaveClass(/animated/); // hovered edge flows/emphasised
  await expectEdgeDimmed(edge("r3"), true); // another edge dims
  // its two endpoints (a1, c1) stay bright; an unrelated node (e1) dims
  await expectDimmed(node("a1"), false);
  await expectDimmed(node("e1"), true);
  // leaving restores the board
  await page.mouse.move(5, 5);
  await expect(edge("r1")).not.toHaveClass(/animated/);
  await expectDimmed(node("e1"), false);
});

test("hovering a relation edge reveals a delete control that removes it, keeping its endpoints [us-00025-AC-1.1/2.1]", async ({
  page,
}) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await page.getByRole("button", { name: "Design" }).click(); // show every edge
  const edge = (id: string) => page.locator(`.react-flow__edge[data-id="${id}"]`);
  const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
  // Wait for the full edge set before taking the baseline: a bare count() does not
  // retry, so under load it can capture a half-rendered board (issue-00022).
  const before = 6; // model.json at Design
  await expect(edges(page)).toHaveCount(before);
  // No delete control until the edge is hovered (us-00025-AC-2.1).
  await expect(page.getByRole("button", { name: "Delete relation" })).toHaveCount(0);
  await edge("r1").hover({ force: true }); // the "issues" edge a1→c1
  await page.getByRole("button", { name: "Delete relation" }).click(); // us-00025-AC-1.1
  await expect(edge("r1")).toHaveCount(0);
  await expect(edges(page)).toHaveCount(before - 1);
  // both endpoints stay on the board
  await expect(node("a1")).toHaveCount(1);
  await expect(node("c1")).toHaveCount(1);
});

test("deleting the hovered edge leaves no stale isolation behind [issue-00018]", async ({
  page,
}) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await page.getByRole("button", { name: "Design" }).click(); // show every edge
  const edge = (id: string) => page.locator(`.react-flow__edge[data-id="${id}"]`);
  await expect(edge("r3")).toHaveCount(1);
  await expectEdgeDimmed(edge("r3"), false);

  // Delete r1 from its hover-revealed control. The label unmounts without a
  // mouseleave, so the hovered id must be cleared by the removal itself.
  await edge("r1").hover({ force: true });
  await page.getByRole("button", { name: "Delete relation" }).click();
  await expect(edge("r1")).toHaveCount(0);
  await page.mouse.move(5, 5); // pointer off every edge

  // No edge is hovered any more, so nothing isolates: r3 paints its own colour and
  // no edge is emphasised. Before the fix every edge stayed dimmed.
  await expectEdgeDimmed(edge("r3"), false);
  await expect(page.locator(".react-flow__edge.animated")).toHaveCount(0);
});

test("clicking a relation edge highlights it; Delete removes it, keeping endpoints [us-00025-AC-3.1/4.1]", async ({
  page,
}) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await page.getByRole("button", { name: "Design" }).click(); // show every edge
  const edge = (id: string) => page.locator(`.react-flow__edge[data-id="${id}"]`);
  const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
  // Wait for the full edge set before taking the baseline: a bare count() does not
  // retry, so under load it can capture a half-rendered board (issue-00022).
  const before = 6; // model.json at Design
  await expect(edges(page)).toHaveCount(before);
  // Click off-centre (near the top of the edge) so the hit lands on the path, not
  // on the hover-revealed delete control that sits at the edge's mid-label.
  const bb = (await edge("r1").boundingBox())!;
  await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height * 0.15);
  await expect(edge("r1")).toHaveClass(/animated/); // selected → emphasised/flows (AC-3.1)
  await page.keyboard.press("Delete"); // AC-4.1
  await expect(edge("r1")).toHaveCount(0);
  await expect(edges(page)).toHaveCount(before - 1);
  await expect(node("a1")).toHaveCount(1);
  await expect(node("c1")).toHaveCount(1);
});

test("a manual link is drawn in the arrow direction: drag source→target creates the edge [issue-00017]", async ({
  page,
}) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("unlinked-command-event.json"));
  const cmd = page.locator(".react-flow__node-command"); // source of `produces`
  const ev = page.locator(".react-flow__node-domainEvent"); // its target
  await expect(cmd).toHaveCount(1);
  await expect(ev).toHaveCount(1);
  await expect(edges(page)).toHaveCount(0);
  const cb = (await cmd.boundingBox())!;
  const eb = (await ev.boundingBox())!;
  // Drag from the Command's bottom (arrow tail) down to the Domain Event's top
  // (arrow head) — the natural, semantics-matching direction.
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height);
  await page.mouse.down();
  await page.mouse.move(eb.x + eb.width / 2, (cb.y + cb.height + eb.y) / 2, { steps: 8 });
  await page.mouse.move(eb.x + eb.width / 2, eb.y, { steps: 8 });
  await page.mouse.up();
  await expect(edges(page)).toHaveCount(1);
});

test("model health lists a smell, focuses its element, and never blocks editing [us-00011-AC-1.1/3.1/5.1]", async ({
  page,
}) => {
  await openBoard(page);
  await addContext(page);
  // a Domain Event with no producing Command is an orphan-event smell
  await addLabeledEvent(page, "Order Placed");
  // deselect so the property panel closes (proves the finding-click re-selects it)
  await page.locator(".react-flow__pane").click({ position: { x: 10, y: 10 } });

  await page.getByRole("button", { name: "Health" }).click();
  const panel = page.getByTestId("health-panel");
  await expect(panel).toBeVisible();
  const finding = panel.getByTestId("health-finding").filter({ hasText: "Order Placed" });
  await expect(finding).toBeVisible();

  // selecting the finding focuses the event → its Label field reappears
  await finding.click();
  await expect(page.getByLabel("Label", { exact: true })).toHaveValue("Order Placed");

  // findings are advisory: editing stays enabled while the panel is open
  await expect(panel).toBeVisible();
  await page.getByLabel("Label", { exact: true }).fill("Order Confirmed");
  await expect(nodes(page, "domainEvent")).toContainText("Order Confirmed");
});

test("model health shows a healthy empty state when the model has no smells [us-00011-AC-4.1]", async ({
  page,
}) => {
  await openBoard(page);
  await page.getByRole("button", { name: "Health" }).click();
  const panel = page.getByTestId("health-panel");
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId("health-empty")).toBeVisible();
  await expect(panel.getByTestId("health-empty")).toContainText("No issues found");
  await expect(panel.getByTestId("health-finding")).toHaveCount(0);
});

test("hotspot workflow: resolving mutes it and drops it from model health [us-00012-AC-1.1/3.1]", async ({
  page,
}) => {
  await openBoard(page);
  await addContext(page);
  await addLabeledEvent(page, "Order Placed");
  // attach a hotspot to the selected event, then open model health
  await slice(page, "+ Hotspot");
  await expect(nodes(page, "hotspot")).toHaveCount(1);
  // classify + prioritise the hotspot (us-00012-AC-2.1): both are shown on the node
  await page.getByLabel("Kind").selectOption("question");
  await page.getByLabel("Priority").selectOption("high");
  await expect(nodes(page, "hotspot")).toContainText("question");
  await expect(nodes(page, "hotspot")).toContainText("high");
  await page.getByRole("button", { name: "Health" }).click();
  const panel = page.getByTestId("health-panel");
  const hotspotFinding = panel.getByTestId("health-finding").filter({ hasText: "unresolved hotspot" });
  await expect(hotspotFinding).toBeVisible();

  // resolve it (the new hotspot is selected) → muted, and dropped from health
  await page.getByLabel("Resolved").check();
  await expect(nodes(page, "hotspot").locator("[data-testid=node-body]")).toHaveAttribute(
    "data-resolved",
    "true",
  );
  await expect(hotspotFinding).toHaveCount(0);

  // reopening un-mutes it (us-00012-AC-1.1 reopen clause)
  await page.getByLabel("Resolved").uncheck();
  await expect(nodes(page, "hotspot").locator("[data-testid=node-body]")).not.toHaveAttribute(
    "data-resolved",
    "true",
  );
});

test("resolving a hotspot asks for the resolution and keeps it [us-00033-AC-2.1/4.1/3.1]", async ({
  page,
}) => {
  await openBoard(page);
  await addContext(page);
  await addLabeledEvent(page, "Order Placed");
  await slice(page, "+ Hotspot");

  // Nothing to resolve yet, so nothing is asked for.
  await expect(page.getByLabel("Resolution")).toHaveCount(0);

  // Resolving reveals the field and puts the cursor in it, without blocking the
  // state change (us-00033-AC-2.1).
  await page.getByLabel("Resolved").check();
  const resolution = page.getByLabel("Resolution");
  await expect(resolution).toBeFocused();
  await expect(page.getByLabel("Resolved")).toBeChecked();
  await expect(page.getByTestId("resolved-at")).toHaveText(/^Resolved /);

  await resolution.fill("warehouse owns stock; ordering asks");
  // Health stops asking for it once it is written down (us-00033-AC-5.1).
  const health = page.getByRole("button", { name: "Health", exact: true });
  await health.click();
  await expect(
    page.getByTestId("health-panel").getByTestId("health-finding").filter({ hasText: "no resolution" }),
  ).toHaveCount(0);
  await health.click();

  // Setting it back to open changes the state and nothing else: it *was* resolved
  // then (us-00033-AC-3.1).
  await nodes(page, "hotspot").click();
  await page.getByLabel("Resolved").uncheck();
  await expect(page.getByLabel("Resolution")).toHaveValue("warehouse owns stock; ordering asks");
  await expect(page.getByTestId("resolved-at")).toHaveText(/^Last resolved /);
});

test("a hotspot resolved with nothing written down is reported [us-00033-AC-5.1]", async ({
  page,
}) => {
  await openBoard(page);
  await addContext(page);
  await addLabeledEvent(page, "Order Placed");
  await slice(page, "+ Hotspot");
  await page.getByLabel("Resolved").check();

  await page.getByRole("button", { name: "Health", exact: true }).click();
  await expect(
    page.getByTestId("health-panel").getByTestId("health-finding").filter({ hasText: "no resolution" }),
  ).toBeVisible();
});

test("policy and constraint carry structured rule fields, persisted across export/import [us-00026-AC-1.1/2.1/3.1/4.1, us-00027-AC-1.1/2.1]", async ({
  page,
}) => {
  await openBoard(page); // Design level → Policy and Constraint both in the palette

  // Policy: condition + execution + a parameter (each control gated to Policy)
  await palette(page, "Policy"); // created and selected
  await page.getByLabel("Condition").fill("retry count < 3");
  await page.getByLabel("Execution").selectOption("manual");
  await page.getByRole("button", { name: "+ Add parameter" }).click();
  await page.getByLabel("Parameter 1 name").fill("retry");
  await page.getByLabel("Parameter 1 value").fill("3");
  await expect(nodes(page, "policy")).toContainText("manual"); // execution shown on the node

  // Constraint: rule, distinct from description
  await page.locator(".react-flow__pane").click({ position: { x: 10, y: 10 } }); // deselect → palette
  await palette(page, "Constraint"); // created and selected
  await page.getByLabel("Description").fill("credit limit check");
  await page.getByLabel("Rule").fill("order.total <= account.creditLimit");

  const exportModel = async () => {
    await openFileMenu(page);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Export" }).click(),
    ]);
    const file = await download.path();
    return { file, json: readExport(file) };
  };

  // export → both nodes' rule fields are persisted
  const first = await exportModel();
  const policy = first.json.nodes.find((n: { type: string }) => n.type === "policy");
  const constraint = first.json.nodes.find((n: { type: string }) => n.type === "constraint");
  expect(policy?.properties).toMatchObject({
    condition: "retry count < 3",
    execution: "manual",
    parameters: [{ name: "retry", value: "3" }],
  });
  expect(constraint?.properties).toMatchObject({
    description: "credit limit check",
    rule: "order.total <= account.creditLimit",
  });

  // re-import that export → the fields survive the round-trip (us-00026-AC-4.1, us-00027-AC-2.1)
  await page.setInputFiles("input[type=file]", first.file);
  await expect(nodes(page, "policy")).toContainText("manual");
  const second = await exportModel();
  expect(normalize(second.json)).toEqual(normalize(first.json));
});

test("opportunity: attach to an element, distinct from a hotspot, visible at Big Picture [us-00013-AC-1.1/3.1]", async ({
  page,
}) => {
  await openBoard(page);
  await addContext(page);
  await addLabeledEvent(page, "Order Placed");
  await slice(page, "+ Opportunity");
  const opp = nodes(page, "opportunity");
  await expect(opp).toHaveCount(1);
  await expect(edges(page)).toHaveCount(1); // the highlights edge
  // edit its text (us-00013-AC-2.1): the new text shows and is held in the model
  await page.getByLabel("Text", { exact: true }).fill("bundle upsell");
  await expect(opp).toContainText("bundle upsell");
  // conventional colour (#00C853), distinct from the hotspot pink
  const body = opp.locator("[data-testid=node-body]");
  expect(await body.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(0, 200, 83)");
  // annotations are visible at Big Picture too
  await page.getByRole("button", { name: "Big Picture" }).click();
  await expect(opp).toHaveCount(1);
});

test("narrative walkthrough steps the timeline, clamps, stays read-only, and exits [us-00014-AC-1.1/2.1/3.1/4.1/5.1]", async ({
  page,
}) => {
  await openBoard(page);
  await addContext(page);
  await addLabeledEvent(page, "Order Placed"); // order 0
  await addLabeledEvent(page, "Payment Taken"); // order 1

  // start → first event framed (us-00014-AC-1.1)
  await page.getByRole("button", { name: "Walk" }).click();
  const wt = page.getByTestId("walkthrough");
  await expect(wt).toBeVisible();
  await expect(wt).toContainText("1 / 2");
  await expect(page.getByTestId("walkthrough-label")).toHaveText("Order Placed");

  // forward → second (last) event; Next then disables = clamped at the end (us-00014-AC-3.1)
  await page.getByRole("button", { name: "Next event" }).click();
  await expect(wt).toContainText("2 / 2");
  await expect(page.getByTestId("walkthrough-label")).toHaveText("Payment Taken");
  await expect(page.getByRole("button", { name: "Next event" })).toBeDisabled();

  // backward via the arrow key, which now steps the cursor (us-00028-AC-5.1); the
  // first event is then the current one, so Prev disables = clamped at the start
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("walkthrough-label")).toHaveText("Order Placed");
  await expect(page.getByRole("button", { name: "Previous event" })).toBeDisabled();

  // forward then backward on the buttons (us-00014-AC-2.1)
  await page.getByRole("button", { name: "Next event" }).click();
  await expect(page.getByTestId("walkthrough-label")).toHaveText("Payment Taken");
  await page.getByRole("button", { name: "Previous event" }).click();
  await expect(page.getByTestId("walkthrough-label")).toHaveText("Order Placed");

  // exit → overlay gone (us-00014-AC-5.1)
  await page.getByRole("button", { name: "Exit walkthrough" }).click();
  await expect(wt).toHaveCount(0);

  // read-only: stepping with the arrow key never reordered the timeline
  // (us-00014-AC-4.1) — the nudge would have swapped the two events' columns
  expect(await xOf(page, "Order Placed")).toBeLessThan(await xOf(page, "Payment Taken"));
});

test("a walkthrough step reads at a glance: ring + pulse on the current event, visited vs upcoming fills, overlay progress [us-00028-AC-1.1/2.1/3.1/4.1]", async ({
  page,
}) => {
  await openBoard(page);
  await addContext(page);
  for (const label of ["Alpha", "Beta", "Gamma", "Delta"]) await addLabeledEvent(page, label);

  const ev = (label: string) => nodes(page, "domainEvent").filter({ hasText: label });
  const ring = (label: string) => stickyStyle(ev(label), "box-shadow");
  const fill = (label: string) => stickyStyle(ev(label), "background-color");

  await page.getByRole("button", { name: "Walk" }).click();

  // the Step Ring marks the current event, and only it (us-00028-AC-1.1)
  await expect.poll(() => ring("Alpha")).toContain(STEP_RING);
  for (const other of ["Beta", "Gamma", "Delta"]) {
    expect(await ring(other)).not.toContain(STEP_RING);
  }

  // a step moves the ring and plays the one-shot pulse on the new event (AC-2.1)
  await page.getByRole("button", { name: "Next event" }).click();
  await expect.poll(() => ring("Beta")).toContain(STEP_RING);
  expect(await ring("Alpha")).not.toContain(STEP_RING);
  expect(await stickyStyle(ev("Beta"), "animation-name")).toBe("es-walk-step");

  // the overlay leads with the label and is half way along four events (AC-4.1)
  await expect(page.getByTestId("walkthrough-label")).toHaveText("Beta");
  await expect(page.getByTestId("walkthrough-counter")).toHaveText("2 / 4");
  const fontSize = (l: Locator) =>
    l.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
  expect(await fontSize(page.getByTestId("walkthrough-label"))).toBeGreaterThan(
    await fontSize(page.getByTestId("walkthrough-counter")),
  );
  const bar = page.getByTestId("walkthrough-progress");
  await expect
    .poll(async () => {
      const f = (await bar.boundingBox())!;
      const track = (await bar.locator("..").boundingBox())!;
      return Math.round((f.width / track.width) * 10);
    })
    .toBe(5);

  // visited / current / upcoming are three different fills (AC-3.1). The events are
  // unconnected, so nothing but the current one is in the highlighted slice.
  await page.getByRole("button", { name: "Next event" }).click();
  await expect(page.getByTestId("walkthrough-label")).toHaveText("Gamma");
  const visited = await fill("Beta");
  const current = await fill("Gamma");
  const upcoming = await fill("Delta");
  expect(current).toBe("rgb(246, 166, 35)"); // the Domain Event's own colour
  expect(new Set([visited, current, upcoming]).size).toBe(3);
  expect(await fill("Alpha")).toBe(visited);
});

test("a walkthrough keeps the whole timeline and shows only the current slice [issue-00031, us-00029-AC-1.1/1.2/3.1/4.1/5.1]", async ({
  page,
}) => {
  await openBoard(page);
  await addContext(page);
  // two events, each with its own Command; the Command is one hop from its event
  await addLabeledEvent(page, "Alpha");
  await slice(page, "+ Command (produces)");
  await page.getByLabel("Label", { exact: true }).fill("Do Alpha");
  // Alpha's Command owns an Aggregate, which is the only thing in that band. It sits
  // between the Commands and Domain Events rows, so on the full board it holds every
  // other event's Command away from its own event (us-00029-AC-1.3).
  await slice(page, "+ Aggregate (handled by)");
  await addLabeledEvent(page, "Beta");
  await slice(page, "+ Command (produces)");
  await page.getByLabel("Label", { exact: true }).fill("Do Beta");
  // an Actor behind that Command: two hops from Beta, so it is out of scope at 1
  await slice(page, "+ Actor (issues)");
  await page.getByLabel("Label", { exact: true }).fill("Buyer");
  await expect(nodes(page, "command")).toHaveCount(2);

  // the gap between Beta and its own Command on the full board, with Alpha's
  // Aggregate band in between
  const gap = async () =>
    (await layoutYOf(page, ".react-flow__node-command", "Do Beta")) -
    (await layoutYOf(page, ".react-flow__node-domainEvent", "Beta"));
  const spread = await gap();

  // isolate is left behind when the walkthrough starts (us-00029-AC-5.1)
  await nodes(page, "domainEvent").filter({ hasText: "Alpha" }).click();
  await page.getByRole("button", { name: "Off", exact: true }).click();
  await expect(page.getByRole("button", { name: "Exit Isolate" })).toBeVisible();
  await page.getByRole("button", { name: "Walk" }).click();
  await expect(page.getByRole("button", { name: "Exit Isolate" })).toHaveCount(0);
  // and cannot be switched back on while walking — the control is not offered
  await expect(page.getByRole("button", { name: "Off", exact: true })).toHaveCount(0);

  // the whole timeline stays; only the current step's Command is shown (AC-1.1)
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
  await expect(nodes(page, "command").filter({ hasText: "Do Alpha" })).toHaveCount(1);
  await expect(nodes(page, "command").filter({ hasText: "Do Beta" })).toHaveCount(0);

  // the retained spine dims; the current event and its Command stay vivid (AC-3.1)
  await expectDimmed(nodes(page, "domainEvent").filter({ hasText: "Beta" }), true);
  await expectDimmed(nodes(page, "command").filter({ hasText: "Do Alpha" }), false);

  // stepping keeps every event's column where it was — nothing relayouts (AC-1.2)
  const before = [await layoutXOf(page, "Alpha"), await layoutXOf(page, "Beta")];
  await page.getByRole("button", { name: "Next event" }).click();
  await expect(page.getByTestId("walkthrough-label")).toHaveText("Beta");
  await expect(nodes(page, "command").filter({ hasText: "Do Beta" })).toHaveCount(1);
  await expect(nodes(page, "command").filter({ hasText: "Do Alpha" })).toHaveCount(0);
  expect([await layoutXOf(page, "Alpha"), await layoutXOf(page, "Beta")]).toEqual(before);

  // Alpha's Aggregate is out of scope now, so its band collapses and Beta's own
  // Command comes back to it — the slice reads as one group (us-00029-AC-1.3)
  await expect(nodes(page, "aggregate")).toHaveCount(0);
  expect(Math.abs(await gap())).toBeLessThan(Math.abs(spread));

  // the Actor is two relation hops from Beta, so scope 1 hides it and scope 2 shows
  // it (AC-4.1). The scope walks relations, not the timeline: Alpha and Beta are
  // ordered neighbours with no relation between them, so no scope reaches Alpha's
  // Command from Beta.
  await expect(nodes(page, "actor")).toHaveCount(0);
  await page.getByLabel("Reading scope").fill("2");
  await expect(nodes(page, "actor").filter({ hasText: "Buyer" })).toHaveCount(1);
  await expect(nodes(page, "command").filter({ hasText: "Do Alpha" })).toHaveCount(0);
});

test("a hovered edge's label is not swallowed by a sticky it crosses [issue-00034]", async ({
  page,
}) => {
  await openBoard(page);
  await openFileMenu(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await expect(nodes(page, "domainEvent")).not.toHaveCount(0);

  // "emits" runs from the External System down past the Command sharing its column,
  // so its label lands on that sticky — the case from the report.
  await page.locator('.react-flow__edge[data-id="r6"]').dispatchEvent("mouseover");
  const label = page.locator(".react-flow__edgelabel-renderer > div").filter({ hasText: "emits" });
  await expect(label).toBeVisible();

  // Topmost-first at the label's own centre: nothing belonging to a node may sit
  // above it, or the relation's delete control cannot be clicked either.
  const stack = await label.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return document
      .elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      .map((e) => (e.closest(".react-flow__node") ? "node" : e.closest(".react-flow__edgelabel-renderer") ? "label" : "other"));
  });
  expect(stack.indexOf("label")).toBeGreaterThan(-1);
  expect(stack.indexOf("label")).toBeLessThan(
    stack.indexOf("node") === -1 ? Number.POSITIVE_INFINITY : stack.indexOf("node"),
  );
});

test("the step pulse is dropped where the reader prefers reduced motion [us-00028-FR-2]", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openBoard(page);
  await addContext(page);
  await addLabeledEvent(page, "Alpha");
  await page.getByRole("button", { name: "Walk" }).click();

  const sticky = nodes(page, "domainEvent").filter({ hasText: "Alpha" });
  // the ring still marks the step — only its animation is gone
  await expect.poll(() => stickyStyle(sticky, "box-shadow")).toContain(STEP_RING);
  expect(await stickyStyle(sticky, "animation-name")).toBe("none");
});

test("discovery mode is Big-Picture only; converge builds structured events [us-00016-AC-1.1, us-00017-AC-1.1]", async ({
  page,
}) => {
  await openBoard(page); // default Design level
  // unavailable off Big Picture (us-00016-AC-1.1)
  await expect(page.getByTestId("discovery-controls")).toHaveCount(0);

  await page.getByRole("button", { name: "Big Picture" }).click();
  await expect(page.getByTestId("discovery-controls")).toBeVisible();

  // enter discovery → the structured board is replaced by the wall surface
  await page.getByRole("button", { name: "Discover" }).click();
  await expect(page.getByRole("button", { name: "Converge" })).toBeVisible();

  // drop two unordered events via the toolbar (RF pane double-click also works,
  // but is not needed to exercise the flow); they are wall stickies, not model nodes
  await page.getByRole("button", { name: "Add wall event" }).click();
  await page.getByRole("button", { name: "Add wall event" }).click();
  await expect(page.getByTestId("discovery-node")).toHaveCount(2);
  await expect(nodes(page, "domainEvent")).toHaveCount(0); // model untouched while diverging

  // converge → wall clears, mode exits, structured Domain Events appear
  await page.getByRole("button", { name: "Converge" }).click();
  await expect(page.getByRole("button", { name: "Converge" })).toHaveCount(0);
  await expect(page.getByTestId("discovery-node")).toHaveCount(0);
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
});

test("the Converge button is legible: white text on the dark fill [issue-00016]", async ({
  page,
}) => {
  await openBoard(page);
  await page.getByRole("button", { name: "Big Picture" }).click();
  await page.getByRole("button", { name: "Discover" }).click();
  const converge = page.getByRole("button", { name: "Converge" });
  await expect(converge).toBeVisible();
  const color = await converge.evaluate((el) => getComputedStyle(el).color);
  expect(color).toBe("rgb(255, 255, 255)");
});

test("renames a wall event inline without spawning extra events [us-00016-AC-2.1/4.1]", async ({
  page,
}) => {
  await openBoard(page);
  await page.getByRole("button", { name: "Big Picture" }).click();
  await page.getByRole("button", { name: "Discover" }).click();
  await page.getByRole("button", { name: "Add wall event" }).click();
  await expect(page.getByTestId("discovery-node")).toHaveCount(1);

  // double-clicking the node enters rename mode; the count stays 1 (rename is on
  // the node's own label, not a board-add gesture)
  await page.getByTestId("discovery-node").dblclick();
  await expect(page.getByTestId("discovery-node")).toHaveCount(1);
  await page.getByTestId("discovery-node").getByRole("textbox").fill("Order Placed");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("discovery-node")).toContainText("Order Placed");

  // the delete affordance removes it from the wall
  await page.getByTestId("discovery-node").getByRole("button", { name: "Delete event" }).click();
  await expect(page.getByTestId("discovery-node")).toHaveCount(0);
});

test("the discovery wall survives a reload and stays out of the exported DSL [us-00016-AC-5.1/6.1]", async ({
  page,
}) => {
  await openBoard(page);
  await page.getByRole("button", { name: "Big Picture" }).click();
  await page.getByRole("button", { name: "Discover" }).click();
  await page.getByRole("button", { name: "Add wall event" }).click();
  await expect(page.getByTestId("discovery-node")).toHaveCount(1);

  // the wall is never in the model DSL: exporting an otherwise-empty model yields
  // no nodes (us-00016-AC-5.1)
  await openFileMenu(page);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export" }).click(),
  ]);
  const exported = readExport(await download.path());
  expect(exported.nodes).toHaveLength(0);

  // reload restores the wall on re-entry (us-00016-AC-6.1)
  await page.waitForTimeout(600); // autosave debounce
  await page.reload();
  await page.getByRole("button", { name: "Big Picture" }).click();
  await page.getByRole("button", { name: "Discover" }).click();
  await expect(page.getByTestId("discovery-node")).toHaveCount(1);
});

test("search highlights matching elements and reports a count [us-00018-AC-1.1]", async ({
  page,
}) => {
  await openBoard(page);
  await addContext(page);
  await addLabeledEvent(page, "Order Placed");
  await page.locator(".react-flow__pane").click({ position: { x: 10, y: 10 } });
  await addLabeledEvent(page, "Payment Taken");

  await page.getByLabel("Search elements").fill("order");
  await expect(page.getByTestId("search-count")).toHaveText("1");
  // the matching node carries the search ring (boxShadow); the other does not
  const ring = (label: string) =>
    nodes(page, "domainEvent")
      .filter({ hasText: label })
      .evaluate((el) => getComputedStyle(el).boxShadow);
  expect(await ring("Order Placed")).not.toBe("none");
  expect(await ring("Payment Taken")).toBe("none");
});

test("type filter hides non-selected types; composes with Level [us-00018-AC-3.1/7.1, spec-00006-XAC-2.1]", async ({
  page,
}) => {
  await openBoard(page); // Design
  await addUngroupedEvent(page); // a Domain Event, selected
  await slice(page, "+ Command (produces)"); // adds a Command
  await expect(nodes(page, "command")).toHaveCount(1);

  // filter to Domain Events only → the Command is hidden
  await page.getByRole("button", { name: "Filter" }).click();
  await page.getByTestId("filter-popover").getByRole("button", { name: "Domain Event" }).click();
  await expect(nodes(page, "command")).toHaveCount(0);
  await expect(nodes(page, "domainEvent")).toHaveCount(1);

  // Big Picture already hides Commands; selecting Command in the filter can't
  // reveal it (Level still bounds the view) [us-00018-AC-7.1]
  await page.getByTestId("filter-popover").getByRole("button", { name: "Command" }).click();
  await page.getByRole("button", { name: "Big Picture" }).click();
  await expect(nodes(page, "command")).toHaveCount(0);
});

test("search and filter never change the exported model [us-00018-AC-5.1, spec-00006-XAC-1.1]", async ({
  page,
}) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await expect(nodes(page, "domainEvent")).toHaveCount(2);

  const exportNow = async () => {
    await openFileMenu(page);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Export" }).click(),
    ]);
    return readExport(await download.path());
  };
  const before = await exportNow();

  // apply a query + type filter, then export again
  await page.getByLabel("Search elements").fill("order");
  await page.getByRole("button", { name: "Filter" }).click();
  await page.getByTestId("filter-popover").getByRole("button", { name: "Domain Event" }).click();
  const after = await exportNow();

  expect(normalize(after)).toEqual(normalize(before)); // identical model
});

test("types and names the subdomain a Bounded Context realises; export carries it [us-00019-AC-1.1/2.1/3.1, decision-00016]", async ({
  page,
}) => {
  await openBoard(page);
  await addContext(page);
  const badge = page.getByText("Core", { exact: true });
  await expect(badge).toHaveCount(0); // unclassified by default

  // classify via the context ⋯ menu, then the badge shows (us-00019-AC-1.1)
  await page.getByRole("button", { name: "Context options" }).click();
  // the menu must actually be on screen (not clipped by the header's scroll
  // container) — a plain toBeVisible passes even when clipped, so assert viewport
  await expect(page.getByRole("button", { name: "Core", exact: true })).toBeInViewport();
  await page.getByRole("button", { name: "Core", exact: true }).click();
  await expect(badge).toBeVisible();

  // export carries the classification (us-00019-AC-3.1)
  await openFileMenu(page);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export" }).click(),
  ]);
  const exported = readExport(await download.path());
  expect(exported.version).toBe("6.0");
  // the subdomain is named after its context by default (decision-00016)
  expect(exported.contexts[0].subdomain).toEqual({ name: exported.contexts[0].name, type: "core" });

  // naming the subdomain apart from its context is exported too (decision-00016)
  await page.getByRole("button", { name: "Context options" }).click();
  page.once("dialog", (d) => void d.accept("Sales"));
  await page.getByRole("button", { name: "Subdomain name" }).click();
  await openFileMenu(page);
  const [renamed] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export" }).click(),
  ]);
  const named = readExport(await renamed.path());
  expect(named.contexts[0].subdomain).toEqual({ name: "Sales", type: "core" });

  // re-selecting the same subdomain clears it (us-00019-AC-2.1)
  await page.getByRole("button", { name: "Context options" }).click();
  await page.getByRole("button", { name: "Core", exact: true }).click();
  await expect(badge).toHaveCount(0);
});

test("marks a context as a Big Ball of Mud and shows it on the Context Map [decision-00015]", async ({
  page,
}) => {
  await openBoard(page);
  await addContext(page);
  const badge = page.getByText("Big Ball of Mud", { exact: true });
  await expect(badge).toHaveCount(0);

  // mark via the context ⋯ menu → legend badge shows
  await page.getByRole("button", { name: "Context options" }).click();
  await page.getByRole("button", { name: "Big Ball of Mud", exact: true }).click();
  await expect(badge).toBeVisible();

  // the Context Map card carries the same designation
  await page.getByRole("button", { name: "Context Map" }).click();
  await expect(page.getByTestId("context-node").getByText("Big Ball of Mud")).toBeVisible();
  await page.getByRole("button", { name: "Board" }).click();

  // re-selecting clears it
  await page.getByRole("button", { name: "Context options" }).click();
  await page.getByRole("button", { name: "Big Ball of Mud", exact: true }).click();
  await expect(badge).toHaveCount(0);
});

test("sets a context's own level from its menu, and clears it [plan-00026-AC-10]", async ({ page }) => {
  await openBoard(page);
  await addContext(page);
  const exportNow = async () => {
    await openFileMenu(page);
    const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export" }).click()]);
    return readExport(await d.path());
  };

  await page.getByRole("button", { name: "Context options" }).click();
  const select = page.getByRole("combobox", { name: "Context level" });
  await expect(select.locator("option")).toHaveText(["Model's level", "Big Picture", "Process", "Design"]);
  await select.selectOption("big-picture");
  expect((await exportNow()).contexts[0].level).toBe("big-picture");

  await page.getByRole("button", { name: "Context options" }).click();
  await page.getByRole("combobox", { name: "Context level" }).selectOption("");
  expect((await exportNow()).contexts[0]).not.toHaveProperty("level");
});

test("sets a context's purpose and shows it with its terms on the Context Map [plan-00025-AC-7]", async ({ page }) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("context-map.json"));
  await expect(nodes(page, "domainEvent")).toHaveCount(1);

  // set the purpose from Ordering's ⋯ menu
  await page.getByRole("button", { name: "Context options" }).first().click();
  page.once("dialog", (d) => void d.accept("Take orders."));
  await page.getByRole("button", { name: "Purpose" }).click();

  // the Context Map card shows the purpose and the terms of its language
  await page.getByRole("button", { name: "Context Map" }).click();
  const card = page.getByTestId("context-node").filter({ hasText: "Ordering" });
  await expect(card.getByTestId("context-node-purpose")).toHaveText("Take orders.");
  await expect(card.getByTestId("context-node-language")).toHaveText("Order");
  await expect(card.getByTestId("context-node-language")).toHaveAttribute(
    "title",
    "Order - A basket the customer committed to pay.",
  );
  await page.getByRole("button", { name: "Board" }).click();

  // an empty answer clears it
  await page.getByRole("button", { name: "Context options" }).first().click();
  page.once("dialog", (d) => void d.accept(""));
  await page.getByRole("button", { name: "Purpose" }).click();
  await page.getByRole("button", { name: "Context Map" }).click();
  await expect(page.getByTestId("context-node-purpose")).toHaveCount(0);
});

test("Context Map renders contexts + a typed relationship; edits and deletes it; leaves the board intact [us-00020-AC-1.1/3.1/4.1/7.1]", async ({
  page,
}) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("context-map.json"));
  await expect(nodes(page, "domainEvent")).toHaveCount(1);

  // export the board before opening the map (for the unchanged check)
  const exportNow = async () => {
    await openFileMenu(page);
    const [d] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Export" }).click(),
    ]);
    return readExport(await d.path());
  };
  const before = await exportNow();

  // open the Context Map → 2 context nodes + 1 relationship edge (us-00020-AC-1.1)
  await page.getByRole("button", { name: "Context Map" }).click();
  await expect(page.getByTestId("context-node")).toHaveCount(2);
  const relLabel = page.getByTestId("context-relation-label");
  await expect(relLabel).toHaveCount(1);
  await expect(relLabel.getByLabel("Relationship type")).toHaveValue("customerSupplier");

  // retype it (us-00020-AC-3.1)
  await relLabel.getByLabel("Relationship type").selectOption("acl");
  await expect(relLabel.getByLabel("Relationship type")).toHaveValue("acl");

  // hover isolation matches the board: the relationship flows and its delete
  // appears only while hovered (design-00003 Tier C)
  await expect(page.getByRole("button", { name: "Delete relationship" })).toHaveCount(0);
  await relLabel.hover();
  await expect(page.locator(".react-flow__edge").first()).toHaveClass(/animated/);

  // delete it (us-00020-AC-4.1)
  await relLabel.getByRole("button", { name: "Delete relationship" }).click();
  await expect(page.getByTestId("context-relation-label")).toHaveCount(0);

  // back to the board; nothing about the elements changed (us-00020-AC-7.1)
  await page.getByRole("button", { name: "Context Map" }).click();
  await expect(nodes(page, "domainEvent")).toHaveCount(1);
  const after = await exportNow();
  expect(after.nodes).toEqual(before.nodes);
  expect(after.edges).toEqual(before.edges);
  expect(after.contexts).toEqual(before.contexts);
});

test("captures a named snapshot, keeps it out of the export, and restores it [us-00021-AC-1.1/2.1/5.1, spec-00008-XAC-1.1]", async ({
  page,
}) => {
  await openBoard(page);
  await addContext(page);
  await addLabeledEvent(page, "Order Placed");
  await expect(nodes(page, "domainEvent")).toHaveCount(1);

  // capture the current model as "as-is" (us-00021-AC-1.1/2.1)
  await page.getByRole("button", { name: "Versions", exact: true }).click();
  page.once("dialog", (d) => d.accept("as-is"));
  await page.getByRole("button", { name: "Capture snapshot" }).click();
  await expect(page.getByTestId("snapshot-row")).toHaveCount(1);
  await expect(page.getByTestId("snapshot-row")).toContainText("as-is");
  // the row also shows the creation time (us-00021-AC-2.1)
  await expect(page.getByTestId("snapshot-time")).toHaveText(/\d/);
  await page.getByRole("button", { name: "Versions", exact: true }).click(); // close the panel

  // the snapshot never appears in the model's export (spec-00008-XAC-1.1)
  await openFileMenu(page);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export" }).click(),
  ]);
  const exported = parse(readFileSync(await download.path(), "utf8"));
  expect(exported.snapshots).toBeUndefined();

  // diverge the model, then restore the snapshot (us-00021-AC-5.1)
  await page.locator(".react-flow__pane").click({ position: { x: 10, y: 10 } });
  await addLabeledEvent(page, "Order Shipped");
  await expect(nodes(page, "domainEvent")).toHaveCount(2);

  await page.getByRole("button", { name: "Versions", exact: true }).click();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Restore as-is" }).click();
  await expect(nodes(page, "domainEvent")).toHaveCount(1);
  await expect(nodes(page, "domainEvent")).toContainText("Order Placed");
});

test("compare shows a unified diff — added, removed, summary, read-only, unchanged board [us-00023-AC-1.1/2.1/4.1/5.1/6.1/7.1, spec-00008-XAC-3.1]", async ({
  page,
}) => {
  const exportNow = async () => {
    await openFileMenu(page);
    const [d] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Export" }).click(),
    ]);
    return readExport(await d.path());
  };

  await openBoard(page);
  await addContext(page);
  await addLabeledEvent(page, "Order Placed");

  await page.getByRole("button", { name: "Versions", exact: true }).click();
  page.once("dialog", (d) => d.accept("as-is"));
  await page.getByRole("button", { name: "Capture snapshot" }).click();
  await expect(page.getByTestId("snapshot-row")).toHaveCount(1);
  // Compare needs two snapshots (us-00023-AC-7.1): disabled + side pickers hidden.
  await expect(page.getByTestId("compare-open")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Compare left = as-is" })).toHaveCount(0);
  await page.getByRole("button", { name: "Versions", exact: true }).click();

  await page.locator(".react-flow__pane").click({ position: { x: 10, y: 10 } });
  await addLabeledEvent(page, "Order Shipped");
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
  const before = await exportNow();

  await page.getByRole("button", { name: "Versions", exact: true }).click();
  page.once("dialog", (d) => d.accept("to-be"));
  await page.getByRole("button", { name: "Capture snapshot" }).click();
  await expect(page.getByTestId("snapshot-row")).toHaveCount(2);

  // base = as-is → target = to-be: one Domain Event added (us-00023-AC-1.1)
  await page.getByRole("button", { name: "Compare left = as-is" }).click();
  await page.getByRole("button", { name: "Compare right = to-be" }).click();
  await page.getByTestId("compare-open").click();
  await expect(page.getByTestId("compare-view")).toBeVisible();
  await expect(page.getByTestId("diff-summary")).toContainText("+1 added");
  await expect(page.getByTestId("diff-summary")).toContainText("−0 removed");
  // the diff board is the target, so it shows both events
  const diffEvents = page.getByTestId("diff-board").locator(".react-flow__node-domainEvent");
  await expect(diffEvents).toHaveCount(2);

  // read-only: a delivered double-click opens no editor (us-00023-AC-5.1)
  await diffEvents.first().dblclick({ force: true });
  await expect(page.getByTestId("diff-board").getByRole("textbox")).toHaveCount(0);

  // swap the pair (base = to-be → target = as-is): now one event is removed
  // (us-00023-AC-2.1 / AC-4.1 recompute)
  await page.getByLabel("left snapshot").selectOption({ label: "to-be" });
  await page.getByLabel("right snapshot").selectOption({ label: "as-is" });
  await expect(page.getByTestId("diff-summary")).toContainText("−1 removed");
  await expect(page.getByTestId("diff-removed")).toContainText("Order Shipped");

  // close → unchanged live board (us-00023-AC-6.1, spec-00008-XAC-3.1)
  await page.getByRole("button", { name: "Close compare" }).click();
  await expect(page.getByTestId("compare-view")).toHaveCount(0);
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
  expect(normalize(await exportNow())).toEqual(normalize(before));
});

test("compare boards render with a non-zero height [issue-00014]", async ({ page }) => {
  await openBoard(page);
  await addContext(page);
  await addLabeledEvent(page, "Order Placed");

  const capture = async (name: string) => {
    await page.getByRole("button", { name: "Versions", exact: true }).click();
    page.once("dialog", (d) => d.accept(name));
    await page.getByRole("button", { name: "Capture snapshot" }).click();
    await page.getByRole("button", { name: "Versions", exact: true }).click();
  };
  await capture("as-is");
  await page.locator(".react-flow__pane").click({ position: { x: 10, y: 10 } });
  await addLabeledEvent(page, "Order Shipped");
  await capture("to-be");

  await page.getByRole("button", { name: "Versions", exact: true }).click();
  await page.getByRole("button", { name: "Compare left = as-is" }).click();
  await page.getByRole("button", { name: "Compare right = to-be" }).click();
  await page.getByTestId("compare-open").click();
  await expect(page.getByTestId("compare-view")).toBeVisible();

  // The board slot must actually occupy vertical space — otherwise React Flow
  // renders into a 0-height container and the modeller sees a blank Compare view.
  const box = await page.getByTestId("diff-board").locator(".react-flow").boundingBox();
  expect(box?.height ?? 0).toBeGreaterThan(200);
});

test("compare diff lays out all bands so level-hidden types don't overlap [issue-00015]", async ({
  page,
}) => {
  await openBoard(page); // Design
  await addUngroupedEvent(page); // a Domain Event, selected
  await slice(page, "+ Command (produces)"); // Command is hidden (collapsed) at Big Picture
  await expect(nodes(page, "command")).toHaveCount(1);

  // Capture at Big Picture, where the Command band is hidden on the live board.
  await page.getByRole("button", { name: "Big Picture" }).click();
  const capture = async (name: string) => {
    await page.getByRole("button", { name: "Versions", exact: true }).click();
    page.once("dialog", (d) => d.accept(name));
    await page.getByRole("button", { name: "Capture snapshot" }).click();
    await page.getByRole("button", { name: "Versions", exact: true }).click();
  };
  await capture("v1");
  await capture("v2");

  await page.getByRole("button", { name: "Versions", exact: true }).click();
  await page.getByRole("button", { name: "Compare left = v1" }).click();
  await page.getByRole("button", { name: "Compare right = v2" }).click();
  await page.getByTestId("compare-open").click();
  await expect(page.getByTestId("compare-view")).toBeVisible();

  // The diff renders every element, so it must lay out in full bands: the Command
  // sits in its own band above the Domain Event, not collapsed on top of it.
  const cmd = await page.getByTestId("diff-board").locator(".react-flow__node-command").boundingBox();
  const evt = await page
    .getByTestId("diff-board")
    .locator(".react-flow__node-domainEvent")
    .boundingBox();
  expect(cmd && evt).toBeTruthy();
  expect(cmd!.y + cmd!.height).toBeLessThanOrEqual(evt!.y + 2); // Command fully above the event
});

test("compare diff shows what changed: struck old label, direction chip, hover detail [us-00023-AC-8.1/8.2/9.1]", async ({
  page,
}) => {
  await openBoard(page); // Design
  await addContext(page);
  await addLabeledEvent(page, "测试3"); // event A
  await page.locator(".react-flow__pane").click({ position: { x: 10, y: 10 } });
  await addLabeledEvent(page, "E2"); // event B (A before B on the timeline)

  const capture = async (name: string) => {
    await page.getByRole("button", { name: "Versions", exact: true }).click();
    page.once("dialog", (d) => d.accept(name));
    await page.getByRole("button", { name: "Capture snapshot" }).click();
    await page.getByRole("button", { name: "Versions", exact: true }).click();
  };
  await capture("v1");

  // Change A: rename it and move it later on the timeline.
  await nodes(page, "domainEvent").filter({ hasText: "测试3" }).click();
  await page.getByLabel("Label", { exact: true }).fill("测试3改");
  await page.getByRole("button", { name: "Move later" }).click();
  await capture("v2");

  await page.getByRole("button", { name: "Versions", exact: true }).click();
  await page.getByRole("button", { name: "Compare left = v1" }).click();
  await page.getByRole("button", { name: "Compare right = v2" }).click();
  await page.getByTestId("compare-open").click();
  await expect(page.getByTestId("compare-view")).toBeVisible();

  const changed = page
    .getByTestId("diff-board")
    .locator(".react-flow__node-domainEvent")
    .filter({ hasText: "测试3改" });
  // AC-8.1: previous label struck-through on the element
  await expect(changed.getByTestId("diff-renamed-from")).toHaveText("测试3");
  // AC-8.2: order shown as a direction chip, not a slot number
  await expect(changed.getByTestId("diff-chips")).toContainText("later");
  await expect(changed.getByTestId("diff-chips")).not.toContainText(/\d/);
  // AC-9.1: full field-level detail on hover (native title)
  const detail = await changed.locator("[title]").first().getAttribute("title");
  expect(detail).toContain("label: 测试3 → 测试3改");
});

// spec-00012: Projects — create, reopen from Recent, delete
test("a fresh browser lands on Recent with no board [us-00030-AC-5.1]", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("projects-dialog")).toBeVisible();
  await expect(page.getByText("No projects yet.", { exact: false })).toBeVisible();
  await expect(page.locator(".react-flow")).toHaveCount(0);
});

test("creating a Project opens an empty board and lists it [us-00030-AC-1.1]", async ({ page }) => {
  await openBoard(page, "Ordering");
  await expect(page.getByTestId("projects-dialog")).toHaveCount(0);
  await expect(nodes(page, "domainEvent")).toHaveCount(0);
  await openProjects(page);
  await expect(page.getByTestId("recent-projects")).toContainText("Ordering");
});

test("a reload reopens the Project that was open [us-00030-AC-4.1]", async ({ page }) => {
  await openBoard(page, "Ordering");
  await addContext(page);
  await addLabeledEvent(page, "Order Placed");
  await page.waitForTimeout(600); // let autosave persist the Project

  await page.reload();
  await expect(nodes(page, "domainEvent").filter({ hasText: "Order Placed" })).toHaveCount(1);
});

test("switching Projects carries nothing over [us-00030-AC-3.1]", async ({ page }) => {
  await openBoard(page, "Ordering");
  await addContext(page);
  await addLabeledEvent(page, "Order Placed");
  await page.waitForTimeout(600);

  // A second Project starts empty...
  await openProjects(page);
  await createProject(page, "Payment");
  await expect(nodes(page, "domainEvent")).toHaveCount(0);

  // ...and the first still holds its own board.
  await openProjects(page);
  await page.getByRole("button", { name: "Open Ordering" }).click();
  await expect(nodes(page, "domainEvent").filter({ hasText: "Order Placed" })).toHaveCount(1);
});

test("a deleted Project stays gone, and its sibling does not [us-00030-AC-6.1]", async ({ page }) => {
  await openBoard(page, "Ordering");
  await openProjects(page);
  await createProject(page, "Payment");

  await openProjects(page);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Delete Ordering" }).click();
  await expect(page.getByTestId("recent-projects")).not.toContainText("Ordering");

  await page.reload();
  await openProjects(page);
  await expect(page.getByTestId("recent-projects")).not.toContainText("Ordering");
  await expect(page.getByTestId("recent-projects")).toContainText("Payment");
});

// spec-00010: Bounded Context Focus + compact header
// The Context Map is a separate canvas of a handful of context cards, and still
// dims them with opacity (`NODE_DIM_OPACITY` in context-map-canvas.tsx); the board
// itself mutes by colour instead — see `stickyDimmed` (issue-00029).
const DIM = "0.15";

test("a context click keeps only its slice; Cmd/Shift-click adds; the toolbar and Esc clear it [plan-00029-AC-1/2/3/4/10]", async ({
  page,
}) => {
  await openBoard(page);
  await addContext(page); // Context 1
  await addContext(page); // Context 2
  const addBtns = page.getByRole("button", { name: "Add Event", exact: true });
  await addBtns.nth(0).click(); // event in Context 1 (selected on add)
  await page.getByLabel("Label", { exact: true }).fill("Alpha");
  await addBtns.nth(1).click(); // event in Context 2
  await page.getByLabel("Label", { exact: true }).fill("Bravo");
  await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });

  const alpha = nodes(page, "domainEvent").filter({ hasText: "Alpha" });
  const bravo = nodes(page, "domainEvent").filter({ hasText: "Bravo" });
  const chip = (n: number) => page.getByRole("button", { name: `Context ${n}`, exact: true });
  const scope = page.getByTestId("context-scope");

  // a click reads that context alone: the other is hidden, not dimmed (AC-1)
  await chip(1).click();
  await expect(bravo).toHaveCount(0);
  await expect(alpha).toHaveCount(1);
  await expectDimmed(alpha, false);
  await expect(chip(1)).toHaveAttribute("aria-pressed", "true");
  await expect(scope).toHaveText("Context 1");

  // another click swaps it; clicking the only one again shows the whole board (AC-2)
  await chip(2).click();
  await expect(alpha).toHaveCount(0);
  await expect(bravo).toHaveCount(1);
  await chip(2).click();
  await expect(alpha).toHaveCount(1);
  await expect(bravo).toHaveCount(1);
  await expect(scope).toHaveCount(0);

  // Shift-click adds and removes (AC-3)
  await chip(1).click();
  await chip(2).click({ modifiers: ["Shift"] });
  await expect(alpha).toHaveCount(1);
  await expect(bravo).toHaveCount(1);
  await expect(scope).toHaveText("Context 1, Context 2");
  await chip(1).click({ modifiers: ["Shift"] });
  await expect(alpha).toHaveCount(0);
  await expect(scope).toHaveText("Context 2");

  // a click on empty board keeps the scope; Esc clears it (AC-4)
  await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
  await expect(alpha).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(alpha).toHaveCount(1);

  // so does the toolbar's clear button (AC-4)
  await chip(1).click();
  await expect(bravo).toHaveCount(0);
  await page.getByRole("button", { name: "Clear context scope" }).click();
  await expect(bravo).toHaveCount(1);

  // the chip menu no longer isolates a context, and nothing dims a context (AC-10)
  await page.getByRole("button", { name: "Context options" }).first().click();
  await expect(page.getByRole("button", { name: "Isolate this context" })).toHaveCount(0);
});

test("a resting relationship label stays under the contexts it crosses [issue-00035]", async ({
  page,
}) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("context-map-overlap.json"));
  await page.getByRole("button", { name: "Context Map" }).click();
  await expect(page.getByTestId("context-node")).toHaveCount(3);

  // Ordering → Shipping spans the row, so its label lands on Payment, the context
  // laid out between them. Context Map labels are always visible, so an always-on
  // lift would leave one covering that card's name.
  const label = page.getByTestId("context-relation-label");
  const stack = async () =>
    label.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return document
        .elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        .map((e) =>
          e.closest(".react-flow__node")
            ? "node"
            : e.closest(".react-flow__edgelabel-renderer")
              ? "label"
              : "other",
        );
    });
  const above = (s: string[], a: string, b: string) =>
    s.indexOf(a) > -1 && (s.indexOf(b) === -1 || s.indexOf(a) < s.indexOf(b));

  await expect(page.locator(".react-flow__node").filter({ hasText: "Payment" })).toBeVisible();
  expect(above(await stack(), "node", "label")).toBe(true);

  // Hovering the relationship is what lifts it: the picker and the delete have to be
  // reachable wherever the label lands (issue-00034), and the line is reachable even
  // where the label is covered.
  await page.locator('.react-flow__edge[data-id="cr1"]').dispatchEvent("mouseover");
  await expect(page.getByRole("button", { name: "Delete relationship" })).toBeVisible();
  expect(above(await stack(), "label", "node")).toBe(true);
});

test("the Context Map selects the board's context scope, hiding nothing on the map itself [plan-00029-AC-8, design-00003]", async ({
  page,
}) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("context-map-focus.json"));
  await expect(nodes(page, "domainEvent")).toHaveCount(1);
  await page.getByRole("button", { name: "Context Map" }).click();
  await expect(page.getByTestId("context-node")).toHaveCount(3);

  // opacity lives on the React Flow node wrapper, not the context card
  const ctx = (name: string) => page.locator(".react-flow__node").filter({ hasText: name });
  const ordering = ctx("Ordering");
  const shipping = ctx("Shipping"); // no relationship — never in Ordering's neighbourhood
  const payment = ctx("Payment");
  const flowing = page.locator(".react-flow__edge.animated");
  const pane = page.locator(".react-flow__pane");

  // neutral: nothing dims, nothing flows
  await expect(shipping).toHaveCSS("opacity", "1");
  await expect(flowing).toHaveCount(0);

  // click Ordering → it and its one-relationship-away neighbour stay vivid, the
  // unrelated context dims, and the relationship flows; nothing is hidden
  await ordering.click();
  await expect(page.getByTestId("context-node")).toHaveCount(3);
  await expect(ordering).toHaveCSS("opacity", "1");
  await expect(payment).toHaveCSS("opacity", "1");
  await expect(shipping).toHaveCSS("opacity", DIM);
  await expect(flowing).toHaveCount(1);
  await expect(page.getByTestId("context-scope")).toHaveText("Ordering");

  // the selection is sticky: hovering another context does not steal it, and a
  // click on empty map keeps it
  await shipping.hover();
  await expect(shipping).toHaveCSS("opacity", DIM);
  await pane.click({ position: { x: 20, y: 20 } });
  await expect(shipping).toHaveCSS("opacity", DIM);

  // Shift-click adds Shipping to the scope
  await shipping.click({ modifiers: ["Shift"] });
  await expect(shipping).toHaveCSS("opacity", "1");
  await expect(page.getByTestId("context-scope")).toHaveText("Ordering, Shipping");

  // a plain click narrows the scope back to that one context; clicking it again clears
  await ordering.click();
  await expect(shipping).toHaveCSS("opacity", DIM);
  await ordering.click();
  await pane.hover({ position: { x: 20, y: 20 } });
  await expect(shipping).toHaveCSS("opacity", "1");
  await expect(flowing).toHaveCount(0);

  // with nothing selected, a hover previews that context's neighbourhood
  await shipping.hover();
  await expect(shipping).toHaveCSS("opacity", "1");
  await expect(ordering).toHaveCSS("opacity", DIM);

  // the scope chosen here is the board's: back on the board only Shipping's slice is
  // left, which holds no Domain Event of the fixture
  await shipping.click();
  await page.getByRole("button", { name: "Context Map" }).click();
  await expect(nodes(page, "domainEvent")).toHaveCount(0);
  await page.getByRole("button", { name: "Clear context scope" }).click();
  await expect(nodes(page, "domainEvent")).toHaveCount(1);
});

test("a scope of several contexts keeps each one's neighbours on the Context Map [plan-00029-AC-8]", async ({
  page,
}) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("context-map-scope.json"));
  await page.getByRole("button", { name: "Context Map" }).click();
  await expect(page.getByTestId("context-node")).toHaveCount(5);
  const ctx = (name: string) => page.locator(".react-flow__node").filter({ hasText: name });

  // Ordering and Shipping together: each keeps its own one-hop neighbour and that
  // relationship vivid; Catalog, related to neither, dims
  await ctx("Ordering").click();
  await ctx("Shipping").click({ modifiers: ["Shift"] });
  for (const name of ["Ordering", "Payment", "Shipping", "Invoicing"]) {
    await expect(ctx(name)).toHaveCSS("opacity", "1");
  }
  await expect(ctx("Catalog")).toHaveCSS("opacity", DIM);
  await expect(page.locator(".react-flow__edge.animated")).toHaveCount(2);
});

test("the context header stays one fixed-height row as contexts scale [us-00024-AC-5.1]", async ({
  page,
}) => {
  await openBoard(page);
  await addContext(page);
  const legend = page.getByTestId("context-legend");
  const oneRow = (await legend.boundingBox())!.height;

  for (let i = 0; i < 11; i++) await addContext(page); // 12 contexts total
  await expect(page.getByRole("button", { name: /^Context \d+$/ })).toHaveCount(12);

  const manyRows = (await legend.boundingBox())!.height;
  expect(Math.abs(manyRows - oneRow)).toBeLessThan(4); // no vertical growth
});

test("a committed scope is sticky vs node hover; only in-scope lines trace [design-00003]", async ({
  page,
}) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await page.getByRole("button", { name: "Design" }).click(); // show every node/edge
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
  const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
  const edge = (id: string) => page.locator(`.react-flow__edge[data-id="${id}"]`);

  // commit a scope: select rm1 → chain {rm1, e1} bright, an unrelated node dims
  await nodes(page, "readModel").click();
  await expectDimmed(node("rm1"), false);
  await expectDimmed(node("ex1"), true);

  // hovering another NODE must NOT steal the committed highlight
  await nodes(page, "externalSystem").hover({ force: true });
  await expectDimmed(node("rm1"), false); // still bright
  await expectDimmed(node("ex1"), true); // hover ignored, still dim

  // hovering an OUT-OF-SCOPE line (r1: a1→c1) does nothing while committed
  await edge("r1").hover({ force: true });
  await expect(edge("r1")).not.toHaveClass(/animated/);
  await expectDimmed(node("rm1"), false); // committed scope unchanged
  await expectDimmed(node("a1"), true); // out-of-scope endpoint stays dim

  // hovering an IN-SCOPE line (r4: e1→rm1) still traces it
  await edge("r4").hover({ force: true });
  await expect(edge("r4")).toHaveClass(/animated/);
  await expectDimmed(node("rm1"), false); // endpoint bright
});

// ---------------------------------------------------------------------------
// Canvas re-render guards (issue-00019). View-only interactions must not cost
// work proportional to the whole board. Thresholds count DOM elements touched,
// not milliseconds, so the guards stay deterministic on any machine.
// ---------------------------------------------------------------------------

/** A board of `times` copies of model.json (8 nodes / 6 edges each), as an upload
 *  buffer — big enough that a whole-board re-render is unmistakable. */
// Frame clock: the wasted re-render work during a zoom produces *identical* DOM,
// so mutation counts cannot see it — the observable cost is frame length.
const FRAME_CLOCK = `
window.__f = { on: false, last: 0, frames: [] };
const tick = () => {
  const t = performance.now();
  if (window.__f.on) window.__f.frames.push(t - window.__f.last);
  window.__f.last = t;
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
window.__frameStart = () => { window.__f.frames = []; window.__f.last = performance.now(); window.__f.on = true; };
window.__frameStop = () => {
  window.__f.on = false;
  // The *second* worst frame, not the worst: the regression this measures stalls every
  // frame of the gesture, so the second worst proves it just as well — and unlike the
  // worst it cannot be set by a single GC/scheduling stall (issue-00020).
  const f = [...window.__f.frames].sort((a, b) => b - a);
  return { count: f.length, second: Math.round(f[1] ?? 0) };
};
`;

const largeBoard = (times: number) => {
  const base = JSON.parse(readFileSync(fixture("model.json"), "utf8"));
  const out = { ...base, contexts: [], contextRelationships: [], nodes: [], edges: [] } as {
    contexts: { id: string; name: string; order: number }[];
    contextRelationships: unknown[];
    nodes: { id: string; context?: string; order?: number }[];
    edges: { id: string; source: string; target: string }[];
  };
  for (let k = 0; k < times; k++) {
    const sfx = `-${k}`;
    for (const c of base.contexts)
      out.contexts.push({ ...c, id: c.id + sfx, name: `${c.name} ${k}`, order: c.order + 10 * k });
    for (const n of base.nodes)
      out.nodes.push({
        ...n,
        id: n.id + sfx,
        ...(n.context ? { context: n.context + sfx } : {}),
        ...(n.order !== undefined ? { order: n.order + 100 * k } : {}),
      });
    for (const e of base.edges)
      out.edges.push({ ...e, id: e.id + sfx, source: e.source + sfx, target: e.target + sfx });
  }
  return { name: "large.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(out)) };
};

// Count how many *node* and *edge* elements a single interaction mutates.
const COUNTER = `
window.__c = { node: 0, edge: 0 };
const layer = (n) => {
  let el = n instanceof Element ? n : n.parentElement;
  while (el) {
    const c = el.className, s = typeof c === "string" ? c : "";
    if (s.includes("react-flow__node")) return "node";
    if (s.includes("react-flow__edge")) return "edge";
    el = el.parentElement;
  }
  return null;
};
window.__obs = new MutationObserver((recs) => {
  for (const r of recs) { const k = layer(r.target); if (k) window.__c[k]++; }
});
window.__obs.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
window.__reset = () => { window.__c = { node: 0, edge: 0 }; };
`;

async function openLargeBoard(page: Page, times = 20) {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", largeBoard(times));
  await page.getByRole("button", { name: "Design" }).click();
  // Zoom in past the semantic-zoom thresholds so every band renders.
  const zoomIn = page.locator(".react-flow__controls-zoomin");
  for (let i = 0; i < 6; i++) {
    await zoomIn.click();
    await page.waitForTimeout(120);
  }
  const rendered = await page.locator(".react-flow__node").count();
  expect(rendered).toBeGreaterThan(100); // the guard is meaningless on a small board
  await page.evaluate(COUNTER);
  return rendered;
}

const touched = (page: Page) => page.evaluate("({...window.__c})") as Promise<{ node: number; edge: number }>;

/** Centre of the first node that is fully inside the viewport — a mouse.move to a
 *  node scrolled out of view would silently hover nothing. */
async function onscreenNode(page: Page, rendered: number) {
  const all = page.locator(".react-flow__node");
  for (let i = 0; i < Math.min(rendered, 250); i++) {
    const bb = await all.nth(i).boundingBox();
    if (bb && bb.x > 80 && bb.y > 140 && bb.x + bb.width < 1200 && bb.y + bb.height < 820 && bb.width > 20)
      return { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 };
  }
  throw new Error("no node inside the viewport");
}

test("hovering one element does not re-render every node on the board [issue-00019]", async ({
  page,
}) => {
  const rendered = await openLargeBoard(page);
  const target = await onscreenNode(page, rendered);

  await page.evaluate("window.__reset()");
  await page.mouse.move(target.x, target.y, { steps: 2 });
  await page.waitForTimeout(400);

  const { node } = await touched(page);
  // Dimming the board on hover is intended (design-00003 Tier A) — doing it by
  // rebuilding every node's props is not. Before the fix this equalled `rendered`.
  expect(node).toBeLessThan(rendered / 4);
});

/** Average main-thread time one DOM event costs during `gesture`, read from a trace.
 *  These regressions are steady per-event overhead — a few ms on every wheel tick or
 *  every node the pointer crosses — so they never show up as one long frame; the
 *  observable is what a single event costs (issue-00028). */
async function eventCost(page: Page, gesture: () => Promise<void>) {
  const client = await page.context().newCDPSession(page);
  type TraceEvent = { name: string; ph: string; dur?: number; args?: { data?: { type?: string } } };
  const events: TraceEvent[] = [];
  client.on("Tracing.dataCollected", (d) => events.push(...(d.value as unknown as TraceEvent[])));
  await client.send("Tracing.start", {
    categories: "devtools.timeline",
    transferMode: "ReportEvents",
  });
  await gesture();
  const done = new Promise<void>((r) => client.once("Tracing.tracingComplete", () => r()));
  await client.send("Tracing.end");
  await done;
  await client.detach();

  const per: Record<string, number[]> = {};
  for (const e of events) {
    if (e.ph !== "X" || e.name !== "EventDispatch" || !e.dur) continue;
    const type = e.args?.data?.type ?? "?";
    (per[type] ??= []).push(e.dur / 1000);
  }
  return (type: string) => {
    const ms = (per[type] ?? []).sort((a, b) => a - b);
    // The median, not the mean: a handful of ticks land on a frame that also does layout
    // or GC, which drags the mean far above what an event actually costs (issue-00038 —
    // measured here, 20 ticks: median 4.4ms, mean 7.8ms, max 17ms).
    return ms.length >= 5
      ? { median: ms[Math.floor(ms.length / 2)], avg: ms.reduce((a, b) => a + b, 0) / ms.length, n: ms.length }
      : null;
  };
}

test("a wheel zoom does not re-render the board on every tick [issue-00028]", async ({ page }) => {
  const rendered = await openLargeBoard(page);
  const target = await onscreenNode(page, rendered);
  await page.mouse.click(target.x, target.y); // a committed scope, as when reading a slice
  await expect(page.getByText("BUILD SLICE")).toBeVisible();
  await page.mouse.move(700, 700);

  const cost = await eventCost(page, async () => {
    // a plain wheel pans; Ctrl + wheel is the zoom (a trackpad pinch sends the same)
    await page.keyboard.down("Control");
    for (let i = 0; i < 20; i++) {
      await page.mouse.wheel(0, -25);
      await page.waitForTimeout(30);
    }
    await page.keyboard.up("Control");
    // A yardstick from the same trace on the same machine: mousedown does no board work,
    // so it measures this machine's fixed per-event overhead (issue-00038).
    for (let i = 0; i < 6; i++) {
      await page.mouse.down();
      await page.mouse.up();
      await page.waitForTimeout(40);
    }
  });
  const wheel = cost("wheel");
  const plain = cost("mousedown");
  expect(wheel && plain).toBeTruthy();
  // Reading the raw zoom in the board component re-rendered the whole tree per tick, for a
  // semantic-zoom band that only changes at a threshold. The cost is *relative*: an absolute
  // budget cannot hold across machines — the pre-fix cost on the machine this was written on
  // (5.1ms) is below the post-fix cost on a slower one (issue-00038). Normalised against a
  // board-free event, the two states separate wherever it runs: measured ~4x healthy versus
  // ~24x with the regression reintroduced.
  expect(wheel!.median / plain!.median).toBeLessThan(8);
  // …and a floor in absolute terms, in case the yardstick itself inflates.
  expect(wheel!.median).toBeLessThan(15);
});

test("hover inside a committed scope costs nothing [issue-00028]", async ({ page }) => {
  const rendered = await openLargeBoard(page);
  const target = await onscreenNode(page, rendered);
  await page.mouse.click(target.x, target.y);
  await expect(page.getByText("BUILD SLICE")).toBeVisible();

  // Nodes to sweep the pointer across — what a pan does to a board of stickies.
  const all = page.locator(".react-flow__node");
  const centres: { x: number; y: number }[] = [];
  for (let i = 0; i < Math.min(rendered, 120) && centres.length < 8; i++) {
    const bb = await all.nth(i).boundingBox();
    if (bb && bb.x > 80 && bb.y > 150 && bb.x + bb.width < 1150 && bb.y + bb.height < 690 && bb.width > 20)
      centres.push({ x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 });
  }
  expect(centres.length).toBeGreaterThan(4);

  const cost = await eventCost(page, async () => {
    for (let pass = 0; pass < 3; pass++)
      for (const c of centres) {
        await page.mouse.move(c.x, c.y);
        await page.waitForTimeout(25);
        await page.mouse.move(40, 690); // blank margin → the node hover ends
        await page.waitForTimeout(25);
      }
  });
  const out = cost("mouseout");
  expect(out).not.toBeNull();
  // A committed scope is sticky: node hover cannot change what is highlighted
  // (design-00003 Tier A), so recording it only re-rendered the board. Measured on
  // this board: 5.8ms per hover-out before, 0.24ms after.
  expect(out!.avg).toBeLessThan(2);
});

test("a dimmed board paints no translucent elements [issue-00029]", async ({ page }) => {
  const rendered = await openLargeBoard(page);
  const target = await onscreenNode(page, rendered);
  await page.mouse.click(target.x, target.y); // commit a scope → the board dims
  await expect(page.getByText("BUILD SLICE")).toBeVisible();

  const translucent = await page.evaluate(() => {
    const partial = (el: Element) => {
      const o = Number(getComputedStyle(el).opacity);
      return o > 0 && o < 1;
    };
    const nodes = [...document.querySelectorAll(".react-flow__node")].filter(partial);
    const bodies = [...document.querySelectorAll(".es-sticky")].filter(partial);
    const paths = [...document.querySelectorAll(".react-flow__edge-path")].filter(partial);
    return { nodes: nodes.length, bodies: bodies.length, paths: paths.length };
  });

  // The dim is a colour swap. Expressed as opacity it made each of the hundreds of
  // dimmed elements its own transparency group, which the compositor rebuilds on
  // every raster — the board still looked right and dropped ~a third of the frames
  // of any camera gesture (issue-00029). Nothing here may be partially transparent.
  expect(translucent).toEqual({ nodes: 0, bodies: 0, paths: 0 });
  // …and the dim is actually on: an out-of-scope sticky does not paint its own fill.
  const dimmedSomething = await page.evaluate(() => {
    const probe = document.createElement("div");
    document.body.append(probe);
    const muted = [...document.querySelectorAll<HTMLElement>(".es-sticky")].filter((el) => {
      const style = getComputedStyle(el);
      probe.style.background = style.getPropertyValue("--es-fill").trim();
      return style.backgroundColor !== getComputedStyle(probe).backgroundColor;
    }).length;
    probe.remove();
    return muted;
  });
  expect(dimmedSomething).toBeGreaterThan(rendered / 2);
});

// Isolate on "Order Placed" (e1), both directions, depth 2 → e1 + ag1 + rm1 + c1.
// The anchor's own edges are r3 (ag1→e1) and r4 (e1→rm1); r2 (c1→ag1) is two hops
// out, inside the view but not incident to the anchor.
const isolateAroundOrderPlaced = async (page: Page) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await expect(page.getByRole("button", { name: "Exit Isolate" })).toHaveCount(0);
  await page.getByRole("button", { name: "Design" }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(8);
  await nodes(page, "domainEvent").filter({ hasText: "Order Placed" }).click();
  await page.getByRole("button", { name: "Off", exact: true }).click(); // Isolate on
  await page.getByRole("button", { name: "Both" }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(4);
  await page.waitForTimeout(450); // let the isolate refit (300ms) settle before hit-testing
};

test("a context scope keeps the far side of a seam muted, and element Isolate narrows inside it [plan-00029-AC-1/5]", async ({
  page,
}) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await page.getByRole("button", { name: "Design" }).click();
  const all = page.locator(".react-flow__node");
  const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
  await expect(all).toHaveCount(8); // ord: a1 c1 ag1 e1 rm1 · pay: ex1 c2 e2

  // a seam: Ordering's Actor issues Payment's Command (manual cross-context link)
  const ab = (await node("a1").boundingBox())!;
  const cb = (await node("c2").boundingBox())!;
  await page.mouse.move(ab.x + ab.width / 2, ab.y + ab.height);
  await page.mouse.down();
  await page.mouse.move(cb.x + cb.width / 2, (ab.y + ab.height + cb.y) / 2, { steps: 8 });
  await page.mouse.move(cb.x + cb.width / 2, cb.y, { steps: 8 });
  await page.mouse.up();
  await expect(edges(page)).toHaveCount(7);

  await page.locator(".react-flow__pane").click({ position: { x: 20, y: 300 } });
  // positions in flow coordinates, independent of the camera
  const placed = () =>
    page.locator(".react-flow__node").evaluateAll((els) =>
      Object.fromEntries(els.map((el) => [el.getAttribute("data-id"), (el as HTMLElement).style.transform])),
    );
  const before = await placed();
  await page.getByRole("button", { name: "Ordering", exact: true }).click();
  await page.waitForTimeout(500);
  // the survivors are laid out as their own board, not left where they stood (AC-1)
  const after = await placed();
  expect(Object.keys(after).some((id) => after[id] !== before[id])).toBe(true);

  // Ordering's five members plus c2 — the far side of the seam, so the relation
  // still reads as one — muted because it lies outside the scope
  await expect(all).toHaveCount(6);
  await expect(node("e2")).toHaveCount(0);
  await expectDimmed(node("c2"), true);
  await expectDimmed(node("e1"), false);

  // element Isolate narrows inside the scope: from the Actor downstream, c2 is
  // reached across the seam, but e2 and ex1 behind it stay hidden (AC-5)
  await node("a1").click();
  await page.keyboard.press("i");
  await expect(page.getByRole("button", { name: "Exit Isolate" })).toBeVisible();
  await expect(node("c2")).toHaveCount(1);
  await expect(node("ex1")).toHaveCount(0);
  await expect(node("e2")).toHaveCount(0);
  await expect(node("rm1")).toHaveCount(0); // three hops away at the default depth 2

  // Esc leaves Isolate first and keeps the scope, then clears the scope
  await page.keyboard.press("Escape");
  await expect(all).toHaveCount(6);
  await page.keyboard.press("Escape");
  await expect(all).toHaveCount(8);
});

test("a walkthrough reads inside the context scope and restarts when it changes [plan-00029-AC-6/7]", async ({
  page,
}) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await page.getByRole("button", { name: "Design" }).click();
  await page.getByRole("button", { name: "Payment", exact: true }).click();
  await page.getByRole("button", { name: "Walk" }).click();
  const wt = page.getByTestId("walkthrough");
  await expect(wt).toContainText("1 / 1"); // only Payment's event, not the board's two
  await expect(page.getByTestId("context-scope")).toHaveText("Payment"); // the scope stayed
  await expect(page.locator('.react-flow__node[data-id="e1"]')).toHaveCount(0);

  // widening the scope restarts the walk over both contexts' events
  await page.getByRole("button", { name: "Ordering", exact: true }).click({ modifiers: ["Shift"] });
  await expect(wt).toContainText("1 / 2");
  await page.getByRole("button", { name: "Clear context scope" }).click();
  await expect(wt).toContainText("1 / 2");
});

test("Isolate stays visible with nothing selected and exits with Esc [design-00003]", async ({
  page,
}) => {
  const all = page.locator(".react-flow__node");
  const chip = page.getByRole("button", { name: "Exit Isolate" });
  await isolateAroundOrderPlaced(page);
  await expect(chip).toBeVisible();

  // Selecting an edge clears the node selection, so the panel's On/Off control goes
  // out of view — the chip is what keeps the mode visible and exitable.
  const bb = (await page.locator('.react-flow__edge[data-id="r3"]').boundingBox())!;
  await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height * 0.15);
  await expect(all).toHaveCount(4); // the pinned anchor still frames the view
  await expect(chip).toBeVisible();

  // Esc leaves the mode and the whole board comes back.
  await page.keyboard.press("Escape");
  await expect(chip).toHaveCount(0);
  await expect(all).toHaveCount(8);
});

test("\"i\" isolates the selected element and leaves again [design-00003]", async ({ page }) => {
  const all = page.locator(".react-flow__node");
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await page.getByRole("button", { name: "Design" }).click();
  await expect(all).toHaveCount(8);

  // Nothing selected → nothing to anchor on, so the key does nothing.
  await page.keyboard.press("i");
  await expect(page.getByRole("button", { name: "Exit Isolate" })).toHaveCount(0);

  await nodes(page, "domainEvent").filter({ hasText: "Order Placed" }).click();
  await page.keyboard.press("i");
  await expect(all).toHaveCount(2); // e1 + rm1 (default: downstream, depth 2)
  await expect(page.getByRole("button", { name: "Exit Isolate" })).toBeVisible();

  // The same key leaves it — the panel's On/Off, from the keyboard.
  await page.keyboard.press("i");
  await expect(all).toHaveCount(8);
  await expect(page.getByRole("button", { name: "Exit Isolate" })).toHaveCount(0);
});

test("typing \"i\" in a field does not isolate [design-00003]", async ({ page }) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await page.getByRole("button", { name: "Design" }).click();
  await nodes(page, "domainEvent").filter({ hasText: "Order Placed" }).click();
  await page.getByLabel("Label", { exact: true }).pressSequentially("in");
  await expect(page.getByRole("button", { name: "Exit Isolate" })).toHaveCount(0);
  await expect(page.locator(".react-flow__node")).toHaveCount(8);
});

test("inside Isolate every edge of the neighbourhood traces on hover [issue-00023]", async ({
  page,
}) => {
  await isolateAroundOrderPlaced(page);
  const edge = (id: string) => page.locator(`.react-flow__edge[data-id="${id}"]`);

  // r2 is in the view but not incident to the anchor. Before the fix the committed
  // scope was the anchor's own edges, so hovering it did nothing.
  await edge("r2").hover({ force: true });
  await expect(edge("r2")).toHaveClass(/animated/);
  await expectEdgeDimmed(edge("r3"), true);

  await page.mouse.move(5, 5);
  await expect(edge("r2")).not.toHaveClass(/animated/);
  await expectEdgeDimmed(edge("r3"), false);
});

test("the Isolate anchor is pinned: selecting another element does not re-frame it [issue-00024]", async ({
  page,
}) => {
  await isolateAroundOrderPlaced(page);
  const all = page.locator(".react-flow__node");
  const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);

  // Order View (rm1) is a leaf: re-anchoring on it would drop the command (c1) and
  // leave three nodes. Pinned, the view is unchanged and only the selection moves.
  await node("rm1").click();
  await expect(all).toHaveCount(4);
  await expect(node("c1")).toHaveCount(1);
  await expect(page.getByLabel("Label", { exact: true })).toHaveValue("Order View");

  // Re-anchoring stays possible, but only explicitly: Off then On with rm1 selected.
  await page.getByRole("button", { name: "On", exact: true }).click();
  await expect(all).toHaveCount(8);
  await page.getByRole("button", { name: "Off", exact: true }).click();
  await expect(all).toHaveCount(3);
});

test("leaving Isolate lands on the element last read inside the view [issue-00025]", async ({
  page,
}) => {
  await isolateAroundOrderPlaced(page); // anchor: Order Placed (e1); view also holds rm1
  const pane = page.locator(".react-flow__pane");
  const pb = (await pane.boundingBox())!;
  const centre = { x: pb.x + pb.width / 2, y: pb.y + pb.height / 2 };
  const offCentre = async (id: string) => {
    const b = (await page.locator(`.react-flow__node[data-id="${id}"]`).boundingBox())!;
    return Math.hypot(b.x + b.width / 2 - centre.x, b.y + b.height / 2 - centre.y);
  };

  // read another element inside the view, then leave
  await page.locator('.react-flow__node[data-id="rm1"]').click();
  await pane.click({ position: { x: 20, y: pb.height / 2 } });
  await page.waitForTimeout(600);
  await expect(page.locator(".react-flow__node")).toHaveCount(8);

  // the camera holds what was being read, not the anchor it was framed on
  expect(await offCentre("rm1")).toBeLessThan(60);
  expect(await offCentre("e1")).toBeGreaterThan(60);
});

test("leaving Isolate keeps the camera on the anchor, not on the whole board [issue-00021]", async ({
  page,
}) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", largeBoard(10));
  const events = nodes(page, "domainEvent");
  await expect(events).toHaveCount(20);

  // a mid-board event, tracked by id (the repeated copies share labels)
  const id = await events.nth(10).getAttribute("data-id");
  const anchor = page.locator(`.react-flow__node[data-id="${id}"]`);
  const fitted = (await anchor.boundingBox())!; // tiny: the whole board is fitted

  await anchor.click();
  await page.getByRole("button", { name: "Off", exact: true }).click(); // Isolate on
  await page.waitForTimeout(600);
  expect((await anchor.boundingBox())!.width).toBeGreaterThan(fitted.width * 2);

  // clear the selection on empty canvas — the board comes back, but the camera
  // should stay where the modeller was looking
  const pane = page.locator(".react-flow__pane");
  const pb = (await pane.boundingBox())!;
  await pane.click({ position: { x: 40, y: pb.height / 2 } });
  await page.waitForTimeout(600);
  await expect(events).toHaveCount(20);

  const after = (await anchor.boundingBox())!;
  // Before the fix this refitted all ten copies, shrinking the anchor back to
  // `fitted` somewhere off screen; now it stays readable and centred.
  expect(after.width).toBeGreaterThan(fitted.width * 2);
  expect(Math.abs(after.x + after.width / 2 - (pb.x + pb.width / 2))).toBeLessThan(pb.width * 0.2);
});

test("re-isolating the same anchor forgets the element read in the previous view [issue-00030]", async ({
  page,
}) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await page.getByRole("button", { name: "Design" }).click();
  const all = page.locator(".react-flow__node");
  await expect(all).toHaveCount(8);
  const pane = page.locator(".react-flow__pane");
  const pb = (await pane.boundingBox())!;
  const centre = { x: pb.x + pb.width / 2, y: pb.y + pb.height / 2 };
  const offCentre = async (id: string) => {
    const b = (await page.locator(`.react-flow__node[data-id="${id}"]`).boundingBox())!;
    return Math.hypot(b.x + b.width / 2 - centre.x, b.y + b.height / 2 - centre.y);
  };
  const isolate = async () => {
    await page.keyboard.press("i");
    await expect(all).toHaveCount(2); // e1 + rm1 (downstream, depth 2)
    await page.waitForTimeout(450);
  };
  const leave = async () => {
    await pane.click({ position: { x: 20, y: pb.height / 2 } });
    await expect(all).toHaveCount(8);
    await page.waitForTimeout(600);
  };

  // First view: read rm1 inside it, so leaving lands there (issue-00025).
  await nodes(page, "domainEvent").filter({ hasText: "Order Placed" }).click();
  await isolate();
  await page.locator('.react-flow__node[data-id="rm1"]').click();
  await leave();
  expect(await offCentre("rm1")).toBeLessThan(60);

  // Second view on the same anchor, same direction and depth — so the same *view*,
  // but a new reading. Nothing was read inside it, so leaving must land on the
  // anchor; before the fix it still landed on rm1, the previous view's selection.
  await nodes(page, "domainEvent").filter({ hasText: "Order Placed" }).click();
  await isolate();
  await leave();
  expect(await offCentre("e1")).toBeLessThan(60);
});

test("a zoom gesture inside one semantic band does not stall a frame [issue-00019]", async ({
  page,
}) => {
  const rendered = await openLargeBoard(page);
  await page.evaluate(FRAME_CLOCK);

  await page.mouse.move(700, 480);
  await page.evaluate("window.__frameStart()");
  await page.keyboard.down("Control"); // a plain wheel pans; Ctrl + wheel zooms
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, -60); // small ticks: stay inside the current band
    await page.waitForTimeout(60);
  }
  await page.keyboard.up("Control");
  const frames = (await page.evaluate("window.__frameStop()")) as {
    count: number;
    second: number;
  };
  // Same band → the same elements are visible, so nothing about them needs to change.
  expect(await page.locator(".react-flow__node").count()).toBe(rendered);
  expect(frames.count).toBeGreaterThan(10); // the clock actually sampled the gesture
  // Re-rendering the whole board stalls *every* tick frame of the gesture (2nd worst
  // 68-73ms here, all of the top five ≥65ms); a healthy in-band tick costs ~26ms and
  // holds there even under load, where the worst frame alone can hit 68ms from one
  // scheduling stall. So the guard reads the second worst, at 50ms (issue-00020).
  expect(frames.second).toBeLessThan(50);
});

test("two fingers on a trackpad, or a mouse wheel, pan the board; Ctrl + wheel zooms", async ({ page }) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("model.json"));
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
  await page.waitForTimeout(400); // let the import fit settle
  const viewport = () =>
    page.locator(".react-flow__viewport").evaluate((el) => new DOMMatrix(getComputedStyle(el).transform));
  await page.mouse.move(600, 400);

  const start = await viewport();
  await page.mouse.wheel(40, 60); // what a two-finger swipe sends
  await expect.poll(async () => (await viewport()).f).not.toBe(start.f);
  const panned = await viewport();
  expect(panned.e).not.toBe(start.e); // horizontal too
  expect(panned.a).toBe(start.a); // same zoom

  await page.keyboard.down("Control"); // a pinch arrives as Ctrl + wheel
  await page.mouse.wheel(0, 100); // zoom out: a small board may already sit at the zoom ceiling
  await page.keyboard.up("Control");
  await expect.poll(async () => (await viewport()).a).toBeLessThan(panned.a);
});

// spec-00012 / us-00031: a Project's source file, and refreshing from it.
// The File System Access picker cannot be driven from a test — it opens a native
// dialog — so a stub handle stands in, reading a string the test controls. The
// handle keeps its methods on a prototype so it still survives the structured clone
// into IndexedDB, exactly as a real handle does.
const FILE_STUB = `
class StubHandle {
  constructor(name) { this.name = name; }
  async queryPermission() { return window.__file.permission; }
  async requestPermission() { return window.__file.permission; }
  async getFile() {
    if (window.__file.missing) throw new DOMException("gone", "NotFoundError");
    const text = window.__file.text;
    return { text: async () => text };
  }
}
window.showOpenFilePicker = async () => [new StubHandle("ordering.json")];
`;

const withStubbedFile = async (page: Page, text: string) => {
  await page.addInitScript(`window.__file = { text: ${JSON.stringify(text)}, permission: "granted", missing: false };\n${FILE_STUB}`);
};
const setFileOnDisk = (page: Page, patch: Record<string, unknown>) =>
  page.evaluate(
    (p) => Object.assign((window as unknown as { __file: object }).__file, p),
    patch,
  );

const readFixture = (name: string) => readFileSync(fixture(name), "utf8");
// The same fixture with one more Domain Event — "the file changed on disk".
const modelPlusEvent = () => {
  const model = JSON.parse(readFixture("model.json"));
  model.nodes.push({
    id: "e3",
    type: "domainEvent",
    label: "Order Shipped",
    context: "ord",
    order: 2,
    properties: {},
  });
  return JSON.stringify(model);
};

const importSourceFile = async (page: Page) => {
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("button", { name: "Refresh" })).toBeVisible();
};

test("importing a file names it as the Project's source [us-00031-AC-1.1]", async ({ page }) => {
  await withStubbedFile(page, readFixture("model.json"));
  await openBoard(page, "Ordering");
  await importSourceFile(page);
  await expect(page.getByTitle("ordering.json")).toBeVisible();
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
});

test("Refresh re-reads the file and picks up what changed [us-00031-AC-3.1]", async ({ page }) => {
  await withStubbedFile(page, readFixture("model.json"));
  await openBoard(page, "Ordering");
  await importSourceFile(page);

  await setFileOnDisk(page, { text: modelPlusEvent() });
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(nodes(page, "domainEvent").filter({ hasText: "Order Shipped" })).toHaveCount(1);
});

test("Refresh warns before dropping local changes, and drops them on yes [us-00031-AC-4.1]", async ({
  page,
}) => {
  await withStubbedFile(page, readFixture("model.json"));
  await openBoard(page, "Ordering");
  await importSourceFile(page);
  await addLabeledEvent(page, "Only Local");
  await expect(nodes(page, "domainEvent").filter({ hasText: "Only Local" })).toHaveCount(1);

  let asked = false;
  page.once("dialog", (d) => {
    asked = true;
    void d.accept();
  });
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(nodes(page, "domainEvent").filter({ hasText: "Only Local" })).toHaveCount(0);
  expect(asked).toBe(true);
});

test("declining the warning leaves the board alone [us-00031-AC-4.2]", async ({ page }) => {
  await withStubbedFile(page, readFixture("model.json"));
  await openBoard(page, "Ordering");
  await importSourceFile(page);
  await addLabeledEvent(page, "Only Local");

  page.once("dialog", (d) => void d.dismiss());
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(nodes(page, "domainEvent").filter({ hasText: "Only Local" })).toHaveCount(1);
});

test("a denied permission keeps the board and says so [us-00031-AC-5.1]", async ({ page }) => {
  await withStubbedFile(page, readFixture("model.json"));
  await openBoard(page, "Ordering");
  await importSourceFile(page);

  await setFileOnDisk(page, { permission: "denied", text: modelPlusEvent() });
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByTestId("import-error")).toContainText("permission");
  await expect(nodes(page, "domainEvent")).toHaveCount(2); // unchanged
});

test("a missing file keeps the board and says so [us-00031-AC-6.1]", async ({ page }) => {
  await withStubbedFile(page, readFixture("model.json"));
  await openBoard(page, "Ordering");
  await importSourceFile(page);

  await setFileOnDisk(page, { missing: true });
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByTestId("import-error")).toContainText("could not be found");
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
});

test("an invalid file leaves the Model in place [spec-00001-XFR-2]", async ({ page }) => {
  await withStubbedFile(page, readFixture("model.json"));
  await openBoard(page, "Ordering");
  await importSourceFile(page);

  await setFileOnDisk(page, { text: "{ not json ]" });
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByTestId("import-error")).toBeVisible();
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
});

test("without retained file access, reloading re-picks the file [us-00031-AC-7.1]", async ({
  page,
}) => {
  // Firefox and Safari, modelled by taking the picker away.
  await page.addInitScript(() => {
    delete (window as unknown as { showOpenFilePicker?: unknown }).showOpenFilePicker;
  });
  await openBoard(page, "Ordering");
  await addContext(page);
  await expect(page.getByRole("button", { name: "Refresh" })).toHaveCount(0);

  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Reload from file…" }).click();
  (await chooser).setFiles(fixture("model.json"));
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
});

test("the Project names the export and its file [spec-00012-XAC-3.1]", async ({ page }) => {
  await openBoard(page, "Ordering");
  await addContext(page);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    (async () => {
      await openFileMenu(page);
      await page.getByRole("button", { name: "Export" }).click();
    })(),
  ]);
  expect(download.suggestedFilename()).toBe("Ordering.yaml");
  const exported = readExport(await download.path());
  expect(exported.meta.name).toBe("Ordering");
});

test("a refused write is reported, and the session keeps working [us-00032-AC-5.1]", async ({
  page,
}) => {
  await openBoard(page, "Ordering");
  // Storage goes away under the session — quota, or a browser in a private mode.
  await page.evaluate(() => {
    window.indexedDB.open = () => {
      throw new DOMException("no storage", "InvalidStateError");
    };
  });
  await addContext(page);
  await addLabeledEvent(page, "Order Placed");
  await expect(page.getByTestId("save-error")).toBeVisible();
  // The board still takes the edit; only its persistence failed.
  await expect(nodes(page, "domainEvent").filter({ hasText: "Order Placed" })).toHaveCount(1);
});

test("a Project keeps its Snapshots to itself across a reload [us-00032-AC-1.1, AC-2.1]", async ({
  page,
}) => {
  await openBoard(page, "Ordering");
  await addContext(page);
  await addLabeledEvent(page, "Order Placed");
  await page.getByRole("button", { name: "Versions", exact: true }).click();
  page.once("dialog", (d) => d.accept("as-is"));
  await page.getByRole("button", { name: "Capture snapshot" }).click();
  await expect(page.getByTestId("snapshot-row")).toHaveCount(1);
  await page.getByRole("button", { name: "Versions", exact: true }).click();
  await page.waitForTimeout(600); // let autosave persist the Project

  // A second Project sees none of it...
  await openProjects(page);
  await createProject(page, "Payment");
  await page.getByRole("button", { name: "Versions", exact: true }).click();
  await expect(page.getByTestId("snapshot-row")).toHaveCount(0);
  await page.getByRole("button", { name: "Versions", exact: true }).click();

  // ...and the first still has it after a reload.
  await openProjects(page);
  await page.getByRole("button", { name: "Open Ordering" }).click();
  await page.reload();
  await expect(nodes(page, "domainEvent").filter({ hasText: "Order Placed" })).toHaveCount(1);
  await page.getByRole("button", { name: "Versions", exact: true }).click();
  await expect(page.getByTestId("snapshot-row")).toContainText("as-is");
});

test("hotspots stacked on one slice never overlap each other [issue-00036]", async ({ page }) => {
  await openBoard(page);
  await page.setInputFiles("input[type=file]", fixture("stacked-hotspots.json"));
  await expect(nodes(page, "hotspot")).toHaveCount(3);

  // Every hotspot of this slice shares the slice's column and lane, so the three
  // stack in the Hotspots band, one stacking pitch apart. A sticky taller than that
  // pitch — a wrapped question plus its kind/priority chips — covers the one below.
  // Boxes are screen-space, so the comparison is zoom-invariant either way.
  const boxes = await nodes(page, "hotspot").evaluateAll((els) =>
    els
      .map((el) => {
        const body = el.querySelector("[data-testid=node-body]")!.getBoundingClientRect();
        return { top: body.top, bottom: body.bottom };
      })
      .sort((a, b) => a.top - b.top),
  );
  for (let i = 1; i < boxes.length; i++)
    expect(boxes[i - 1].bottom).toBeLessThanOrEqual(boxes[i].top + 1);
});

test("an External System issues a Command, as well as handling one [issue-00037, decision-00003]", async ({
  page,
}) => {
  await openBoard(page);
  await page.getByRole("button", { name: "Process", exact: true }).click();
  await palette(page, "External System"); // created and selected

  // The outside system as the one asking: a provider callback we may still refuse.
  await slice(page, "+ Command (issues)");
  await expect(nodes(page, "command")).toHaveCount(1);
  await expect(page.getByText("issues", { exact: true })).toBeVisible();

  // It lays out like any other issuer: above the Command it issues.
  const sys = (await nodes(page, "externalSystem").boundingBox())!;
  const cmd = (await nodes(page, "command").boundingBox())!;
  expect(sys.y + sys.height).toBeLessThanOrEqual(cmd.y);

  // And the other direction still means the other thing: us calling it.
  await nodes(page, "command").click();
  await expect(page.getByRole("button", { name: "+ External System (issues)" })).toBeVisible();
  await nodes(page, "externalSystem").click();
  await slice(page, "+ Command (handled by)");
  await expect(nodes(page, "command")).toHaveCount(2);
  await expect(page.getByText("handledBy", { exact: true })).toBeVisible();
});

test("commands are marked as alternatives, and a set of one is reported [us-00035-AC-1.1/1.2/5.1]", async ({
  page,
}) => {
  await openBoard(page); // Design
  await palette(page, "Policy"); // created and selected
  await page.getByLabel("Condition").fill("order amount over the review threshold");
  await slice(page, "+ Command (invokes)");
  await nodes(page, "policy").click();
  await slice(page, "+ Command (invokes)");
  await expect(nodes(page, "command")).toHaveCount(2);
  // This board has no timeline (no Domain Event), so the free-tiled bands sit off-screen:
  // frame them before clicking stickies.
  await page.locator(".react-flow__controls-fitview").click();
  // Nothing declared yet: no member marker anywhere (us-00035-FR-4)
  await expect(nodes(page, "command").first()).not.toContainText("one of");

  // Put both Commands in one set → each says it is one of several.
  for (const i of [0, 1]) {
    await nodes(page, "command").nth(i).click();
    await page.getByLabel("Alternative set").fill("route");
  }
  await expect(nodes(page, "command").first()).toContainText("one of");
  await expect(nodes(page, "command").nth(1)).toContainText("one of");

  // Clearing one member drops its marker and leaves the other alone in its set (AC-1.2, AC-5.1)
  await nodes(page, "command").first().click();
  await page.getByLabel("Alternative set").fill("");
  await expect(nodes(page, "command").first()).not.toContainText("one of");
  await page.getByRole("button", { name: "Health", exact: true }).click();
  await expect(
    page.getByTestId("health-panel").getByTestId("health-finding").filter({ hasText: "one member" }),
  ).toBeVisible();
});

test("imports a split model's folder as one board [plan-00024-AC-8, decision-00017]", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("projects-dialog")).toBeVisible();
  // Every browser reads a folder through a directory input; Chromium also offers the
  // picker, which a test cannot drive, so the input is fed directly.
  await page
    .getByTestId("folder-input")
    .setInputFiles(path.join(__dirname, "../../examples/ride-hailing"));
  await expect(page.getByTestId("projects-dialog")).toHaveCount(0);
  // every Domain Event of every file is on the board - the spine the rest hangs off
  await expect(nodes(page, "domainEvent")).toHaveCount(13);
  await expect(page.getByTestId("context-legend")).toContainText("Trip Ordering");
});

test("a folder without a domain file is refused with a reason [decision-00017]", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("folder-input").setInputFiles(path.join(__dirname, "../../examples/ride-hailing/contexts"));
  await expect(page.getByText("That folder has no domain.yaml or domain.json at its top.")).toBeVisible();
});

test("Save to folder is offered only where a folder can be written [plan-00024-AC-9]", async ({ page }) => {
  await page.addInitScript(() => {
    // @ts-expect-error simulate a browser without the File System Access API
    delete window.showDirectoryPicker;
  });
  await openBoard(page);
  await openFileMenu(page);
  await expect(page.getByRole("button", { name: "Export" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save to folder…" })).toHaveCount(0);
});

test("Save to folder is in the File menu on Chromium [plan-00024-AC-9]", async ({ page }) => {
  await openBoard(page);
  await openFileMenu(page);
  await expect(page.getByRole("button", { name: "Save to folder…" })).toBeVisible();
});

// A folder on disk, flat: `window.__folder.files` maps paths inside it to text. The
// stub handles walk it by prefix, so sub-folders exist as soon as a file is in them.
const FOLDER_STUB = `
class StubDir {
  constructor(prefix, name) { this.prefix = prefix; this.name = name; }
  async queryPermission() { return "granted"; }
  async requestPermission() { return "granted"; }
  async getDirectoryHandle(name, opts) {
    const p = this.prefix + name + "/";
    const exists = Object.keys(window.__folder.files).some((k) => k.startsWith(p));
    if (!exists && !opts?.create) throw new DOMException("no dir", "NotFoundError");
    return new StubDir(p, name);
  }
  async getFileHandle(name, opts) {
    const path = this.prefix + name;
    if (!(path in window.__folder.files)) {
      if (!opts?.create) throw new DOMException("no file", "NotFoundError");
      window.__folder.files[path] = "";
    }
    return {
      getFile: async () => ({ text: async () => window.__folder.files[path] }),
      createWritable: async () => {
        let buf = "";
        return { write: async (t) => { buf += t; }, close: async () => { window.__folder.files[path] = buf; } };
      },
    };
  }
}
window.showDirectoryPicker = async () => new StubDir("", "ride-hailing");
`;

const withStubbedFolder = async (page: Page, files: Record<string, string>) => {
  await page.addInitScript(`window.__folder = { files: ${JSON.stringify(files)} };\n${FOLDER_STUB}`);
};
const folderOnDisk = (page: Page) =>
  page.evaluate(() => (window as unknown as { __folder: { files: Record<string, string> } }).__folder.files);

const RIDE = path.join(__dirname, "../../examples/ride-hailing");
const folderFiles = (dir: string, ext: string): Record<string, string> => ({
  [`domain.${ext}`]: readFileSync(path.join(dir, `domain.${ext}`), "utf8"),
  ...Object.fromEntries(
    ["ord", "dsp", "trp", "bil"].map((c) => [`contexts/${c}.${ext}`, readFileSync(path.join(dir, `contexts/${c}.${ext}`), "utf8")]),
  ),
});
const rideFiles = () => folderFiles(RIDE, "yaml");

test("a folder Project re-reads its folder on Refresh [plan-00024-AC-10]", async ({ page }) => {
  await withStubbedFolder(page, rideFiles());
  await page.goto("/");
  await page.getByRole("button", { name: "Import a model folder…" }).click();
  await expect(nodes(page, "domainEvent")).toHaveCount(13);
  await expect(page.getByRole("button", { name: "Refresh" })).toBeVisible(); // the folder is the source

  // the folder changes on disk: one Domain Event renamed in a context file
  await page.evaluate(() => {
    const files = (window as unknown as { __folder: { files: Record<string, string> } }).__folder.files;
    files["contexts/ord.yaml"] = files["contexts/ord.yaml"].replace("label: Ride Requested", "label: Ride Booked");
  });
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(nodes(page, "domainEvent").filter({ hasText: "Ride Booked" })).toHaveCount(1);
  await expect(nodes(page, "domainEvent")).toHaveCount(13);
});

test("Save to folder writes a domain file and one file per context [plan-00024-AC-9]", async ({ page }) => {
  await withStubbedFolder(page, { "notes.md": "keep" });
  await openBoard(page);
  await addContext(page);
  await addEvent(page);
  await openFileMenu(page);
  await page.getByRole("button", { name: "Save to folder…" }).click();

  await expect.poll(async () => Object.keys(await folderOnDisk(page)).length).toBe(3);
  const files = await folderOnDisk(page);
  expect(files["notes.md"]).toBe("keep"); // nothing already there is touched
  const domain = parse(files["domain.yaml"]);
  expect(domain.version).toBe("6.0");
  const ctx = domain.contexts[0];
  expect(ctx.file).toBe(`contexts/${ctx.id}.yaml`);
  expect(domain.events).toBeUndefined(); // the event lives in its context's file
  const contextFile = parse(files[ctx.file]);
  expect(contextFile.context).toBe(ctx.id);
  const events = Object.values(contextFile.events) as Record<string, unknown>[];
  expect(events).toHaveLength(1);
  expect(events[0]).not.toHaveProperty("context");
  await expect(page.getByTitle("ride-hailing")).toBeVisible(); // the folder became the source
});

test("a 5.3 folder still opens, and saving it writes 6.0 beside it [plan-00028-AC-6, AC-10]", async ({ page }) => {
  const legacy = folderFiles(fixture("ride-hailing-5.3"), "json");
  await withStubbedFolder(page, legacy);
  await page.goto("/");
  await page.getByRole("button", { name: "Import a model folder…" }).click();
  await expect(nodes(page, "domainEvent")).toHaveCount(13);
  await openFileMenu(page);
  await page.getByRole("button", { name: "Save to folder…" }).click();
  // 5 JSON files kept, plus domain.yaml, 4 context files and the 2 contexts' language files
  await expect.poll(async () => Object.keys(await folderOnDisk(page)).length).toBe(12);
  const files = await folderOnDisk(page);
  expect(parse(files["language/ord.yaml"]).context).toBe("ord");
  for (const [rel, text] of Object.entries(legacy)) expect(files[rel]).toBe(text); // never deleted, never rewritten
  expect(parse(files["domain.yaml"]).contexts.map((c: { file: string }) => c.file)).toEqual([
    "contexts/ord.yaml",
    "contexts/dsp.yaml",
    "contexts/trp.yaml",
    "contexts/bil.yaml",
  ]);
  // from now on the folder opens from domain.yaml
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(nodes(page, "domainEvent")).toHaveCount(13);
});

// A folder imports like a file (decision-00021): into the current Project from the
// toolbar, keeping its name; as a new Project, named after the model.
test("imports a folder into the current Project from the toolbar, keeping its name [decision-00021]", async ({
  page,
}) => {
  await page.addInitScript(() => {
    // @ts-expect-error the directory input path, as in Firefox and Safari
    delete window.showDirectoryPicker;
  });
  await openBoard(page, "Ride ops");
  await expect(page.getByRole("button", { name: "Import folder…" })).toBeVisible();
  await page.getByTestId("toolbar-folder-input").setInputFiles(RIDE);
  await expect(nodes(page, "domainEvent")).toHaveCount(13);
  await expect(page.getByTitle("Ride ops")).toBeVisible(); // the Project keeps its name
  // read once: no source to refresh, and a board with work offers a reload
  await expect(page.getByRole("button", { name: "Refresh" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reload from folder…" })).toBeVisible();
});

test("a folder imported from the toolbar on Chromium becomes the Project's source [decision-00021]", async ({
  page,
}) => {
  await withStubbedFolder(page, rideFiles());
  await openBoard(page, "Ride ops");
  await page.getByRole("button", { name: "Import folder…" }).click();
  await expect(nodes(page, "domainEvent")).toHaveCount(13);
  await expect(page.getByTitle("Ride ops")).toBeVisible();
  await expect(page.getByTitle("ride-hailing")).toBeVisible(); // the folder is the source
  await expect(page.getByRole("button", { name: "Refresh" })).toBeVisible();
});

test("a folder without a domain file is refused from the toolbar too [decision-00021]", async ({ page }) => {
  await openBoard(page);
  await page.getByTestId("toolbar-folder-input").setInputFiles(path.join(RIDE, "contexts"));
  await expect(page.getByTestId("import-error")).toHaveText("That folder has no domain.yaml or domain.json at its top.");
});

test("a new Project from an imported folder or file is named after its model [decision-00021]", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("folder-input").setInputFiles(RIDE);
  await expect(page.getByTitle("Ride-Hailing Platform")).toBeVisible(); // meta.name, not "ride-hailing"

  await openProjects(page);
  await page
    .getByTestId("projects-dialog")
    .locator('input[accept="application/json,.json,application/yaml,.yaml,.yml"]')
    .setInputFiles(path.join(__dirname, "../../examples/cargo-shipping-event-storming.json"));
  await expect(page.getByTitle("Cargo Shipping")).toBeVisible(); // not the file name
});

test("glossary compares the same word in two contexts and finds avoided words", async ({ page }) => {
  await openBoard(page);
  const data = JSON.parse(readFileSync(fixture("context-map.json"), "utf8"));
  data.contexts[1].language = [{ term: "Order", meaning: "A debit instruction.", avoid: ["ticket"] }];
  await page.setInputFiles("input[type=file]", {
    name: "terms.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)),
  });
  await expect(nodes(page, "domainEvent")).toHaveCount(1);
  await page.getByRole("button", { name: "Context Map" }).click();
  await page.getByRole("button", { name: "Glossary" }).click();
  const view = page.getByRole("dialog", { name: "Glossary" });
  await view.getByLabel("Search glossary").fill("order");
  await expect(view.locator("dt")).toHaveCount(2);
  await view.getByLabel("Glossary context").selectOption("ord");
  await expect(view.locator("dt")).toHaveCount(1);
  await view.getByLabel("Glossary context").selectOption("");
  await view.getByLabel("Search glossary").fill("ticket");
  await expect(view.locator("dt")).toHaveCount(1);
  await expect(view).toContainText("A debit instruction.");
  await view.getByLabel("Close glossary").click();
  await expect(view).not.toBeVisible();
});

test("scenario playback follows chosen events and restores the timeline", async ({ page }) => {
  await openBoard(page);
  await addContext(page);
  for (const label of ["Alpha", "Beta", "Gamma"]) await addLabeledEvent(page, label);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Walk").click();
  await button("Scenario").click();
  const picker = page.getByRole("dialog", { name: "Choose scenario events" });
  for (const name of ["Gamma", "Alpha"]) {
    await picker.getByLabel("Find event").fill(name);
    await picker.getByRole("button", { name: new RegExp(name) }).click();
  }
  await button("Play scenario").click();
  await expect(page.getByTestId("walkthrough-label")).toHaveText("Gamma");
  await expect(page.getByTestId("walkthrough-counter")).toHaveText("1 / 2");
  await expect.poll(() => stickyStyle(nodes(page, "domainEvent").filter({ hasText: "Gamma" }), "box-shadow")).toContain(STEP_RING);
  await button("Next event").click();
  await expect(page.getByTestId("walkthrough-label")).toHaveText("Alpha");
  await button("Edit scenario").click();
  await button("Full timeline").click();
  await expect(page.getByTestId("walkthrough-counter")).toHaveText("1 / 3");
});

test("load a local case, choose an outcome and compare it after playback", async ({ page }) => {
  await openBoard(page);
  const board = JSON.parse(readFileSync(fixture("model.json"), "utf8"));
  board.nodes.push({ id: "lookup", label: "Price", type: "readModel", context: "ord",
    properties: { description: "Read the current catalogue." } });
  await page.setInputFiles("input[type=file]", {
    name: "board.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(board)),
  });
  await expect(nodes(page, "domainEvent")).toHaveCount(2);
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await click("Walk");
  await click("Scenario");
  const dialog = page.getByRole("dialog", { name: "Choose scenario events" });
  const load = (anchor: string) => dialog.getByLabel("Load cases").setInputFiles({
    name: "cases.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({
      title: "Shopping", anchors: [anchor], cases: [
        { id: "a", title: "First", given: ["basket"], when: ["order"], then: ["accepted"] },
        { id: "b", title: "Second", given: ["empty"], when: ["order"], then: ["declined"] },
      ],
    })),
  });
  await load("wrong");
  await expect(dialog.getByRole("alert")).toContainText("wrong");
  await load("lookup");
  await expect(dialog.getByText("No linked outcome event")).toBeVisible();
  await expect(dialog).toContainText("Read the current catalogue.");
  await expect(dialog.getByRole("button", { name: "Play scenario" })).toBeDisabled();
  await load("rm1");
  await expect(dialog.getByRole("button", { name: /Order Placed/ })).toBeVisible();
  await load("c1");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(dialog.getByText("basket")).toBeVisible();
  await expect(dialog.getByText("accepted")).not.toBeVisible();
  await dialog.getByLabel("Choose case").selectOption("b");
  await expect(dialog.getByText("empty")).toBeVisible();
  await dialog.getByLabel("Choose case").selectOption("a");
  await expect(dialog.getByRole("button", { name: /Payment Authorized/ })).toHaveCount(0);
  await dialog.getByRole("button", { name: /Order Placed/ }).click();
  await click("Play scenario");
  await expect(page.getByTestId("walkthrough-label")).toHaveText("Order Placed");
  await click("Edit scenario");
  await dialog.getByText("Compare expected result").click();
  await expect(dialog.getByText("accepted")).toBeVisible();
  await click("Full timeline");
  await expect(page.getByTestId("walkthrough-counter")).toHaveText("1 / 2");
});
