// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useInlineSuggestions } from "../src/hooks/useInlineSuggestions";
import { getAPI } from "../src/utils/api";
import { nativeGeneration } from "../src/utils/vault-transition";
import type { PaneNode } from "../src/types";

const f = vi.hoisted(() => ({
  generation: 0, entries: new Map<string, number>(), read: vi.fn(), hydrate: vi.fn(),
  load: vi.fn(), similar: vi.fn(), enrich: vi.fn(), ignored: vi.fn(), select: vi.fn(), confirm: vi.fn(),
  renders: 0,
}));
vi.mock("../src/utils/api", async importOriginal => {
  window.electronAPI = { readFile: f.read, setVaultPath: f.select, getVaultPath: f.confirm } as never;
  return importOriginal<typeof import("../src/utils/api")>();
});
vi.mock("../src/utils/embeddings", () => ({
  loadStore: f.load, loadStoreAsync: f.hydrate, getEmbeddingGeneration: () => f.generation,
  findSimilar: f.similar, applyHistoryWeighting: (_: string, hits: unknown) => hits,
  loadSuggestionHistory: () => [], loadTransitionMap: () => ({}), getTransitionBoost: () => 0,
  recordIgnoredSuggestions: f.ignored, recordSuggestion: vi.fn(), recordTransition: vi.fn(),
}));
vi.mock("../src/utils/suggestion-enrichment", () => ({ enrichSuggestions: f.enrich }));
vi.mock("../src/utils/ai-core", () => ({ getCachedAnnotation: () => null }));

const first = "Alpha.md";
const second = "Bravo.md";
const target = "Target.md";
const tail = "Later.md";
const noOp = () => {};
const collect = (node: PaneNode) => (node as unknown as { paths: string[] }).paths;
type Options = Parameters<typeof useInlineSuggestions>[0];
let state: ReturnType<typeof useInlineSuggestions>;
let root: Root;
let mounted: boolean;
let generation: number;
let vault: string;
let revision: string;
const frames: { active: string | null; shown: string[]; next: string[] }[] = [];

function Probe(props: Options) {
  f.renders++;
  state = useInlineSuggestions(props);
  frames.push({ active: props.activeTabId, shown: state.inlineSuggestions.map(s => s.reason),
    next: state.nextStepSuggestions.map(s => s.path) });
  return null;
}
function render(active: string | null = first, paths = active ? [active] : []) {
  const options = {
    vaultPath: vault, vaultGeneration: generation, nativeVaultGeneration: nativeGeneration(getAPI()),
    activeTabId: active, tabs: [first, second].map(path => ({ id: path, name: path, path, isModified: false })),
    paneTree: { paths } as unknown as PaneNode, collectAllActiveTabPaths: collect,
    setCurrentContent: noOp, loadBacklinks: noOp, currentContentRef: { current: "" },
  };
  return act(async () => { root.render(React.createElement(Probe, options)); });
}
function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const refresh = (path = first) => act(async () => { await state.refreshInlineSuggestions(path); });
const update = (path: string) => act(async () => {
  window.dispatchEvent(new CustomEvent("openonyx:embedding-updated", { detail: { path } }));
});
const save = (path: string, content: string) => act(async () => {
  // New reads see the committed bytes. Already-issued promises stay held.
  const before = f.read.getMockImplementation()!;
  f.read.mockImplementation((p: string) => p === path ? Promise.resolve(content) : before(p));
  window.dispatchEvent(new CustomEvent("openonyx:file-written", { detail: { path, content } }));
});
function counts(label: string) {
  const paths = f.read.mock.calls.map(([p]) => p);
  console.log("inline-work", JSON.stringify({ label, loads: f.load.mock.calls.length, hydrations: f.hydrate.mock.calls.length,
    similarities: f.similar.mock.calls.length, sources: paths.filter(p => p === first || p === second).length,
    candidates: paths.filter(p => p === target || p === tail).length, enrichments: f.enrich.mock.calls.length }));
}
function empty() {
  expect.soft(state.inlineSuggestions).toEqual([]);
  expect.soft(state.nextStepSuggestions).toEqual([]);
  expect.soft(state.inlineSuggestionsByPath).toEqual({});
  expect.soft(state.nextStepSuggestionsByPath).toEqual({});
}
function reason(path: string) {
  return state.inlineSuggestionsByPath[path]?.[0]?.reason;
}
function hold(path: string) {
  const wait = pending<string>();
  f.read.mockImplementation((p: string) => p === path ? wait.promise : Promise.resolve(revision + p));
  return wait;
}
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.resetAllMocks();
  f.entries = new Map([[first, 1], [second, 2], [target, 3]]);
  f.load.mockImplementation(() => ({ entries: f.entries }));
  f.hydrate.mockImplementation(async () => ({ entries: f.entries }));
  f.select.mockResolvedValue(true);
  f.confirm.mockResolvedValue("/A");
  f.read.mockImplementation(async (p: string) => revision + p);
  f.similar.mockImplementation(() => [target, tail].map(path => ({ path, similarity: 0.88 })));
  f.enrich.mockImplementation((source: string, items: { path: string }[], contents: Map<string, string>) =>
    items.map(item => ({ ...item, reason: source + "|" + contents.get(item.path), sharedConcepts: [], group: "strong" })));
  generation = 1;
  vault = "/A";
  revision = "old:";
  await getAPI().setVaultPath(vault);
  frames.length = 0;
  f.renders = 0;
  root = createRoot(document.createElement("div"));
  mounted = true;
});
afterEach(async () => {
  if (mounted) await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "__oo_vault_path");
});

it("measures active activation and split demand without a sidebar", async () => {
  await render();
  counts("activation");
  expect(reason(first)).toBe("old:Alpha.md|old:Target.md");
  expect(state.nextStepSuggestions).toHaveLength(2);
  vi.clearAllMocks();
  await render(first, [first, second]);
  counts("add split");
  expect(reason(second)).toBe("old:Bravo.md|old:Target.md");
});

it.each([first, target])("does not publish or cache a pre-save read of %s", async path => {
  const read = hold(path);
  await render();
  expect(f.read).toHaveBeenCalledWith(path);
  await save(path, "saved");
  await act(async () => read.resolve("stale"));
  counts("overlap " + path);
  expect.soft(f.enrich).not.toHaveBeenCalled();
  await tick(299);
  expect.soft(reason(first)).toBeUndefined();
  await tick(1);
  const expected = path === first ? "saved|old:Target.md" : "old:Alpha.md|saved";
  expect.soft(reason(first)).toBe(expected);
  counts("refreshed " + path);
  await refresh();
  expect(reason(first)).toBe(expected);
});

it("invalidates both split panes dependent on a saved candidate", async () => {
  await render(first, [first, second]);
  counts("split activation");
  await save(target, "shared revision");
  empty();
  await tick(300);
  counts("split saved");
  expect(reason(first)).toBe("old:Alpha.md|shared revision");
  expect(reason(second)).toBe("old:Bravo.md|shared revision");
});

it.each([first, target])("drops an obsolete rejected read of %s before more work", async path => {
  const read = hold(path);
  await render();
  await save(path, "saved");
  f.read.mockClear();
  await act(async () => read.reject(new Error("obsolete")));
  expect.soft(f.read).not.toHaveBeenCalled();
  expect.soft(f.enrich).not.toHaveBeenCalled();
  await tick(300);
  expect(reason(first)).toContain("saved");
});

it("keeps the remaining split live but stops work after the other source leaves", async () => {
  const read = hold(first);
  await render(first, [first, second]);
  expect(reason(second)).toContain("Bravo");
  await render(second);
  await tick(5001);
  f.read.mockClear();
  f.enrich.mockClear();
  await act(async () => read.resolve("obsolete"));
  expect(f.read).not.toHaveBeenCalled();
  expect(f.enrich).not.toHaveBeenCalled();
  expect(reason(first)).toBeUndefined();
  expect(reason(second)).toContain("Bravo");
});

it("does not show the previous note during an uncached focus change", async () => {
  await render();
  const read = hold(second);
  frames.length = 0;
  await render(second);
  expect.soft(frames.every(frame => !frame.shown.length && !frame.next.length)).toBe(true);
  expect.soft(state.inlineSuggestions).toEqual([]);
  expect.soft(state.nextStepSuggestions).toEqual([]);
  expect(f.ignored).toHaveBeenCalledWith(first, [target, tail]);
  await act(async () => read.resolve("fresh"));
  expect(reason(second)).toBe("fresh|old:Target.md");
});

it.each(["same root", "A-B-A"])("rejects stale work across %s, including reused paths", async mode => {
  const read = hold(first);
  await render();
  for (const next of mode === "same root" ? ["/A"] : ["/B", "/A"]) {
    await act(async () => { await getAPI().setVaultPath(next); });
    vault = next;
    generation++;
    revision = "new" + generation + ":";
    f.read.mockImplementation(async p => revision + p);
    await render();
    expect(reason(first)).toBe(revision + first + "|" + revision + target);
  }
  f.read.mockClear();
  await act(async () => read.resolve("obsolete"));
  expect(f.read).not.toHaveBeenCalled();
  await refresh();
  expect(reason(first)).toBe(revision + first + "|" + revision + target);
});

it("does not carry cached content or ignored history into same-root reselection", async () => {
  await render();
  await act(async () => { await getAPI().setVaultPath("/A"); });
  empty();
  generation++;
  revision = "new:";
  await render(second);
  expect.soft(f.ignored).not.toHaveBeenCalled();
  expect(reason(second)).toBe("new:Bravo.md|new:Target.md");
});

it("suspends through rejected selection and resumes only after positive confirmation", async () => {
  await render();
  const confirmation = pending<string>();
  f.select.mockRejectedValueOnce(new Error("rejected"));
  f.confirm.mockReturnValueOnce(confirmation.promise);
  let rejected!: Promise<unknown>;
  await act(async () => { rejected = expect(getAPI().setVaultPath("/B")).rejects.toThrow("rejected"); });
  empty();
  vi.clearAllMocks();
  await update(first);
  await tick(1000);
  expect.soft(f.similar).not.toHaveBeenCalled();
  revision = "new:";
  await act(async () => { confirmation.resolve("/A"); await rejected; });
  expect(reason(first)).toBe("new:Alpha.md|new:Target.md");
});

it.each(["/B", null])("stays idle on first mount while pending and after confirmation of %s", async confirmed => {
  const confirmation = pending<string | null>();
  f.select.mockRejectedValueOnce(new Error("rejected"));
  f.confirm.mockReturnValueOnce(confirmation.promise);
  const rejected = expect(getAPI().setVaultPath("/B")).rejects.toThrow("rejected");
  await render();
  await act(async () => { confirmation.resolve(confirmed); await rejected; });
  await update(first);
  await tick(1200);
  expect(f.similar).not.toHaveBeenCalled();
  empty();
});

it("clears both active and split results when the store empties", async () => {
  await render(first, [first, second]);
  f.entries.clear();
  await update(first);
  await tick(300);
  empty();
  const renders = f.renders;
  await tick(5000);
  expect(f.renders).toBe(renders);
});

it("retries an initially empty store after disk hydration without an update", async () => {
  const loading = pending<{ entries: Map<string, number> }>();
  f.hydrate.mockReturnValue(loading.promise);
  f.entries.clear();
  await render();
  empty();
  f.entries.set(first, 1);
  await act(async () => loading.resolve({ entries: f.entries }));
  expect(reason(first)).toContain("Alpha");
});

it("does not loop or keep polling on a stable empty store", async () => {
  f.entries.clear();
  await render();
  const renders = f.renders;
  const loads = f.load.mock.calls.length;
  await tick(60000);
  expect(f.renders).toBe(renders);
  expect(f.load).toHaveBeenCalledTimes(loads);
  expect(f.read).not.toHaveBeenCalled();
  empty();
});

it("does not launch candidate reads or enrichment after unmount", async () => {
  const read = hold(first);
  await render();
  f.read.mockClear();
  await act(async () => root.unmount());
  mounted = false;
  await act(async () => read.resolve("late"));
  expect(f.read).not.toHaveBeenCalled();
  expect(f.enrich).not.toHaveBeenCalled();
});

it("does not overwrite a newer cached revision when the pre-save promise settles last", async () => {
  const read = hold(target);
  await render();
  await save(target, "current");
  await refresh();
  expect.soft(reason(first)).toBe("old:Alpha.md|current");
  await act(async () => read.resolve("expired"));
  await refresh();
  expect(reason(first)).toBe("old:Alpha.md|current");
});

it("treats an unowned late write notification as an invalidation across vaults", async () => {
  await render();
  await act(async () => { await getAPI().setVaultPath("/B"); });
  vault = "/B";
  generation++;
  revision = "B:";
  await render();
  await act(async () => {
    window.dispatchEvent(new CustomEvent("openonyx:file-written", { detail: { path: target, content: "A:old" } }));
  });
  await tick(300);
  await refresh();
  expect(reason(first)).toBe("B:Alpha.md|B:Target.md");
});

it("stops a candidate chain on rejection when the last pane closes", async () => {
  const read = hold(target);
  await render();
  await render(null, []);
  f.read.mockClear();
  await act(async () => read.reject(new Error("closed")));
  expect(f.read).not.toHaveBeenCalled();
  expect(f.enrich).not.toHaveBeenCalled();
});

it("keeps a pending hydration from publishing into another lifetime", async () => {
  const disk = pending<{ entries: Map<string, number> }>();
  // Native reset detaches both the old hydration promise and its map.
  const oldEntries = f.entries;
  f.hydrate.mockReturnValueOnce(disk.promise);
  f.entries.clear();
  await render();
  await act(async () => { await getAPI().setVaultPath("/A"); });
  generation++;
  revision = "new:";
  f.entries = new Map([[first, 1], [target, 2]]);
  await render();
  vi.clearAllMocks();
  oldEntries.set(first, 3);
  await act(async () => disk.resolve({ entries: oldEntries }));
  expect(f.similar).not.toHaveBeenCalled();
  expect(reason(first)).toBe("new:Alpha.md|new:Target.md");
});

it("drops old content on store generation change even if paths are unchanged", async () => {
  await render();
  f.generation++;
  revision = "new:";
  await update(first);
  await tick(300);
  expect(reason(first)).toBe("new:Alpha.md|new:Target.md");
});

it("does not restart a pending refresh after unmount", async () => {
  await render();
  vi.clearAllMocks();
  await update(first);
  await act(async () => root.unmount());
  mounted = false;
  await tick(1200);
  expect(f.similar).not.toHaveBeenCalled();
});

it("records ignored suggestions for the actual source only", async () => {
  await render();
  const read = hold(second);
  await render(second);
  await render(null, []);
  expect(f.ignored.mock.calls).toEqual([[first, [target, tail]]]);
  await act(async () => read.resolve("closed"));
});

it("clears all other visible results when a single refresh finds an empty store", async () => {
  await render(first, [first, second]);
  f.entries.clear();
  await refresh();
  empty();
});

it("never exposes a prior result during the first render of a new lifetime", async () => {
  await render();
  revision = "different:";
  generation++;
  frames.length = 0;
  await render();
  expect(frames[0]).toEqual({ active: first, shown: [], next: [] });
  expect(reason(first)).toBe("different:Alpha.md|different:Target.md");
});

it("does not reuse an older cache entry after a save during an outstanding split refresh", async () => {
  const read = hold(target);
  await render(first, [first, second]);
  await save(target, "latest");
  await tick(300);
  await act(async () => read.resolve("late"));
  await refresh(second);
  expect(reason(first)).toBe("old:Alpha.md|latest");
  expect(reason(second)).toBe("old:Bravo.md|latest");
});

it("does not continue after a source read when the embedding generation expires", async () => {
  const read = hold(first);
  await render();
  f.generation++;
  f.read.mockClear();
  await act(async () => read.resolve("expired"));
  expect(f.read).not.toHaveBeenCalled();
  expect(f.enrich).not.toHaveBeenCalled();
  empty();
});

it("keeps the 1000 ms deadline across unrelated rerenders", async () => {
  await render();
  vi.clearAllMocks();
  for (let i = 0; i < 10; i++) {
    await update(first);
    await render();
    await tick(100);
  }
  expect(f.enrich).toHaveBeenCalledOnce();
});

it("does not start pending work for a pane that has closed", async () => {
  await render(first, [first, second]);
  await save(second, "edited");
  await render(first);
  vi.clearAllMocks();
  await tick(300);
  expect(f.similar).not.toHaveBeenCalled();
});

it("keeps the existing text size, logical byte and expiry limits", async () => {
  const { SuggestionContentCache } = await import("../src/utils/suggestion-refresh");
  const cache = new SuggestionContentCache();
  const large = "x".repeat(256000);
  cache.set(first, large);
  expect(cache.get(first)?.length).toBe(256000);
  cache.set(second, large + "x");
  expect(cache.get(second)).toBeUndefined();
  for (let i = 0; i < 4; i++) cache.set(String(i), large);
  expect(cache.get(first)).toBeUndefined();
  expect(cache.get("0")?.length).toBe(256000);
  await tick(5000);
  expect(cache.get("0")?.length).toBe(256000);
  await tick(1);
  expect(cache.get("0")).toBeUndefined();
});

it("stops a departed source even when the active tab id lags the visible pane", async () => {
  const read = hold(first);
  await render();
  await render(first, [second]);
  await tick(5001);
  f.read.mockClear();
  f.enrich.mockClear();
  await act(async () => read.resolve("obsolete"));
  expect(f.read).not.toHaveBeenCalled();
  expect(f.enrich).not.toHaveBeenCalled();
  expect(reason(first)).toBeUndefined();
  expect(reason(second)).toContain("Bravo");
});

it("hydrates both visible panes and retains same-lifetime ignored tracking", async () => {
  const disk = pending<{ entries: Map<string, number> }>();
  f.entries.clear();
  f.hydrate.mockReturnValue(disk.promise);
  await render(first, [first, second]);
  f.entries.set(target, 1);
  await act(async () => disk.resolve({ entries: f.entries }));
  expect(reason(first)).toContain("Alpha");
  expect(reason(second)).toContain("Bravo");
  await render(second);
  expect(f.ignored.mock.calls).toEqual([[first, [target, tail]]]);
});

it("does not use the old lifetime after an overtaken native confirmation", async () => {
  await render();
  const confirmation = pending<string>();
  f.select.mockRejectedValueOnce(new Error("rejected"));
  f.confirm.mockReturnValueOnce(confirmation.promise);
  let rejected!: Promise<unknown>;
  await act(async () => { rejected = expect(getAPI().setVaultPath("/B")).rejects.toThrow("rejected"); });
  await act(async () => { await getAPI().setVaultPath("/A"); });
  vi.clearAllMocks();
  await act(async () => { confirmation.resolve("/A"); await rejected; });
  await update(first);
  await tick(1000);
  expect(f.similar).not.toHaveBeenCalled();
  empty();
  generation++;
  revision = "fresh:";
  await render();
  expect(reason(first)).toBe("fresh:Alpha.md|fresh:Target.md");
});

function partialStore(sourceReady: boolean) {
  const disk = pending<{ entries: Map<string, number> }>();
  const entries = new Map([["Unrelated.md", 0]]);
  if (sourceReady) entries.set(first, 1);
  f.entries = entries;
  f.hydrate.mockReturnValue(disk.promise);
  f.similar.mockImplementation((store: { entries: Map<string, number> }, path: string) =>
    store.entries.has(path) && store.entries.has(target) ? [{ path: target, similarity: 0.88 }] : []);
  return () => act(async () => {
    entries.set(first, 1).set(second, 2).set(target, 3);
    disk.resolve({ entries });
  });
}

it.each(["unrelated only", "source ready", "split"])("finishes partial disk hydration without an event: %s", async mode => {
  const finish = partialStore(mode === "source ready");
  const paths = mode === "split" ? [first, second] : [first];
  await render(first, paths);
  counts("pending " + mode);
  expect.soft(state.inlineSuggestions).toEqual([]);
  await finish();
  counts("hydrated " + mode);
  for (const path of paths) {
    expect.soft(state.inlineSuggestionsByPath[path]?.map(item => item.path)).toEqual([target]);
    expect.soft(reason(path)).toBe("old:" + path + "|old:Target.md");
  }
  await tick(60000);
  expect(f.similar).toHaveBeenCalledTimes(paths.length);
  expect(f.hydrate).toHaveBeenCalledTimes(paths.length);
});

it("discards a partial hydration after same-root selection changes", async () => {
  const finish = partialStore(true);
  await render();
  await act(async () => { await getAPI().setVaultPath(vault); });
  generation++;
  revision = "fresh:";
  f.entries = new Map([[first, 4], [target, 5]]);
  f.hydrate.mockResolvedValue({ entries: f.entries });
  await render();
  expect(reason(first)).toBe("fresh:Alpha.md|fresh:Target.md");
  vi.clearAllMocks();
  await finish();
  counts("superseded partial completion");
  expect(f.similar).not.toHaveBeenCalled();
  expect(f.read).not.toHaveBeenCalled();
  expect(f.enrich).not.toHaveBeenCalled();
  expect(reason(first)).toBe("fresh:Alpha.md|fresh:Target.md");
});

it("keeps both hydration retries when focus changes after the first unrelated entry", async () => {
  const finish = partialStore(false);
  f.entries.clear();
  await render(first, [first, second]);
  expect(f.hydrate).toHaveBeenCalledTimes(2);
  f.entries.set("Unrelated.md", 0);
  await render(second, [first, second]);
  counts("focus while partial");
  await finish();
  counts("focus after hydration");
  expect.soft(reason(first)).toBe("old:Alpha.md|old:Target.md");
  expect.soft(reason(second)).toBe("old:Bravo.md|old:Target.md");
  expect.soft(state.inlineSuggestions.map(item => item.path)).toEqual([target]);
  expect(f.similar.mock.calls.map(([, path]) => path).sort()).toEqual([first, second]);
  expect(f.enrich).toHaveBeenCalledTimes(2);
});

// Concurrent demand uses the same hook, bridge, panes and clock as the
// ownership cases above. Count actual file calls separately from scans.
const readCount = (path: string) => f.read.mock.calls.filter(([p]) => p === path).length;
async function measureDemand() {
  const { createHash } = await import("node:crypto");
  const weight = vi.spyOn(await import("../src/utils/embeddings"), "applyHistoryWeighting");
  return (scenario: string) => {
    // Sort only the pane keys. Preserve all suggestion fields and ordering.
    const results = JSON.stringify([
      state.inlineSuggestions, state.nextStepSuggestions,
      Object.entries(state.inlineSuggestionsByPath).sort(([a], [b]) => a.localeCompare(b)),
      Object.entries(state.nextStepSuggestionsByPath).sort(([a], [b]) => a.localeCompare(b)),
    ]);
    const row = {
      scenario, loads: f.load.mock.calls.length, hydrations: f.hydrate.mock.calls.length,
      scans: f.similar.mock.calls.length, weights: weight.mock.calls.length,
      alpha: readCount(first), bravo: readCount(second), target: readCount(target), later: readCount(tail),
      reads: f.read.mock.calls.length, enrichments: f.enrich.mock.calls.length,
      resultSha256: createHash("sha256").update(results).digest("hex"),
    };
    console.log("inline-demand", JSON.stringify(row));
    return row;
  };
}

it("joins repeated pending demand before similarity and weighting, then allows a new scan", async () => {
  const measure = await measureDemand();
  const source = hold(first);
  await render();
  let completed = 0;
  for (let i = 0; i < 3; i++) {
    await act(async () => { void state.refreshInlineSuggestions(first).then(() => completed++); });
  }
  expect(completed).toBe(0);
  await act(async () => source.resolve("alpha"));
  const row = measure("repeated source");
  expect(completed).toBe(3);
  expect(reason(first)).toBe("alpha|old:Target.md");
  expect(state.nextStepSuggestions.map(item => item.path)).toEqual([target, tail]);
  expect.soft(row).toMatchObject({ scans: 1, weights: 1, alpha: 1, hydrations: 1, enrichments: 1 });
  await refresh();
  expect(f.similar.mock.calls.length).toBe(row.scans + 1);
});

it("shares both concurrent candidates across panes and ignores unrelated pane updates", async () => {
  const measure = await measureDemand();
  const candidate = hold(target);
  await render(first, [first, second]);
  const initial = measure("split pending");
  await render(first, [second, first]);
  await save("Unrelated.md", "not an input");
  await tick(1000);
  expect(f.similar.mock.calls.length).toBe(initial.scans);
  await act(async () => candidate.resolve("shared"));
  const row = measure("split complete");
  expect(reason(first)).toBe("old:Alpha.md|shared");
  expect(reason(second)).toBe("old:Bravo.md|shared");
  for (const path of [first, second]) {
    expect(state.nextStepSuggestionsByPath[path].map(item => item.path)).toEqual([target, tail]);
  }
  expect(row).toMatchObject({ scans: 2, weights: 2, alpha: 1, bravo: 1, target: 1, later: 1, enrichments: 2 });
});

it("keeps a split request when its pane gains focus during a candidate read", async () => {
  const measure = await measureDemand();
  const candidate = hold(target);
  await render(first, [first, second]);
  await render(second, [first, second]);
  await act(async () => candidate.resolve("shared"));
  const row = measure("split focus pending");
  expect(state.inlineSuggestions[0].reason).toBe("old:Bravo.md|shared");
  expect(reason(first)).toBe("old:Alpha.md|shared");
  expect(row).toMatchObject({ scans: 2, weights: 2, target: 1, later: 1 });
});

it.each([first, second])("leaves one valid reader when %s closes during a shared read", async removed => {
  const measure = await measureDemand();
  const candidate = hold(target);
  const kept = removed === first ? second : first;
  await render(first, [first, second]);
  await render(kept);
  await act(async () => candidate.resolve("kept"));
  const row = measure("close " + removed);
  expect(reason(removed)).toBeUndefined();
  expect(reason(kept)).toBe("old:" + kept + "|kept");
  expect(f.enrich).toHaveBeenCalledOnce();
  expect(f.enrich.mock.calls[0][0]).toBe("old:" + kept);
  await refresh(kept);
  expect(readCount(target)).toBe(row.target);
  expect(row).toMatchObject({ scans: 2, target: 1, later: 1 });
});

it("shares a candidate that is the other pane's source", async () => {
  const measure = await measureDemand();
  const source = hold(second);
  f.similar.mockImplementation((_, path) => [{ path: path === first ? second : target, similarity: 0.88 }]);
  await render(first, [first, second]);
  await act(async () => source.resolve("bravo"));
  const row = measure("source also candidate");
  expect(reason(first)).toBe("old:Alpha.md|bravo");
  expect(reason(second)).toBe("bravo|old:Target.md");
  expect(row).toMatchObject({ bravo: 1, scans: 2, weights: 2 });
});

it("retries a failed shared read and never treats a rejection as cached content", async () => {
  const measure = await measureDemand();
  const failed = hold(target);
  await render(first, [first, second]);
  await act(async () => failed.reject(new Error("temporarily missing")));
  const initial = measure("shared rejection");
  for (const [, , contents] of f.enrich.mock.calls) expect(contents.has(target)).toBe(false);
  const retry = hold(target);
  await act(async () => {
    void state.refreshInlineSuggestions(first);
    void state.refreshInlineSuggestions(second);
  });
  await act(async () => retry.resolve("recovered"));
  const row = measure("shared retry");
  expect(reason(first)).toBe("old:Alpha.md|recovered");
  expect(reason(second)).toBe("old:Bravo.md|recovered");
  expect.soft(initial.target).toBe(1);
  expect(row.target - initial.target).toBe(1);
});

it("keeps the shared candidate alive when only one source is saved", async () => {
  const measure = await measureDemand();
  const read = hold(target);
  await render(first, [first, second]);
  await save(first, "saved source");
  await tick(300);
  await act(async () => read.resolve("shared"));
  const row = measure("save one source");
  expect(reason(first)).toBe("saved source|shared");
  expect(reason(second)).toBe("old:Bravo.md|shared");
  expect(row).toMatchObject({ alpha: 2, bravo: 1, target: 1, scans: 3, enrichments: 2 });
});

it.each(["resolve", "reject"])("an old %s cannot unlink a pending saved revision or its refresh", async outcome => {
  const measure = await measureDemand();
  const obsolete = hold(target);
  await render();
  await save(target, "saved");
  const replacement = hold(target);
  await tick(300);
  expect(readCount(target)).toBe(2);
  await act(async () => {
    if (outcome === "resolve") obsolete.resolve("stale");
    else obsolete.reject(new Error("obsolete"));
  });
  expect(f.enrich).not.toHaveBeenCalled();
  await render(second, [first, second]);
  await render(first, [first, second]);
  await act(async () => replacement.resolve("saved"));
  const row = measure("late " + outcome);
  expect(reason(first)).toBe("old:Alpha.md|saved");
  expect(reason(second)).toBe("old:Bravo.md|saved");
  expect(row).toMatchObject({ scans: 3, target: 2, enrichments: 2 });
});

it("releases an abandoned read when its last pane closes and the path is reopened", async () => {
  const measure = await measureDemand();
  const old = hold(target);
  await render();
  await render(null, []);
  const current = hold(target);
  await render();
  expect(readCount(target)).toBe(2);
  await act(async () => old.resolve("orphan"));
  expect(f.enrich).not.toHaveBeenCalled();
  await render(first, [first, second]);
  await act(async () => current.resolve("reopened"));
  const row = measure("last pane reopened");
  expect(reason(first)).toBe("old:Alpha.md|reopened");
  expect(reason(second)).toBe("old:Bravo.md|reopened");
  expect(row.target).toBe(2);
});

it.each(["same root", "A-B-A"])("isolates pending shared reads and completions across %s", async mode => {
  const measure = await measureDemand();
  const old = hold(target);
  await render(first, [first, second]);
  for (const path of mode === "same root" ? ["/A"] : ["/B", "/A"]) {
    await act(async () => { await getAPI().setVaultPath(path); });
    vault = path;
    generation++;
    revision = path + generation + ":";
    if (path === "/B") {
      f.read.mockImplementation(async p => revision + p);
      await render();
      expect(reason(first)).toBe(revision + first + "|" + revision + target);
    }
  }
  const current = hold(target);
  await render();
  await act(async () => old.resolve("old vault"));
  expect(reason(first)).toBeUndefined();
  await render(first, [first, second]);
  await act(async () => current.resolve("current vault"));
  const row = measure(mode);
  for (const path of [first, second]) expect(reason(path)).toBe(revision + path + "|current vault");
  expect(row.target).toBe(mode === "same root" ? 2 : 3);
});

it.each(["empty", "partial"])("joins repeated %s hydration demand before ranking", async mode => {
  const measure = await measureDemand();
  const finish = partialStore(false);
  if (mode === "empty") f.entries.clear();
  await render(first, [first, second]);
  f.entries.set("Unrelated.md", 0);
  await render(second, [first, second]);
  await act(async () => { void state.refreshInlineSuggestions(second); });
  expect(f.similar).not.toHaveBeenCalled();
  await finish();
  const row = measure(mode + " hydration");
  expect(reason(first)).toBe("old:Alpha.md|old:Target.md");
  expect(reason(second)).toBe("old:Bravo.md|old:Target.md");
  expect(row).toMatchObject({ hydrations: 2, scans: 2, weights: 2, target: 1 });
});

it("releases pending refresh demand on hydration failure", async () => {
  const measure = await measureDemand();
  const disk = pending<{ entries: Map<string, number> }>();
  f.hydrate.mockReturnValue(disk.promise);
  await render();
  await act(async () => { void state.refreshInlineSuggestions(first); });
  await act(async () => disk.reject(new Error("load failed")));
  expect(f.similar).not.toHaveBeenCalled();
  f.hydrate.mockResolvedValue({ entries: f.entries });
  await refresh();
  const row = measure("hydration retry");
  expect(reason(first)).toBe("old:Alpha.md|old:Target.md");
  expect(row).toMatchObject({ hydrations: 2, scans: 1 });
});

it("rescans after an embedding outside the old candidate list becomes eligible", async () => {
  const measure = await measureDemand();
  const source = hold(first);
  await render();
  f.similar.mockReturnValue([{ path: second, similarity: 0.9 }]);
  await update(second);
  await tick(299);
  expect(f.similar).toHaveBeenCalledOnce();
  await tick(1);
  await act(async () => source.resolve("alpha"));
  const row = measure("new eligible candidate");
  expect(reason(first)).toBe("alpha|old:Bravo.md");
  expect(f.enrich).toHaveBeenCalledOnce();
  expect(row).toMatchObject({ scans: 2, weights: 2, alpha: 1, target: 0, bravo: 1 });
});

it("expires a candidate revision even while a replacement ranking is still hydrating", async () => {
  const measure = await measureDemand();
  const previous = hold(target);
  await render();
  const disk = pending<{ entries: Map<string, number> }>();
  f.hydrate.mockReturnValueOnce(disk.promise);
  await update("Newly indexed.md");
  await tick(300);
  // The new request has no candidate list yet. A save still ends the
  // revision of the read already issued by the superseded ranking.
  await save(target, "committed");
  await act(async () => disk.resolve({ entries: f.entries }));
  expect.soft(reason(first)).toBe("old:Alpha.md|committed");
  await act(async () => previous.resolve("superseded"));
  const row = measure("save during replacement hydration");
  expect.soft(row.target).toBe(2);
  expect.soft(reason(first)).toBe("old:Alpha.md|committed");
  await refresh();
  expect(reason(first)).toBe("old:Alpha.md|committed");
});

it("reweights after ignored history changes without rereading an unchanged pending source", async () => {
  const measure = await measureDemand();
  const weight = vi.mocked((await import("../src/utils/embeddings")).applyHistoryWeighting);
  weight.mockImplementation((path, hits) =>
    f.ignored.mock.calls.some(([source]) => source === path) ? hits.slice(1) : hits);
  await render(first, [first, second]);
  await tick(5001);
  const source = hold(first);
  await act(async () => { void state.refreshInlineSuggestions(first); });
  await render(second, [first, second]);
  await render(first, [first, second]);
  await act(async () => source.resolve("alpha"));
  const row = measure("history changed");
  expect(state.inlineSuggestions.map(item => item.path)).toEqual([tail]);
  expect(reason(first)).toBe("alpha|old:Later.md");
  expect(f.similar.mock.calls.filter(([, path]) => path === first)).toHaveLength(3);
  expect(row.alpha).toBe(2);
});

it("detaches shared readers on embedding generation reset without changing paths", async () => {
  const measure = await measureDemand();
  const previous = hold(target);
  await render(first, [first, second]);
  f.generation++;
  revision = "next:";
  const current = hold(target);
  await render(first, [first, second]);
  await act(async () => previous.resolve("expired"));
  expect(f.enrich).not.toHaveBeenCalled();
  await act(async () => current.resolve("new store"));
  const row = measure("generation changed");
  expect(reason(first)).toBe("next:Alpha.md|new store");
  expect(reason(second)).toBe("next:Bravo.md|new store");
  expect(row).toMatchObject({ scans: 4, target: 2, enrichments: 2 });
});

it("shares pending oversized content without retaining it after settlement", async () => {
  const measure = await measureDemand();
  const read = hold(target);
  await render(first, [first, second]);
  const oversized = "x".repeat(256001);
  await act(async () => read.resolve(oversized));
  const row = measure("oversized pending");
  for (const [, , contents] of f.enrich.mock.calls) expect(contents.get(target)?.length).toBe(256001);
  f.read.mockImplementation(async p => "fresh:" + p);
  await refresh();
  expect(reason(first)).toBe("old:Alpha.md|fresh:Target.md");
  expect(readCount(target)).toBe(row.target + 1);
  expect(row.target).toBe(1);
});

it("does not keep a settled shared read alive past the five-second cache window", async () => {
  const measure = await measureDemand();
  await render(first, [first, second]);
  const reads = f.read.mock.calls.length;
  await tick(5000);
  await refresh();
  expect(f.read).toHaveBeenCalledTimes(reads);
  await tick(1);
  revision = "after:";
  await act(async () => {
    void state.refreshInlineSuggestions(first);
    void state.refreshInlineSuggestions(second);
  });
  const row = measure("expired cache");
  expect(reason(first)).toBe("after:Alpha.md|after:Target.md");
  expect(reason(second)).toBe("after:Bravo.md|after:Target.md");
  expect(row).toMatchObject({ scans: 5, alpha: 2, bravo: 2, target: 2, later: 2 });
});

it("does not extend the lifetime of an already cached input by joining a later read", async () => {
  const measure = await measureDemand();
  await render();
  await tick(4500);
  const slow = hold(target);
  await update(target);
  await tick(300);
  expect(readCount(first)).toBe(1);
  // The source came from cache at 4800 ms. Its deadline remains 5000,
  // even though the candidate read is only 201 ms old.
  await tick(201);
  revision = "fresh:";
  await act(async () => { void state.refreshInlineSuggestions(first); });
  await act(async () => slow.resolve("shared"));
  const row = measure("input expired during pending read");
  expect(reason(first)).toBe("fresh:Alpha.md|shared");
  expect(row).toMatchObject({ scans: 3, alpha: 2, target: 2 });
});

it("allows retry of a failed input while the next candidate is still pending", async () => {
  const measure = await measureDemand();
  const slow = hold(tail);
  f.read.mockImplementationOnce(async () => "source").mockRejectedValueOnce(new Error("missing"));
  await render();
  expect(readCount(tail)).toBe(1);
  await act(async () => { void state.refreshInlineSuggestions(first); });
  await act(async () => slow.resolve("shared"));
  const row = measure("retry during pending read");
  expect(reason(first)).toBe("source|old:Target.md");
  expect(row).toMatchObject({ scans: 2, target: 2, later: 1, enrichments: 1 });
});

it("keeps a synchronous store failure local to its demand and permits retry", async () => {
  await render();
  f.load.mockImplementationOnce(() => { throw new Error("unavailable"); });
  await expect(state.refreshInlineSuggestions(first)).resolves.toBeUndefined();
  await refresh();
  expect(f.enrich).toHaveBeenCalledTimes(2);
});

it("cancels both consumers of an unmounted shared read", async () => {
  const measure = await measureDemand();
  const read = hold(target);
  await render(first, [first, second]);
  await act(async () => root.unmount());
  mounted = false;
  await act(async () => read.resolve("after unmount"));
  const row = measure("split unmount");
  expect(row).toMatchObject({ scans: 2, target: 1, later: 0, enrichments: 0 });
});

it("does not repeat a scheduled save refresh already satisfied on focus", async () => {
  const measure = await measureDemand();
  await render(first, [first, second]);
  await save(second, "saved");
  vi.clearAllMocks();
  await render(second, [first, second]);
  expect(reason(second)).toBe("saved|old:Target.md");
  await tick(300);
  const row = measure("focus before scheduled refresh");
  expect(state.inlineSuggestions[0].reason).toBe("saved|old:Target.md");
  expect(row).toMatchObject({ scans: 1, weights: 1, enrichments: 1 });
});

it("keeps the scheduled retry when the intervening focus refresh fails", async () => {
  const measure = await measureDemand();
  await render(first, [first, second]);
  await save(second, "saved");
  vi.clearAllMocks();
  f.hydrate.mockRejectedValueOnce(new Error("temporary hydration error"));
  await render(second, [first, second]);
  await tick(299);
  expect(reason(second)).toBeUndefined();
  await tick(1);
  const row = measure("scheduled retry");
  expect(reason(second)).toBe("saved|old:Target.md");
  expect(row).toMatchObject({ hydrations: 2, scans: 1, enrichments: 1 });
});

it("still refreshes on the timer if a focus input has expired", async () => {
  const measure = await measureDemand();
  await render(first, [first, second]);
  await tick(4800);
  await save(second, "saved");
  vi.clearAllMocks();
  await render(second, [first, second]);
  expect(reason(second)).toBe("saved|old:Target.md");
  revision = "new:";
  await tick(300);
  const row = measure("expiry before timer");
  expect(reason(second)).toBe("saved|new:Target.md");
  expect(row).toMatchObject({ scans: 2, weights: 2 });
});

it("reweights a new demand after explicit rejection while sharing the pending text", async () => {
  const measure = await measureDemand();
  const embeddings = await import("../src/utils/embeddings");
  vi.mocked(embeddings.applyHistoryWeighting).mockImplementation((_, hits) =>
    vi.mocked(embeddings.recordSuggestion).mock.calls.length ? hits.slice(1) : hits);
  await render();
  await tick(5001);
  const source = hold(first);
  await act(async () => { void state.refreshInlineSuggestions(first); });
  await act(async () => state.handleInlineReject(target));
  await act(async () => { void state.refreshInlineSuggestions(first); });
  await act(async () => source.resolve("updated"));
  const row = measure("rejection before demand");
  expect(state.inlineSuggestions.map(item => item.path)).toEqual([tail]);
  expect(row).toMatchObject({ scans: 3, alpha: 2, weights: 3 });
});

// The first fresh read belongs to focus. Its promise straddles the scheduled
// refresh, while all subsequent reads see the committed bytes.
async function focusAcrossDeadline(scenario: string, committed = "committed") {
  const measure = await measureDemand();
  await render(first, [first, second]);
  await save(second, committed);
  vi.clearAllMocks();
  frames.length = 0;
  const read = pending<string>();
  f.read.mockImplementationOnce(() => read.promise);
  if (scenario === "missing") f.read.mockRejectedValueOnce(new Error("still missing"));
  const start = Date.now();
  const trace = (phase: string) => console.log("inline-timer", JSON.stringify({
    scenario, phase, ms: Date.now() - start, loads: f.load.mock.calls.length,
    scans: f.similar.mock.calls.length, reads: readCount(second),
    enrichmentSources: f.enrich.mock.calls.map(([text]) => text), result: reason(second) ?? null,
  }));
  await render(second, [first, second]);
  trace("focused");
  expect(f.read.mock.calls).toEqual([[second]]);
  await tick(299);
  trace("before timer");
  expect(f.load).toHaveBeenCalledOnce();
  await tick(1);
  trace("timer fired");
  expect(f.load).toHaveBeenCalledTimes(2);
  expect.soft(readCount(second)).toBe(1);
  expect.soft(reason(second)).toBeUndefined();
  return { read, measure, trace };
}

it.each(["failure", "success", "empty"])("retains scheduled demand across a delayed source %s", async mode => {
  const text = mode === "empty" ? "" : "committed";
  const { read, measure, trace } = await focusAcrossDeadline(mode, text);
  await act(async () => {
    if (mode === "failure") read.reject(new Error("temporary source failure"));
    else read.resolve(text);
  });
  trace("settled");
  await tick(5000);
  trace("idle");
  const row = measure("timer source " + mode);
  const attempts = mode === "failure" ? 2 : 1;
  expect.soft(reason(second)).toBe(text + "|old:Target.md");
  expect.soft(state.inlineSuggestions[0]?.reason).toBe(text + "|old:Target.md");
  expect.soft(f.enrich.mock.calls.map(([source]) => source)).toEqual([text]);
  expect.soft(frames.filter(frame => frame.active === second).flatMap(frame => frame.shown)
    .every(value => value.startsWith(text + "|"))).toBe(true);
  expect(row).toMatchObject({ scans: attempts, weights: attempts, bravo: attempts, enrichments: 1 });
});

it.each(["removal", "vault", "save", "generation", "unmount", "rerank"])("does not retry a joined timer after %s", async change => {
  const { read, measure, trace } = await focusAcrossDeadline(change);
  if (change === "removal") {
    await render(first);
  } else if (change === "vault") {
    await act(async () => { await getAPI().setVaultPath("/B"); });
    generation++;
    vault = "/B";
    revision = "B:";
    f.read.mockImplementation(async p => revision + p);
    await render(second, [first, second]);
  } else if (change === "generation") {
    f.generation++;
  } else if (change === "unmount") {
    await act(async () => root.unmount());
    mounted = false;
  } else if (change === "rerank") {
    await update("New.md");
  } else {
    await save(second, "newer");
  }
  vi.clearAllMocks();
  await act(async () => read.reject(new Error("obsolete focus read")));
  trace("obsolete settled");
  await tick(299);
  expect(f.load).not.toHaveBeenCalled();
  expect(f.read).not.toHaveBeenCalled();
  expect(f.enrich).not.toHaveBeenCalled();
  await tick(1);
  await tick(5000);
  trace("idle");
  const row = measure("timer cancelled by " + change);
  const attempts = change === "save" ? 1 : change === "rerank" ? 2 : 0;
  expect(row).toMatchObject({ scans: attempts, bravo: attempts ? 1 : 0, enrichments: attempts });
  if (change === "rerank") expect(reason(second)).toBe("committed|old:Target.md");
  if (change === "save") expect(reason(second)).toBe("newer|old:Target.md");
  if (change === "vault") expect(reason(second)).toBe("B:Bravo.md|B:Target.md");
  if (change === "removal") expect(reason(second)).toBeUndefined();
});

it("consumes a joined timer only once when the file is still missing", async () => {
  const { read, measure, trace } = await focusAcrossDeadline("missing");
  await act(async () => read.reject(new Error("missing")));
  trace("settled");
  await tick(60000);
  trace("idle");
  const row = measure("timer persistent missing");
  expect(reason(second)).toBe("|old:Target.md");
  expect(row).toMatchObject({ scans: 2, bravo: 2, enrichments: 1 });
});

it("recovers once when hydration fails after the timer has joined", async () => {
  const measure = await measureDemand();
  await render(first, [first, second]);
  await save(second, "committed");
  vi.clearAllMocks();
  const disk = pending<{ entries: Map<string, number> }>();
  f.hydrate.mockReturnValueOnce(disk.promise);
  await render(second, [first, second]);
  await tick(300);
  expect.soft(f.hydrate).toHaveBeenCalledOnce();
  await act(async () => disk.reject(new Error("temporary load failure")));
  await tick(5000);
  const row = measure("timer hydration failure");
  expect.soft(reason(second)).toBe("committed|old:Target.md");
  expect(row).toMatchObject({ hydrations: 2, scans: 1, bravo: 1, enrichments: 1 });
});

it.each(["removal", "vault", "save", "failure", "empty"])("bounds joined hydration recovery after %s", async change => {
  const measure = await measureDemand();
  await render(first, [first, second]);
  await save(second, "committed");
  vi.clearAllMocks();
  const disk = pending<{ entries: Map<string, number> }>();
  f.hydrate.mockReturnValueOnce(disk.promise);
  if (change === "failure") f.hydrate.mockRejectedValueOnce(new Error("still unavailable"));
  if (change === "empty") f.entries.clear();
  await render(second, [first, second]);
  await tick(300);
  expect.soft(f.hydrate).toHaveBeenCalledOnce();
  if (change === "removal") await render(first);
  if (change === "vault") await act(async () => { await getAPI().setVaultPath("/B"); });
  if (change === "save") await save(second, "newer");
  const before = f.hydrate.mock.calls.length;
  await act(async () => {
    if (change === "empty") disk.resolve({ entries: f.entries });
    else disk.reject(new Error("initial load failed"));
  });
  await tick(299);
  expect.soft(f.hydrate.mock.calls.length - before).toBe(change === "failure" ? 1 : 0);
  await tick(60000);
  const row = measure("timer hydration " + change + " control");
  expect(row.hydrations - before).toBe(change === "failure" || change === "save" ? 1 : 0);
  if (change === "save") expect(reason(second)).toBe("newer|old:Target.md");
  else expect(reason(second)).toBeUndefined();
});

it.each(["temporary", "persistent"])("retries a joined candidate read once on %s failure", async mode => {
  const measure = await measureDemand();
  await render(first, [first, second]);
  await tick(5001);
  await save(second, "committed");
  vi.clearAllMocks();
  const candidate = pending<string>();
  f.read.mockResolvedValueOnce("committed").mockReturnValueOnce(candidate.promise);
  if (mode === "persistent") f.read.mockRejectedValueOnce(new Error("still missing"));
  await render(second, [first, second]);
  await tick(300);
  expect.soft(readCount(target)).toBe(1);
  await act(async () => candidate.reject(new Error("unavailable candidate")));
  await tick(60000);
  const row = measure("timer candidate " + mode);
  expect.soft(f.enrich.mock.calls.at(-1)?.[2].has(target)).toBe(mode === "temporary");
  expect(row).toMatchObject({ scans: 2, bravo: 1, target: 2, enrichments: 1 });
});
