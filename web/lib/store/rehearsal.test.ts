import { describe, expect, it } from "vitest";
import { loadCases, suggest } from "./rehearsal";
import type { ESNode, ESEdge, ESEdgeData } from "./types";

const node = (id: string, type: ESNode["type"], condition?: string): ESNode =>
  ({ id, type, position: { x: 0, y: 0 }, data: { label: id, condition } });
const edge = (source: string, relation: ESEdgeData["relation"], target: string): ESEdge =>
  ({ id: source + target, source, target, data: { relation } });
const nodes = [node("send", "command"), node("notice", "aggregate"), node("retry", "policy", "if temporary"),
  node("failed", "domainEvent"), node("sent", "domainEvent"), node("log", "readModel")];
const edges = [edge("send", "produces", "failed"), edge("send", "handledBy", "notice"),
  edge("notice", "emits", "sent"), edge("failed", "triggers", "retry"),
  edge("retry", "invokes", "send"), edge("sent", "updates", "log")];
const example = { id: "a", title: "Sent", given: ["active"], when: ["try"], then: ["sent"] };
const packet = { title: "Notify", anchors: ["send"], cases: [example] };

describe("local rehearsal", () => {
  it("rejects empty, duplicate and malformed cases and unknown or unsuitable anchors", () => {
    expect(loadCases(packet, nodes)).toEqual(packet);
    for (const cases of [[], [example, example], [{ ...example, then: [] }]])
      expect(() => loadCases({ ...packet, cases }, nodes)).toThrow();
    for (const anchors of [[], ["missing"], ["sent"]])
      expect(() => loadCases({ ...packet, anchors }, nodes)).toThrow();
  });
  it("prefers explicit outcomes and works backwards from a read model", () => {
    expect([...suggest(nodes, edges, ["send"]).keys()]).toEqual(["failed"]);
    expect([...suggest(nodes, edges, ["log"]).keys()]).toEqual(["sent"]);
    expect(suggest(nodes, edges.slice(1), ["send"]).get("sent")?.[0]).toContain("notice");
  });
  it("shows one possible hop with its condition and never follows a loop on its own", () => {
    const next = suggest(nodes, edges, ["log"], "failed");
    expect([...next.keys()]).toEqual(["failed"]);
    expect(next.get("failed")?.[0]).toContain("if temporary");
    expect(suggest(nodes, edges, ["send"], "sent").size).toBe(0);
  });
});
