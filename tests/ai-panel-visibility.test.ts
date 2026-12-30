// @vitest-environment jsdom
import React, { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RightSidebar } from "../src/components/layout/RightSidebar";
import { AIPage } from "../src/components/ai/AIPage";
import { useInlineSuggestions } from "../src/hooks/useInlineSuggestions";

const f = vi.hoisted(() => ({
  generation: 0, entries: new Map<string, number>(), copies: 0,
  read: vi.fn(), load: vi.fn(), similar: vi.fn(), enrich: vi.fn(),
  snapshot: vi.fn(), analyze: vi.fn(), dispose: vi.fn(), ask: vi.fn(), synthesize: vi.fn(),
}));
import { getAPI } from "../src/utils/api";
vi.mock("../src/utils/embeddings", () => ({
  EMBEDDING_UPDATED_EVENT: "openonyx:embedding-updated",
  loadStore: () => ({ entries: f.entries }), loadStoreAsync: f.load,
  getEmbeddingGeneration: () => f.generation, findSimilar: f.similar,
  applyHistoryWeighting: (_: string, hits: unknown) => hits,
  isModelLoaded: () => false, isLexicalFallbackActive: () => false, setProgressCallback: vi.fn(),
  loadTransitionMap: () => ({}), getTransitionBoost: () => 0, loadSuggestionHistory: () => [],
  searchByQuery: vi.fn(async () => []),
}));
vi.mock("../src/utils/ai-core", () => ({ getCachedAnnotation: () => null }));
vi.mock("../src/utils/ai-settings", () => ({
  AI_SETTINGS_CHANGED_EVENT: "test:settings", getModelsForProvider: () => [],
  loadSettings: () => ({ provider: "ollama", modelId: "synthetic" }),
  loadSettingsAsync: async () => ({ provider: "ollama", modelId: "synthetic" }),
}));
vi.mock("../src/utils/vault-rag", () => ({
  collectMarkdownPaths: () => [], getVaultRetrievalPlan: () => ({ candidateLimit: 100 }),
  rankVaultPassages: () => [{ path: "source.md", excerpt: "test" }], answerVaultQuestion: f.ask,
}));
vi.mock("../src/utils/suggestion-enrichment", () => ({ enrichSuggestions: f.enrich }));
vi.mock("../src/utils/synthesis", () => ({ generateSynthesis: f.synthesize }));
vi.mock("../src/utils/semantic-analysis", () => ({
  insightSnapshot: f.snapshot,
  SemanticAnalysisClient: class { run = f.analyze; dispose = f.dispose; },
}));
vi.mock("../src/components/ai/CitedMarkdownAnswer", () => ({
  CitedMarkdownAnswer: ({ answer }: { answer: string }) => answer,
  MarkdownReadingView: ({ markdown }: { markdown: string }) => markdown,
}));
vi.mock("../src/components/ai/SuggestionBanner", () => ({ LINK_TYPES: [] }));
vi.mock("../src/components/panels/OutlinePane", () => ({ OutlinePane: () => null }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { resolve, promise };
}
function store(prefix: string, size = 4) {
  // Only the panel's new Map(entries) consumes the map iterator. The doubles use keys().
  f.entries = new Map(Array.from({ length: size }, (_, i) => [prefix + i + ".md", i]));
  const iterate = f.entries[Symbol.iterator].bind(f.entries);
  f.entries[Symbol.iterator] = () => { f.copies++; return iterate(); };
}
const result = (center: string) => ({
  clusters: [{ center, members: [center, "other.md"], confidence: 0.8, avgSimilarity: 0.7 }],
  missingLinks: [], insights: [],
});
let host: HTMLDivElement;
let root: Root;
const noOp = () => {};
const base = { currentContent: "", allNoteNames: [], handleLinkClick: noOp, backlinks: [],
  openFile: noOp, activeFileName: "source", width: 300 };
async function render(visible = true, activeTab = "ai", activeFilePath = "source.md", vaultPath = "/A", vaultGeneration = 1) {
  const props = { ...base, visible, activeTab, activeFilePath, vaultPath, vaultGeneration };
  await act(async () => {
    root.render(h(RightSidebar, props));
  });
  if (host.textContent?.includes("Loading AI")) {
    await act(async () => { await vi.dynamicImportSettled(); });
  }
}
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const tab = (name: string) => act(async () => { host.querySelector<HTMLButtonElement>("#ai-tab-" + name)!.click(); });
function updates() {
  for (let i = 0; i < 10; i++) {
    window.dispatchEvent(new Event("openonyx:embedding-updated"));
    window.dispatchEvent(new Event("oo:embeddings-updated"));
  }
}
function clear() {
  vi.clearAllMocks();
  f.copies = 0;
}
function counts(label: string) {
  const paths = f.read.mock.calls.map(([path]) => path as string);
  const work = {
    copies: f.copies, loads: f.load.mock.calls.length, similar: f.similar.mock.calls.length,
    source: paths.filter(p => p.startsWith("source")).length,
    targets: paths.filter(p => p.startsWith("target")).length,
    candidates: paths.filter(p => p.startsWith("candidate")).length,
    enrich: f.enrich.mock.calls.length, snapshots: f.snapshot.mock.calls.length, runs: f.analyze.mock.calls.length,
  };
  console.log("panel-work", JSON.stringify({ label, ...work }));
  return work;
}
const idle = { copies: 0, loads: 0, similar: 0, source: 0, targets: 0, candidates: 0, enrich: 0, snapshots: 0, runs: 0 };
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("electronAPI", { readFile: f.read, setVaultPath: vi.fn(), getVaultPath: vi.fn() });
  vi.stubGlobal("__oo_vault_path", "/A");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.resetAllMocks();
  store("A");
  f.copies = 0;
  f.load.mockImplementation(async () => ({ entries: f.entries }));
  f.read.mockImplementation(async path => "synthetic " + path);
  f.similar.mockImplementation((s, path) => [{ path: "target-" + s.entries.keys().next().value + "-" + path, similarity: 0.91 }]);
  f.enrich.mockImplementation((_, items) => items.map((item: object) => ({
    ...item, type: "related", group: "strong", sharedConcepts: [], reason: "synthetic match",
  })));
  f.snapshot.mockImplementation(s => ({ entries: [...s.entries.keys()].map(path => ["candidate-" + path, []]) }));
  f.analyze.mockImplementation(async req => result(req.entries[0][0]));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("does not start AI for a sidebar that has never shown it", async () => {
  await render(true, "outline");
  await render(false);
  updates();
  await tick(2000);
  expect(counts("never opened")).toEqual(idle);
});

it.each(["close", "switch"])("suspends hidden navigation and updates on %s, then reconciles once", async mode => {
  await render();
  await tab("insights");
  await tick(100);
  expect(host.textContent).toContain("4 notes indexed");
  expect(host.textContent).toContain("2 active signals");
  expect(host.textContent).toContain("candidate-A0");
  const hidden = (note: string) => render(mode === "switch", mode === "switch" ? "outline" : "ai", note);
  updates();
  await hidden("source.md");
  clear();
  await hidden("source2.md");
  await tick(100);
  store("B", 6);
  await hidden("source3.md");
  await tick(100);
  updates();
  await tick(1600);
  await tick(100);
  const hiddenWork = counts(mode + " hidden");
  clear();
  await render(true, "ai", "source3.md");
  await tick(100);
  await tick(1600);
  const reopened = counts(mode + " reopened");
  expect(hiddenWork).toEqual(idle);
  expect(reopened).toEqual({ copies: 1, loads: 1, similar: 1, source: 1, targets: 1,
    candidates: 6, enrich: 1, snapshots: 1, runs: 1 });
  expect(host.textContent).toContain("6 notes indexed");
  expect(host.textContent).toContain("candidate-B0");
  expect(f.similar.mock.calls[0].slice(1)).toEqual(["source3.md", 0.35, 25]);
  await tab("suggestions");
  expect(host.textContent).toContain("target-B0.md-source3");
});

it("cancels scheduled refresh and Insights when hidden before either timer fires", async () => {
  await render();
  await tab("insights");
  updates();
  await render(false);
  clear();
  await tick(2000);
  expect(counts("cancel timers")).toEqual(idle);
});

it("does not launch enrichment reads after an obsolete source read", async () => {
  const pending = deferred<string>();
  f.read.mockImplementation(() => pending.promise);
  await render();
  expect(f.read).toHaveBeenCalledWith("source.md");
  await render(false);
  clear();
  await act(async () => pending.resolve("late source"));
  expect(counts("late source")).toEqual(idle);
});

it("stops scheduling candidates after the in-flight Insights batch settles", async () => {
  store("A", 35);
  await render();
  const pending = deferred<string>();
  f.read.mockImplementation(() => pending.promise);
  await tab("insights");
  await tick(60);
  expect(counts("initial batch").candidates).toBe(24);
  await render(true, "outline");
  clear();
  await act(async () => pending.resolve("late batch"));
  expect(counts("late batch")).toEqual(idle);
});

it("ignores a late load across rapid close and reopen, and coalesces visible events", async () => {
  const pending = deferred<{ entries: typeof f.entries }>();
  f.load.mockReturnValueOnce(pending.promise);
  await render();
  await render(false);
  store("C", 5);
  await render(true, "ai", "source4.md");
  clear();
  await act(async () => pending.resolve({ entries: f.entries }));
  expect(counts("late load")).toEqual(idle);
  updates();
  await tick(501);
  expect(counts("visible burst")).toEqual({ ...idle, copies: 1, similar: 1, source: 1, targets: 1, enrich: 1 });
});

it("drops outstanding target reads before enrichment and restores the latest note", async () => {
  const pending = deferred<string>();
  f.read.mockImplementation(path => path.startsWith("target") ? pending.promise : Promise.resolve("current"));
  await render();
  expect(f.read).toHaveBeenCalledWith("target-A0.md-source.md");
  await render(false);
  clear();
  await act(async () => pending.resolve("late target"));
  expect(counts("late target")).toEqual(idle);
  f.read.mockResolvedValue("new");
  await render(true, "ai", "source5.md");
  await tab("suggestions");
  expect(host.textContent).toContain("target-A0.md-source5");
});

it("invalidates old vault results while hidden and keeps the selected subtab", async () => {
  await render();
  await tab("insights");
  await tick(60);
  expect(host.textContent).toContain("candidate-A0");
  await render(false);
  clear();
  f.generation++;
  await act(async () => { window.dispatchEvent(new Event("openonyx:vault-changing")); });
  vi.stubGlobal("__oo_vault_path", "/B");
  store("B", 2);
  await render(false, "ai", "source.md", "/B");
  updates();
  await tick(2000);
  const work = counts("hidden switch vault");
  await render(true, "ai", "source.md", "/B");
  await tick(100);
  expect(host.querySelector("#ai-tab-insights")?.getAttribute("aria-selected")).toBe("true");
  expect(host.textContent).toContain("2 notes indexed");
  expect(host.textContent).toContain("1 active signal");
  expect(host.textContent).not.toContain("candidate-A0");
  await tab("suggestions");
  expect(host.textContent).toContain("target-B0");
  expect(host.textContent).not.toContain("target-A0");
  expect(work).toEqual(idle);
});

it("invalidates a pending worker result at the vault-changing event before props change", async () => {
  const pending = deferred<ReturnType<typeof result>>();
  f.analyze.mockReturnValueOnce(pending.promise);
  await render();
  await tab("insights");
  await tick(60);
  expect(f.analyze).toHaveBeenCalledOnce();
  f.generation++;
  await act(async () => { window.dispatchEvent(new Event("openonyx:vault-changing")); });
  await act(async () => pending.resolve(result("obsolete.md")));
  expect(f.dispose).toHaveBeenCalledOnce();
  expect(host.textContent).not.toContain("obsolete");
  expect(host.textContent).not.toContain("4 notes indexed");
  expect(host.textContent).toContain("0 active signals");
  vi.stubGlobal("__oo_vault_path", "/B");
  store("B", 7);
  await render(true, "ai", "source.md", "/B");
  await tick(60);
  expect(host.textContent).toContain("candidate-B0");
  expect(host.textContent).toContain("7 notes indexed");
});

it("rejects an old load after a vault change with identical relative paths", async () => {
  const pending = deferred<{ entries: typeof f.entries }>();
  const old = f.entries;
  f.load.mockReturnValueOnce(pending.promise);
  await render();
  vi.stubGlobal("__oo_vault_path", "/B");
  store("B", 5);
  await render(true, "ai", "source.md", "/B");
  clear();
  await act(async () => pending.resolve({ entries: old }));
  expect(counts("old vault load")).toEqual(idle);
  expect(host.textContent).toContain("5 notes indexed");
  await tab("suggestions");
  expect(host.textContent).toContain("target-B0");
});

it("retains the Ask draft, an explicit in-flight answer and the sensitivity preference", async () => {
  localStorage.setItem("openonyx-suggestion-threshold", "0.55");
  const answer = deferred<{ answer: string; citations: [] }>();
  f.ask.mockReturnValueOnce(answer.promise);
  await render();
  const input = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "draft");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(f.ask).toHaveBeenCalledOnce();
  await render(false);
  await act(async () => answer.resolve({ answer: "explicit answer", citations: [] }));
  await render(true, "outline");
  await render();
  expect(host.querySelector("textarea")).toBe(input);
  expect(input.value).toBe("draft");
  expect(host.textContent).toContain("explicit answer");
  await tab("suggestions");
  expect(host.querySelector<HTMLInputElement>("input[type=range]")?.value).toBe("0.55");
  expect(f.similar.mock.calls.at(-1)?.slice(2)).toEqual([0.55, 25]);
});

it("keeps automatic work enabled for standalone fullscreen consumers", async () => {
  await act(async () => root.render(h(AIPage, {
    vaultPath: "/A", theme: "dark", activeNotePath: "source.md", fileTree: [],
    onOpenNote: noOp, onClose: noOp, isFullScreen: true,
  })));
  expect(host.textContent).toContain("4 notes indexed");
  expect(host.textContent).toContain("1 active signal");
});

it("leaves the independent active-editor suggestion subscription running", async () => {
  const tabs = [{ id: "e", name: "Editor", path: "editor.md", isModified: false }];
  const options = { tabs, activeTabId: "e", vaultPath: "/A", paneTree: {} as never,
    setCurrentContent: noOp, loadBacklinks: noOp, currentContentRef: { current: "" },
    collectAllActiveTabPaths: () => [] };
  function EditorProbe() {
    const { inlineSuggestions } = useInlineSuggestions(options);
    return h("output", null, inlineSuggestions.map(s => s.title).join());
  }
  const editorHost = document.createElement("div");
  const editor = createRoot(editorHost);
  try {
    await render();
    await render(false);
    await act(async () => editor.render(h(EditorProbe)));
    clear();
    updates();
    await tick(1800);
    expect(f.similar.mock.calls.map(call => call.slice(1))).toEqual([["editor.md", 0.35, 30]]);
    expect(f.enrich).toHaveBeenCalledOnce();
    expect(editorHost.textContent).toContain("target-A0.md-editor");
  } finally {
    await act(async () => editor.unmount());
  }
});

it("blocks an old selection during native switching, then refreshes even when the root repeats", async () => {
  await render();
  await tab("insights");
  await tick(60);
  f.generation++;
  await act(async () => { window.dispatchEvent(new Event("openonyx:vault-changing")); });
  clear();
  await render(false);
  await render(true, "ai", "source2.md");
  updates();
  await tick(2000);
  const during = counts("selection pending");
  clear();
  store("New", 5);
  await render(true, "ai", "source2.md", "/A", 2);
  await tick(60);
  expect(host.textContent).toContain("candidate-New0");
  expect(host.textContent).not.toContain("candidate-A0");
  expect(during).toEqual(idle);
  expect(f.analyze).toHaveBeenCalledOnce();
});

it("stops old candidate reads on a vault switch and does not mix the two batches", async () => {
  store("A", 30);
  await render();
  const pending = deferred<string>();
  f.read.mockImplementation(path => path.startsWith("candidate-A") ? pending.promise : Promise.resolve(path));
  await tab("insights");
  await tick(60);
  expect(counts("old selection batch").candidates).toBe(24);
  f.generation++;
  vi.stubGlobal("__oo_vault_path", "/B");
  store("B");
  await render(true, "ai", "source.md", "/B", 2);
  await tick(60);
  expect(host.textContent).toContain("candidate-B0");
  clear();
  await act(async () => pending.resolve("late A"));
  expect(counts("obsolete selection batch")).toEqual(idle);
  expect(host.textContent).toContain("candidate-B0");
});

it("keeps just one listener per update event through repeated hide and reopen cycles", async () => {
  const add = vi.spyOn(window, "addEventListener");
  const remove = vi.spyOn(window, "removeEventListener");
  const listeners = (event: string) => add.mock.calls.filter(([name]) => name === event).length
    - remove.mock.calls.filter(([name]) => name === event).length;
  try {
    await render();
    for (let i = 0; i < 3; i++) {
      await render(false);
      expect(listeners("openonyx:embedding-updated")).toBe(0);
      expect(listeners("oo:embeddings-updated")).toBe(0);
      await render();
      expect(listeners("openonyx:embedding-updated")).toBe(1);
      expect(listeners("oo:embeddings-updated")).toBe(1);
    }
    clear();
    updates();
    await tick(1600);
    expect(f.similar).toHaveBeenCalledOnce();
    expect(f.copies).toBe(1);
  } finally {
    add.mockRestore();
    remove.mockRestore();
  }
});

it("prevents an old cluster synthesis from appearing for identical paths in a new vault", async () => {
  const pending = deferred<{ insight: string; confidence: number }>();
  f.synthesize.mockReturnValueOnce(pending.promise);
  await render();
  await tab("insights");
  await tick(60);
  await act(async () => host.querySelector<HTMLButtonElement>('[title="Synthesize this cluster"]')!.click());
  expect(f.synthesize).toHaveBeenCalledOnce();
  await render(false);
  vi.stubGlobal("__oo_vault_path", "/B");
  await render(true, "ai", "source.md", "/B", 2);
  await tick(60);
  await act(async () => pending.resolve({ insight: "old vault synthesis", confidence: 0.8 }));
  expect(host.textContent).not.toContain("old vault synthesis");
  expect(host.querySelector<HTMLButtonElement>('[title="Synthesize this cluster"]')!.disabled).toBe(false);
});

it("ignores an old explicit answer after a vault switch while preserving the draft", async () => {
  const answer = deferred<{ answer: string; citations: [] }>();
  f.ask.mockReturnValueOnce(answer.promise);
  await render();
  const input = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "draft");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(f.ask).toHaveBeenCalledOnce();
  await render(false);
  vi.stubGlobal("__oo_vault_path", "/B");
  await render(true, "ai", "source.md", "/B", 2);
  await act(async () => answer.resolve({ answer: "obsolete answer", citations: [] }));
  expect(input.value).toBe("draft");
  expect(host.textContent).not.toContain("obsolete answer");
  expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false);
});

it("disposes a pending analysis and ignores its late result after reopening", async () => {
  const pending = deferred<ReturnType<typeof result>>();
  f.analyze.mockReturnValueOnce(pending.promise);
  await render();
  await tab("insights");
  await tick(60);
  await render(false);
  expect(f.dispose).toHaveBeenCalledOnce();
  store("current");
  await render();
  await tick(60);
  await act(async () => pending.resolve(result("stale.md")));
  expect(host.textContent).toContain("candidate-current0");
  expect(host.textContent).not.toContain("stale");
});

it("reconciles an update burst received during the initial load exactly once", async () => {
  const pending = deferred<{ entries: typeof f.entries }>();
  f.load.mockReturnValueOnce(pending.promise);
  await render();
  store("latest", 8);
  updates();
  await tick(1700);
  await act(async () => pending.resolve({ entries: f.entries }));
  await tick(1700);
  expect(host.textContent).toContain("8 notes indexed");
  expect(counts("during load")).toEqual({ ...idle, copies: 1, loads: 1, similar: 1, source: 1, targets: 1, enrich: 1 });
});

it("reads each overlapping suggestion and Insights path once per coordinated refresh", async () => {
  const paths = ["source.md", "target-A0.md-source.md", "candidate-A2.md", "candidate-A3.md"];
  f.snapshot.mockImplementation(() => ({ entries: paths.map(path => [path, []]) }));
  await render();
  await tab("insights");
  await tick(60);
  clear();
  updates();
  await tick(501);
  await tick(60);
  counts("overlap");
  expect(f.read.mock.calls.map(([path]) => path).sort()).toEqual([...paths].sort());
  expect(f.enrich).toHaveBeenCalledOnce();
  expect(f.analyze).toHaveBeenCalledOnce();
  await render(false);
  clear();
  await render();
  await tick(60);
  counts("overlap reopened");
  expect(f.read.mock.calls.map(([path]) => path).sort()).toEqual([...paths].sort());
});

function rejectSelection() {
  vi.mocked(window.electronAPI!.setVaultPath).mockRejectedValueOnce(new Error("selection rejected"));
  return expect(getAPI().setVaultPath("/B")).rejects.toThrow("selection rejected");
}

it.each([true, false])("waits for native confirmation after rejection, retained=%s", async retained => {
  if (retained) await render();
  const check = deferred<string>();
  vi.mocked(window.electronAPI!.getVaultPath).mockReturnValueOnce(check.promise);
  clear();
  let rejected!: Promise<unknown>;
  await act(async () => { rejected = rejectSelection(); });
  await render();
  updates();
  await tick(2000);
  const pending = counts("pending confirmation " + retained);
  clear();
  store("Fresh", 6);
  await act(async () => { check.resolve("/A"); await rejected; });
  await tick(100);
  const recovered = counts("confirmed " + retained);
  expect(pending).toEqual(idle);
  expect(recovered.loads).toBe(1);
  expect(recovered.similar).toBe(1);
  expect(host.textContent).toContain("6 notes indexed");
});

it.each(["changed", "unknown"])("stays suspended when the native root is %s even on first mount", async mode => {
  const check = vi.mocked(window.electronAPI!.getVaultPath);
  if (mode === "changed") check.mockResolvedValueOnce("/B");
  else check.mockRejectedValueOnce(new Error("uncertain"));
  await rejectSelection();
  await render();
  updates();
  await tick(2000);
  expect(counts(mode)).toEqual(idle);
});

it("ignores confirmation overtaken by another pending same-root selection", async () => {
  await render();
  const check = deferred<string>();
  const selected = deferred<boolean>();
  vi.mocked(window.electronAPI!.getVaultPath).mockReturnValueOnce(check.promise);
  let rejected!: Promise<unknown>;
  await act(async () => { rejected = rejectSelection(); });
  vi.mocked(window.electronAPI!.setVaultPath).mockReturnValueOnce(selected.promise);
  let second!: Promise<boolean>;
  clear();
  await act(async () => { second = getAPI().setVaultPath("/A"); check.resolve("/A"); await rejected; });
  updates();
  await tick(2000);
  await act(async () => { selected.resolve(true); await second; });
  await tick(100);
  expect(counts("superseded")).toEqual(idle);
  await render(true, "ai", "source.md", "/A", 2);
  expect(f.similar).toHaveBeenCalledOnce();
});

it("never revives a pre-rejection answer after confirming the original root", async () => {
  const answer = deferred<{ answer: string; citations: [] }>();
  f.ask.mockReturnValueOnce(answer.promise);
  await render();
  const input = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "draft");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(f.ask).toHaveBeenCalledOnce();
  vi.mocked(window.electronAPI!.getVaultPath).mockResolvedValueOnce("/A");
  clear();
  await act(async () => { await rejectSelection(); });
  await act(async () => answer.resolve({ answer: "obsolete answer", citations: [] }));
  expect(input.value).toBe("draft");
  expect(host.textContent).not.toContain("obsolete answer");
  expect(f.similar).toHaveBeenCalledOnce();
});

it.each(["update", "vault"])("isolates overlapping delayed batches across %s", async mode => {
  const paths = ["source.md", "target-A0.md-source.md", "candidate-A2.md"];
  f.snapshot.mockImplementation(() => ({ entries: paths.map(path => [path, []]) }));
  await render();
  await tab("insights");
  await tick(60);
  const old = deferred<string>();
  const fresh = deferred<string>();
  f.read.mockImplementation(() => old.promise);
  updates();
  await tick(501);
  await tick(60);
  expect(f.read.mock.calls.at(-1)?.[0]).toBe(paths[2]);
  clear();
  f.read.mockImplementation(path => path === paths[0] ? fresh.promise : Promise.resolve("new " + path));
  if (mode === "vault") {
    vi.stubGlobal("__oo_vault_path", "/B");
    await render(true, "ai", paths[0], "/B", 2);
  } else {
    updates();
    await tick(1600);
  }
  await tick(60);
  expect(f.read.mock.calls.map(([p]) => p)).toEqual(paths);
  await act(async () => old.resolve("obsolete"));
  expect(f.analyze).not.toHaveBeenCalled();
  await act(async () => fresh.resolve("new source.md"));
  expect(f.read).toHaveBeenCalledTimes(3);
  expect(f.enrich).toHaveBeenCalledOnce();
  expect(f.enrich.mock.calls[0][0]).toBe("new source.md");
  expect(f.enrich.mock.calls[0][2].get(paths[1])).toBe("new " + paths[1]);
  expect(f.analyze).toHaveBeenCalledOnce();
  expect(new Map(f.analyze.mock.calls[0][0].contents)).toEqual(new Map(paths.map(p => [p, "new " + p])));
});

it("blocks a lazy first mount through a pending switch and the same-root React commit gap", async () => {
  const selected = deferred<boolean>();
  vi.mocked(window.electronAPI!.setVaultPath).mockReturnValueOnce(selected.promise);
  const switching = getAPI().setVaultPath("/A");
  const mount = async (generation: number, nativeVaultGeneration: number) => {
    await act(async () => {
      root.render(h(RightSidebar, { ...base, visible: true, activeTab: "ai", activeFilePath: "source.md",
        vaultPath: "/A", vaultGeneration: generation, nativeVaultGeneration }));
    });
    await act(async () => { await vi.dynamicImportSettled(); });
  };
  await mount(1, 0);
  await tick(100);
  expect.soft(counts("pending first mount")).toEqual(idle);
  await act(async () => { selected.resolve(true); await switching; });
  await mount(1, 0);
  updates();
  await tick(2000);
  expect.soft(counts("awaiting React selection")).toEqual(idle);
  clear();
  await mount(2, 1);
  expect(f.similar).toHaveBeenCalledOnce();
});

it("does not reconcile a late rejection over a newer successful selection", async () => {
  const first = deferred<boolean>();
  vi.mocked(window.electronAPI!.setVaultPath)
    .mockImplementationOnce(async () => { await first.promise; throw new Error("late failure"); })
    .mockResolvedValueOnce(true);
  await render();
  let failure!: Promise<unknown>;
  await act(async () => {
    failure = expect(getAPI().setVaultPath("/B")).rejects.toThrow("late failure");
    await getAPI().setVaultPath("/C");
  });
  store("New", 5);
  await render(true, "ai", "source.md", "/C", 2);
  clear();
  await act(async () => { first.resolve(true); await failure; });
  expect(window.electronAPI!.getVaultPath).not.toHaveBeenCalled();
  expect(counts("late rejection")).toEqual(idle);
  expect(host.textContent).toContain("5 notes indexed");
  updates();
  await tick(1600);
  expect(f.similar).toHaveBeenCalledOnce();
});
