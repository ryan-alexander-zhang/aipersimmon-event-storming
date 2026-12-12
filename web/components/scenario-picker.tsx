"use client";

import { useRef, useState } from "react";
import { useESStore } from "@/lib/store/store";
import { loadCases, suggest } from "@/lib/store/rehearsal";
import { timelineOrder } from "@/lib/store/timeline";

type Selection = { packet: ReturnType<typeof loadCases>; id: string };

// A temporary rehearsal, in the order the participants choose. Retrying the same event is valid.
export function ScenarioPicker() {
  const nodes = useESStore((s) => s.nodes);
  const edges = useESStore((s) => s.edges);
  const contexts = useESStore((s) => s.contexts);
  const scenario = useESStore((s) => s.walk.scenario);
  const play = useESStore((s) => s.startWalkthrough);
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [steps, setSteps] = useState<string[]>([]);
  const [active, setActive] = useState<Selection>();
  const [draft, setDraft] = useState<Selection>();
  const [error, setError] = useState("");
  const [all, setAll] = useState(false);
  const selected = draft?.packet.cases.find((c) => c.id === draft.id);
  const options = draft ? suggest(nodes, edges, draft.packet.anchors, steps.at(-1)) : undefined;
  function select(value?: Selection, events: string[] = []) {
    setDraft(value);
    setError("");
    setSteps(events);
    setAll(false);
    setQuery("");
  }
  async function read(file: File) {
    try {
      const packet = loadCases(JSON.parse(await file.text()), nodes);
      select({ packet, id: packet.cases[0].id });
    } catch (e) {
      setError(e instanceof SyntaxError ? "Choose a valid JSON file." : (e as Error).message);
    }
  }
  const descriptions = new Map(nodes.map((node) => [node.id, node.data.description]));
  const names = new Map(contexts.map((c) => [c.id, c.name]));
  const labels = new Map(nodes.map(({ id, data }) =>
    [id, [data.label, names.get(data.context ?? "")].filter(Boolean).join(" · ")]));
  const events = timelineOrder(nodes).filter((id) =>
    (!options || all || options.has(id)) && labels.get(id)?.toLowerCase().includes(query.trim().toLowerCase()));
  const row = "block w-full rounded px-2 py-1.5 text-left hover:bg-indigo-50";
  return (
    <>
      <button type="button" className="rounded border border-zinc-300 px-2 py-1 text-xs hover:bg-zinc-100"
        onClick={() => { select(active, scenario ?? []); dialog.current?.showModal(); }}>
        {scenario ? "Edit scenario" : "Scenario"}
      </button>
      <dialog ref={dialog} aria-label="Choose scenario events" onKeyDown={(e) => e.stopPropagation()}
        className="m-auto w-[48rem] max-h-[92vh] max-w-[94vw] overflow-y-auto rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl backdrop:bg-zinc-950/30">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Rehearse a scenario</h2>
          <button type="button" className="rounded border border-zinc-300 px-2 py-1" onClick={() =>
            input.current?.click()}>Load cases</button>
          <input ref={input} hidden type="file" accept=".json" aria-label="Load cases" onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void read(file);
          }} />
        </div>
        <p className="mt-1 text-zinc-600">Add events in the order they happen. This selection lasts until you exit the walkthrough.</p>
        {error && <p role="alert" className="mt-2 text-red-800">{error}</p>}
        {draft && selected && (
          <section className="mt-3 space-y-2 rounded-lg bg-indigo-50 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <strong>{draft.packet.title}</strong>
              <select aria-label="Choose case" className="rounded border bg-white p-1" value={draft.id}
                onChange={(e) => select({ packet: draft.packet, id: e.target.value })}>
                {draft.packet.cases.map((c) => <option key={c.id}>{c.id}</option>)}
              </select>
              <button type="button" className="ml-auto text-indigo-800" onClick={() => select()}>Clear cases</button>
            </div>
            <div className="text-xs">Start from {draft.packet.anchors.map((id) => labels.get(id)).join(", ")}</div>
            {!steps.length && !options?.size && (
              <div className="rounded bg-white p-2">
                <strong>No linked outcome event</strong>
                <p>Compare the case directly with the model for a query or an external reply.</p>
                {draft.packet.anchors.map((id) => <p className="mt-1" key={id}>
                  <strong>{labels.get(id)}</strong> · {descriptions.get(id) || id}
                </p>)}
              </div>
            )}
            <div><strong>Given</strong>{selected.given.map((t, i) => <p key={i}>{t}</p>)}</div>
            <div><strong>When</strong>{selected.when.map((t, i) => <p key={i}>{t}</p>)}</div>
          </section>
        )}
        <div className="my-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            {options && <div className="mb-2 flex items-center justify-between">
              <strong>{all ? "All events" : "Possible events"}</strong>
              <button type="button" className="text-indigo-800" onClick={() => { setAll(!all); setQuery(""); }}>
                {all ? "Show linked" : "Show all"}
              </button>
            </div>}
            <input type="search" aria-label="Find event" placeholder="Event or context" value={query}
              onChange={(e) => setQuery(e.target.value)} className="mb-2 w-full rounded-md border border-zinc-300 p-2" />
            <div className="max-h-[40vh] overflow-y-auto">
              {events.map((id) => (
                <button key={id} type="button" title={id} className={row}
                  onClick={() => { setSteps([...steps, id]); setQuery(""); setAll(false); }}>
                  + {labels.get(id)}
                  {options?.get(id)?.map((via, i) => <span className="block text-xs text-zinc-600" key={i}>{via}</span>)}
                </button>
              ))}
              {!events.length && <p className="p-2 text-zinc-500">{options && !all && !query ? "No linked outcome. Stop here or explore all events." : "No matching events."}</p>}
            </div>
          </div>
          <div className="max-h-[48vh] overflow-y-auto rounded-lg bg-zinc-50 p-2">
            {selected && <details key={draft?.packet.title + selected.id} className="mb-2 rounded bg-white p-2">
              <summary className="cursor-pointer text-indigo-800">Compare expected result</summary>
              <strong>{selected.title}</strong>
              {selected.then.map((t, i) => <p className="mt-1" key={i}>{t}</p>)}
            </details>}
            <h3 className="p-2 font-medium">Selected steps ({steps.length})</h3>
            {steps.map((id, i) => (
              <button key={i} type="button" className={row} aria-label={`Remove step ${i + 1}`}
                onClick={() => setSteps(steps.filter((_, j) => j !== i))}>
                <span className="float-right">×</span>{i + 1}. {labels.get(id)}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-end gap-3 border-t border-zinc-200 pt-3">
          <button type="button" className="mr-auto text-indigo-800" onClick={() => { setActive(undefined); play(); dialog.current?.close(); }}>Full timeline</button>
          <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="button" className="rounded-md bg-indigo-700 px-3 py-2 text-white disabled:opacity-40"
            disabled={!steps.length} onClick={() => { setActive(draft); play(steps); dialog.current?.close(); }}>Play scenario</button>
        </div>
      </dialog>
    </>
  );
}
