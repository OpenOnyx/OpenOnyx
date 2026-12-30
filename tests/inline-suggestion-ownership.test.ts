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
