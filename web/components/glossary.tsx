"use client";

import { BookOpen, X } from "lucide-react";
import { useRef, useState } from "react";
import { useESStore } from "@/lib/store/store";

export function Glossary() {
  const contexts = useESStore((s) => s.contexts);
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [context, setContext] = useState("");
  const needle = query.trim().toLowerCase();
  const entries = contexts
    .filter((c) => !context || c.id === context)
    .flatMap((c) => (c.language ?? []).map((t) => ({ ...t, owner: c })))
    .filter((t) => [t.term, t.meaning, ...(t.avoid ?? [])].some((s) => s.toLowerCase().includes(needle)))
    .sort((a, b) => a.term.localeCompare(b.term, undefined, { sensitivity: "base" }) ||
      a.owner.name.localeCompare(b.owner.name));

  return (
    <>
      <button type="button" className="flex items-center gap-1 rounded px-2 py-1 text-xs font-medium hover:bg-zinc-100"
        onClick={() => dialog.current?.showModal()}>
        <BookOpen size={14} /> Glossary
      </button>
      <dialog ref={dialog} aria-label="Glossary" onKeyDown={(e) => e.stopPropagation()}
        className="m-auto w-[46rem] max-w-[94vw] overflow-hidden rounded-xl bg-white p-0 shadow-xl backdrop:bg-zinc-950/30">
        <div className="flex items-center justify-between px-5 pt-4">
          <h2 className="font-semibold text-zinc-900">Glossary <span className="text-sm font-normal text-zinc-500">({entries.length})</span></h2>
          <button type="button" aria-label="Close glossary" className="p-1" onClick={() => dialog.current?.close()}>
            <X size={16} />
          </button>
        </div>
        <div className="flex gap-3 border-b border-zinc-200 p-4 text-sm">
          <input type="search" placeholder="Term, definition or avoided word" aria-label="Search glossary"
            className="min-w-0 flex-1 rounded-md border border-zinc-300 px-3 py-2" value={query}
            onChange={(e) => setQuery(e.target.value)} />
          <select className="max-w-[44%] rounded-md border border-zinc-300 px-2" aria-label="Glossary context"
            value={context} onChange={(e) => setContext(e.target.value)}>
            <option value="">All contexts</option>
            {contexts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <dl className="max-h-[60vh] divide-y divide-zinc-100 overflow-y-auto px-5">
          {entries.map((entry) => (
            <div key={JSON.stringify([entry.owner.id, entry.term])} className="py-3 text-sm">
              <dt className="font-semibold text-zinc-900">{entry.term}
                <span className="ml-2 rounded bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-800">{entry.owner.name}</span>
              </dt>
              <dd className="mt-1 leading-6 break-words text-zinc-700">{entry.meaning}</dd>
              {entry.avoid?.length ? <dd className="mt-1 text-xs text-amber-900">Avoid · {entry.avoid.join(", ")}</dd> : null}
            </div>
          ))}
        </dl>
        {!entries.length && <p className="p-6 text-center text-sm text-zinc-500">No matching terms in this scope.</p>}
      </dialog>
    </>
  );
}
