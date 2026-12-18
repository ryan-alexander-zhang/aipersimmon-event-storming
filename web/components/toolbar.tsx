"use client";

import { Combine, Crosshair, Network, Plus, Sparkles, X } from "lucide-react";
import { Glossary } from "@/components/glossary";
import { FileMenu } from "@/components/file-menu";
import { FilterControls } from "@/components/filter-controls";
import { SourceFileControls } from "@/components/source-file";
import { LEVEL_LABEL, LEVELS } from "@/lib/eventstorming/levels";
import { useESStore } from "@/lib/store/store";

export function Toolbar() {
  const level = useESStore((s) => s.level);
  const setLevel = useESStore((s) => s.setLevel);
  const discoveryActive = useESStore((s) => s.discovery.active);
  const enterDiscovery = useESStore((s) => s.enterDiscovery);
  const exitDiscovery = useESStore((s) => s.exitDiscovery);
  const converge = useESStore((s) => s.converge);
  const addDiscoveryItem = useESStore((s) => s.addDiscoveryItem);
  const contextMapOpen = useESStore((s) => s.contextMapOpen);
  const toggleContextMap = useESStore((s) => s.toggleContextMap);
  const compareActive = useESStore((s) => s.compare.active);
  const isolate = useESStore((s) => s.isolate);
  const toggleIsolate = useESStore((s) => s.toggleIsolate);
  const contextScope = useESStore((s) => s.contextScope);
  const clearContextScope = useESStore((s) => s.clearContextScope);
  const contexts = useESStore((s) => s.contexts);
  const projectName = useESStore((s) => s.activeProject?.name ?? "Event Storming");
  const saveError = useESStore((s) => s.saveError);

  // Drop a wall event in a light left→right cascade so freshly added events are
  // spatially ordered out of the box; the modeller then drags them where they want.
  const onAddDiscoveryEvent = () => {
    const n = useESStore.getState().discovery.items.length;
    addDiscoveryItem(40 + (n % 5) * 180, 40 + Math.floor(n / 5) * 120);
  };

  const btn =
    "flex items-center gap-1.5 rounded-md border border-zinc-300 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100";

  // The three canvases (Board / Context Map / Discovery) are mutually exclusive
  // (editor.tsx: boardView = !contextMap && !discovery). One segmented switcher
  // selects between them; each segment still toggles back to Board when re-clicked.
  const view = discoveryActive ? "discovery" : contextMapOpen ? "contextMap" : "board";
  const goBoard = () => {
    if (contextMapOpen) toggleContextMap();
    if (discoveryActive) exitDiscovery();
  };
  const goContextMap = () => {
    if (discoveryActive) exitDiscovery();
    toggleContextMap();
  };
  const goDiscover = () => {
    if (contextMapOpen) toggleContextMap();
    if (discoveryActive) exitDiscovery();
    else enterDiscovery();
  };
  const seg = (on: boolean) =>
    `flex items-center gap-1.5 rounded px-2 py-0.5 text-xs font-medium ${
      on ? "bg-zinc-800 text-white" : "text-zinc-600 hover:bg-zinc-100"
    }`;

  return (
    <header className="flex items-center gap-2 border-b border-zinc-200 bg-white px-3 py-2">
      {/* The open Project names the board (spec-00012). */}
      <span className="max-w-[14rem] truncate text-sm font-semibold text-zinc-800" title={projectName}>
        {projectName}
      </span>
      <div className="ml-3 flex items-center rounded-md border border-zinc-300 p-0.5" role="group" aria-label="View">
        <button type="button" className={seg(view === "board")} aria-pressed={view === "board"} onClick={goBoard}>
          Board
        </button>
        <button
          type="button"
          className={seg(view === "contextMap")}
          aria-pressed={view === "contextMap"}
          onClick={goContextMap}
        >
          <Network size={14} /> Context Map
        </button>
        {contextMapOpen && <Glossary />}
        {/* Discovery Mode: Big-Picture only (decision-00004). Switching Level off
            Big Picture exits the mode and drops this segment. */}
        {level === "big-picture" && (
          <button
            type="button"
            className={seg(view === "discovery")}
            aria-pressed={view === "discovery"}
            onClick={goDiscover}
            data-testid="discovery-controls"
          >
            <Sparkles size={14} /> Discover
          </button>
        )}
      </div>
      <div className="flex items-center rounded-md border border-zinc-300 p-0.5" role="group" aria-label="Level">
        {LEVELS.map((lv) => (
          <button
            key={lv}
            type="button"
            className={`rounded px-2 py-0.5 text-xs font-medium ${
              level === lv ? "bg-zinc-800 text-white" : "text-zinc-600 hover:bg-zinc-100"
            }`}
            aria-pressed={level === lv}
            onClick={() => setLevel(lv)}
          >
            {LEVEL_LABEL[lv]}
          </button>
        ))}
      </div>
      {/* Isolate is sticky across the clearing click, and its On/Off control lives
          in the selected element's panel — so with nothing selected the mode would
          be on but invisible. This chip is the always-visible read-out and exit. */}
      {isolate.active && !discoveryActive && !contextMapOpen && !compareActive && (
        <button
          type="button"
          aria-label="Exit Isolate"
          title="Isolate is on — Esc to exit"
          className="flex items-center gap-1.5 rounded-md bg-zinc-800 px-2.5 py-1 text-xs font-medium text-white hover:bg-zinc-700"
          onClick={toggleIsolate}
        >
          <Crosshair size={14} /> Isolate
          <X size={13} className="text-zinc-400" />
        </button>
      )}
      {/* The Context Scope hides most of the board and survives the clearing click,
          so it says which contexts it keeps and offers its exit (decision-00023). */}
      {contextScope.length > 0 && !discoveryActive && !compareActive && (
        <button
          type="button"
          aria-label="Clear context scope"
          title="Reading only these contexts — Esc to show the whole board"
          className="flex max-w-xs items-center gap-1.5 rounded-md bg-zinc-800 px-2.5 py-1 text-xs font-medium text-white hover:bg-zinc-700"
          onClick={clearContextScope}
        >
          <span className="truncate" data-testid="context-scope">
            {contextScope.map((id) => contexts.find((c) => c.id === id)?.name ?? id).join(", ")}
          </span>
          <X size={13} className="shrink-0 text-zinc-400" />
        </button>
      )}
      {discoveryActive && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={btn}
            aria-label="Add wall event"
            onClick={onAddDiscoveryEvent}
          >
            <Plus size={14} /> Event
          </button>
          <button
            type="button"
            className="flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-white hover:bg-zinc-700"
            onClick={converge}
          >
            <Combine size={14} /> Converge
          </button>
        </div>
      )}
      <div className="ml-auto flex items-center gap-2">
        {/* A refused write is the one storage failure the Modeler has to know about:
            the session keeps working, but this Project is no longer being kept
            (us-00032-FR-5). */}
        {saveError && (
          <span
            className="rounded-md bg-red-50 px-2 py-1 text-[11px] text-red-600"
            role="alert"
            data-testid="save-error"
            title={saveError}
          >
            Not saved
          </span>
        )}
        {/* Search + filter target the structured board; hidden in the alternate views. */}
        {!discoveryActive && !contextMapOpen && !compareActive && <FilterControls />}
        <SourceFileControls />
        <FileMenu />
      </div>
    </header>
  );
}
