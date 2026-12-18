import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { importModel } from "@/lib/dsl/serialize";

// validate.py on 6.0 YAML (decision-00022): the format's own errors, the State
// Machine's agreement with the relations, and YAML read the way the editor reads it.
const VALIDATE = path.resolve(__dirname, "../../skills/event-storming/scripts/validate.py");

const run = (files: Record<string, string>, entry = "model.yaml") => {
  const dir = mkdtempSync(path.join(tmpdir(), "es-v6-"));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), text);
  }
  const r = spawnSync("python3", ["-I", VALIDATE, path.join(dir, entry)], { encoding: "utf8" });
  return { status: r.status, lines: r.stdout.trim().split("\n").filter((l) => /^(ERROR|WARN)/.test(l)) };
};

const BASE = `version: "6.0"
meta: { name: Payments, level: design, createdAt: 2026-08-17T00:00:00Z }
contexts:
  - { id: pay, name: Payment, order: 0, subdomain: { name: Payment, type: core }, purpose: Take money. }
actors:
  pay-billing: { label: Billing, context: pay, issues: [ pay-c-open, pay-c-void ] }
commands:
  pay-c-open: { label: Open Payment, context: pay, handledBy: [ pay-ag-payment ] }
  pay-c-void: { label: Void Payment, context: pay, handledBy: [ pay-ag-payment ], constrainedBy: [ pay-cons-open ] }
constraints:
  pay-cons-open: { label: Payment is open, context: pay, rule: "state = OPEN" }
events:
  pay-e-opened: { label: Payment Opened, context: pay, order: 0, pivotal: true }
  pay-e-voided: { label: Payment Voided, context: pay, order: 1 }
aggregates:
  pay-ag-payment:
    label: Payment
    context: pay
    emits: [ pay-e-opened, pay-e-voided ]
    states: [ OPEN, VOIDED ]
    transitions:
      - { command: pay-c-open, event: pay-e-opened, to: OPEN }
      - { from: OPEN, command: pay-c-void, guard: [ pay-cons-open ], event: pay-e-voided, to: VOIDED }
`;

// Replace the aggregate's transitions or states, keeping the rest.
const withAggregate = (change: (ag: Record<string, unknown>) => void) => {
  const doc = parse(BASE);
  change(doc.aggregates["pay-ag-payment"]);
  return stringify(doc);
};
const errors = (text: string) => run({ "model.yaml": text }).lines.filter((l) => l.startsWith("ERROR"));

describe("validate.py on DSL 6.0 [decision-00022]", () => {
  it("passes a State Machine that agrees with the relations, and the editor reads it the same [plan-00028-AC-7]", () => {
    expect(run({ "model.yaml": BASE })).toEqual({ status: 0, lines: [] });
    const r = importModel(BASE);
    expect(r.ok && r.model.nodes.find((n) => n.id === "pay-ag-payment")?.properties.states).toEqual(["OPEN", "VOIDED"]);
  });

  it.each([
    ["an unknown state", (ag: Record<string, unknown>) => { ag.transitions = [{ from: "GONE", command: "pay-c-void", event: "pay-e-voided", to: "VOIDED" }]; }, "node pay-ag-payment: transition 1: from 'GONE' is not one of its states"],
    ["a command it does not handle", (ag: Record<string, unknown>) => { ag.transitions = [{ command: "pay-c-nope", event: "pay-e-opened", to: "OPEN" }]; }, "transition 1: 'pay-c-nope' is not a command"],
    ["an event neither emitted nor produced", (ag: Record<string, unknown>) => { ag.emits = ["pay-e-opened"]; }, "transition 2: pay-e-voided is neither emitted by pay-ag-payment nor produced by pay-c-void"],
    ["a guard not on the command", (ag: Record<string, unknown>) => { ag.transitions = [{ command: "pay-c-open", guard: ["pay-cons-open"], event: "pay-e-opened", to: "OPEN" }]; }, "transition 1: pay-c-open is not constrained by pay-cons-open"],
    ["a guard that is not a constraint", (ag: Record<string, unknown>) => { ag.transitions = [{ command: "pay-c-open", guard: ["pay-e-opened"], event: "pay-e-opened", to: "OPEN" }]; }, "transition 1: guard 'pay-e-opened' is not a constraint"],
    ["a transition missing its event", (ag: Record<string, unknown>) => { ag.transitions = [{ command: "pay-c-open", to: "OPEN" }]; }, "transition 1 must be { from, command, guard, event, to }"],
    ["a state listed twice", (ag: Record<string, unknown>) => { ag.states = ["OPEN", "OPEN", "VOIDED"]; }, "node pay-ag-payment: a state is listed twice"],
    ["transitions without states", (ag: Record<string, unknown>) => { delete ag.states; }, "node pay-ag-payment: states must be a list of state names"],
  ])("refuses %s [AC-8]", (_, change, message) => {
    expect(errors(withAggregate(change)).join("\n")).toContain(message);
  });

  it("refuses states or transitions on a type other than an aggregate", () => {
    expect(errors(BASE.replace("pay-e-opened: { label: Payment Opened,", "pay-e-opened: { states: [ A ], label: Payment Opened,")))
      .toContain("ERROR node pay-e-opened: property 'states' is only allowed on aggregate, not domainEvent");
    expect(errors(BASE.replace("pay-c-open: { label: Open Payment,", "pay-c-open: { transitions: [], label: Open Payment,")))
      .toContain("ERROR node pay-c-open: property 'transitions' is only allowed on aggregate, not command");
  });

  it.each([
    ["an unknown group", "widgets: { w: { label: W } }", "unknown key 'widgets'"],
    ["an id in two groups", "readModels: { pay-c-open: { label: X, context: pay } }", "node pay-c-open: appears in two groups"],
    ["a relation not written on that type", "readModels: { pay-rm: { label: X View, context: pay, produces: [ pay-e-opened ] } }", "node pay-rm: produces is not written on a readModel"],
    ["triggers on the event", "policies: { pay-p: { label: P Policy, context: pay, execution: automatic } }\nexternalSystems: { pay-ex: { label: X, context: pay, triggers: [ pay-p ] } }", "node pay-ex: triggers is written on its target, as triggeredBy"],
    ["an id listed twice", "readModels: { pay-rm: { label: X View, context: pay, updatedBy: [ pay-e-opened, pay-e-opened ] } }", "node pay-rm: updatedBy lists an id twice"],
    ["a number as a parameter value", "policies: { pay-p: { label: P Policy, context: pay, execution: automatic, parameters: { n: 3 } } }", "node pay-p: parameter 'n' must have a string value - quote numbers"],
  ])("refuses %s [AC-3]", (_, extra, message) => {
    expect(errors(`${BASE}${extra}\n`).join("\n")).toContain(message);
  });

  it("reads YAML 1.2: a date stays a string, `on` stays a word, a duplicate key is an error [AC-9]", () => {
    // createdAt is an unquoted date in BASE and still passes as the string it must be
    expect(errors(BASE)).toEqual([]);
    expect(errors(withAggregate((ag) => { ag.states = ["on", "no"]; ag.transitions = []; }))).toEqual([]);
    const dup = run({ "model.yaml": `${BASE}events:\n  x: { label: X }\n` });
    expect(dup.status).toBe(1);
    expect(dup.lines[0]).toMatch(/^ERROR model\.yaml is not valid YAML: .*duplicate key 'events'/);
  });

  it("names the file of a split model's error, and resolves ids across files [AC-4, AC-5]", () => {
    const domain = `version: "6.0"
meta: { name: M, level: design, createdAt: x }
contexts:
  - { id: a, name: A, order: 0, subdomain: { name: A, type: core }, purpose: P., file: contexts/a.yaml }
  - { id: b, name: B, order: 1, subdomain: { name: B, type: core }, purpose: P., file: contexts/b.yaml }
contextRelationships:
  - { id: cr-1, source: a, target: b, type: customerSupplier }
`;
    const a = "context: a\nevents:\n  a-e: { label: A Happened, order: 0 }\n";
    const b = "context: b\npolicies:\n  b-p: { label: B Policy, execution: automatic, triggeredBy: [ a-e ] }\n";
    expect(run({ "domain.yaml": domain, "contexts/a.yaml": a, "contexts/b.yaml": b }, "domain.yaml").status).toBe(0);
    const bad = run({ "domain.yaml": domain, "contexts/a.yaml": a, "contexts/b.yaml": b.replace("a-e ]", "a-gone ]") }, "domain.yaml");
    expect(bad.lines).toContain("ERROR contexts/b.yaml: edge a-gone:triggers:b-p: 'a-gone' is not a node id");
    const own = run({ "domain.yaml": domain, "contexts/a.yaml": a.replace("order: 0", "order: 0, context: a"), "contexts/b.yaml": b }, "domain.yaml");
    expect(own.lines).toContain("ERROR contexts/a.yaml: node a-e: carries context - the file is its context");
    const json = run({ "domain.yaml": domain.replace("contexts/b.yaml", "contexts/b.json"), "contexts/a.yaml": a }, "domain.yaml");
    expect(json.lines).toContain('ERROR context b: file "contexts/b.json" must be a .yaml file');
  });
});
