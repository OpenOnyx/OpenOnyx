import { useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef } from "react";
import { Tab, PaneNode } from "../types";
import { type LinkType } from "../components/ai/SuggestionBanner";
import { type EnrichedSuggestion } from "../utils/suggestion-enrichment";
import { matchesSelection, nativeGeneration } from "../utils/vault-transition";
import { getAPI } from "../utils/api";
import {
  loadStore,
  loadStoreAsync,
  getEmbeddingGeneration,
  findSimilar,
  applyHistoryWeighting,
  loadSuggestionHistory,
  loadTransitionMap,
  recordSuggestion,
  recordIgnoredSuggestions,
  getTransitionBoost,
  recordTransition,
} from "../utils/embeddings";
import {
  enrichSuggestions,
} from "../utils/suggestion-enrichment";
import {
  getCachedAnnotation,
  getAnnotation,
} from "../utils/ai-core";
import {
  deriveCurrentConcept,
  extractConceptTokens,
  getTransitionLikelihood,
} from "../utils/firstThought";

import { createSuggestionRefresh, SuggestionContentCache } from "../utils/suggestion-refresh";
import { countEmbeddingMetric, recordEmbeddingMetric } from "../utils/embedding-performance";

const api = getAPI();
const EMPTY_SUGGESTIONS: EnrichedSuggestion[] = [];
const EMPTY_RESULTS: Record<string, EnrichedSuggestion[]> = {};
const GRAPH_TAB_PATH = "__graph__.view";
const SPACES_TAB_PATH = "__spaces__.view";
const isCanvasFile = (path: string) => path.toLowerCase().endsWith(".canvas");
const isHostEditableMarkdownPath = (path: string | null | undefined): path is string => {
  if (!path) return false;
  if (path === "__new_tab__" || path === GRAPH_TAB_PATH || path === SPACES_TAB_PATH) return false;
  if (path.startsWith("__")) return false;
  if (isCanvasFile(path)) return false;
  return path.toLowerCase().endsWith(".md");
};

interface SuggestionRequest {
  inputs: Set<string>;
  pending?: Promise<void>;
  published?: boolean;
  timerJoined?: boolean;
  failed?: boolean;
  // Earliest input expiry. A changed ranking or failed read ends sharing.
  shareUntil: number;
}

interface InlineSuggestionsOptions {
  vaultPath: string | null;
  vaultGeneration?: number;
  nativeVaultGeneration?: number;
  tabs: Tab[];
  activeTabId: string | null;
  paneTree: PaneNode;
  setCurrentContent: (content: string) => void;
  loadBacklinks: (path: string) => void;
  currentContentRef: React.MutableRefObject<string>;
  collectAllActiveTabPaths: (node: PaneNode) => string[];
}

export function useInlineSuggestions({
  vaultPath,
  vaultGeneration,
  nativeVaultGeneration,
  tabs,
  activeTabId,
  paneTree,
  setCurrentContent,
  loadBacklinks,
  currentContentRef,
  collectAllActiveTabPaths,
}: InlineSuggestionsOptions) {
  const [confirmation, setConfirmation] = useState(0);
  const selection = useMemo(() => ({
    vaultPath, vaultGeneration, native: nativeVaultGeneration ?? nativeGeneration(api), confirmation,
  }), [vaultPath, vaultGeneration, nativeVaultGeneration, confirmation]);
  const active = tabs.find(tab => tab.id === activeTabId)?.path;
  const paths = new Set(collectAllActiveTabPaths(paneTree).filter(isHostEditableMarkdownPath));
  // A populated pane tree is authoritative even if the focused tab ID lags.
  if (!paths.size && !("tabs" in paneTree) && !("children" in paneTree) && isHostEditableMarkdownPath(active)) {
    paths.add(active);
  }
  const activePath = active && paths.has(active) ? active : null;
  const visibleKey = JSON.stringify([...paths]);
  const visible = useRef(new Set<string>());
  const owner = useRef<typeof selection | null>(null);
  const storeGeneration = getEmbeddingGeneration();
  const generation = useRef(storeGeneration);
  const emptyStore = useRef(false);
  const contentCache = useRef(new SuggestionContentCache());
  // Keep input dependencies after settlement, but share only pending work.
  const requests = useRef(new Map<string, SuggestionRequest>());
  const previousPath = useRef<string | null>(null);
  const [inlineResults, setInlineSuggestionsByPath] = useState<Record<string, EnrichedSuggestion[]>>({});
  const [nextResults, setNextStepSuggestionsByPath] = useState<Record<string, EnrichedSuggestion[]>>({});
  // A new selection can render before the layout cleanup removes old maps.
  const valid = selection === owner.current && generation.current === storeGeneration;
  const inlineSuggestionsByPath = valid ? inlineResults : EMPTY_RESULTS;
  const nextStepSuggestionsByPath = valid ? nextResults : EMPTY_RESULTS;
  const inlineSuggestions = (activePath && inlineSuggestionsByPath[activePath]) || EMPTY_SUGGESTIONS;
  const nextStepSuggestions = (activePath && nextStepSuggestionsByPath[activePath]) || EMPTY_SUGGESTIONS;
  const [inlineAnnotationByPath, setInlineAnnotationByPath] = useState<Record<string, string | null>>({});
  const [generatingInsightPaths, setGeneratingInsightPaths] = useState<Set<string>>(new Set());
  const [showInlineInsightByTab, setShowInlineInsightByTab] = useState<Record<string, boolean>>({});

  const ownsSelection = useCallback(() => owner.current === selection &&
    matchesSelection(api, selection.vaultPath, selection.native), [selection]);

  const discard = useCallback((paths?: Set<string>) => {
    if (paths) {
      for (const path of paths) {
        requests.current.delete(path);
        contentCache.current.release(path);
      }
    } else {
      requests.current.clear();
      contentCache.current.clear();
      previousPath.current = null;
      emptyStore.current = false;
    }
    const remove = (prev: Record<string, EnrichedSuggestion[]>) => {
      if (!Object.keys(prev).some(path => !paths || paths.has(path))) return prev;
      return paths ? Object.fromEntries(Object.entries(prev).filter(([path]) => !paths.has(path))) : {};
    };
    setInlineSuggestionsByPath(remove);
    setNextStepSuggestionsByPath(remove);
  }, []);

  const syncGeneration = useCallback(() => {
    const next = getEmbeddingGeneration();
    if (generation.current !== next) {
      generation.current = next;
      discard();
    }
  }, [discard]);

  const ownsRequest = useCallback((notePath: string, request: SuggestionRequest) =>
    ownsSelection() && generation.current === getEmbeddingGeneration() &&
    visible.current.has(notePath) && requests.current.get(notePath) === request, [ownsSelection]);

  const computeSuggestions = useCallback(async (notePath: string, request: SuggestionRequest) => {
    const { inputs } = request;
    const current = () => ownsRequest(notePath, request);
    countEmbeddingMetric("suggestionRefreshes");
    const refreshStart = performance.now();
    try {
      // Disk restoration fills the map incrementally. Even a visible source
      // can precede its candidates, with no update event when loading ends.
      const store = await loadStoreAsync();
      if (!current() || !store.entries.size) return;
      emptyStore.current = false;
      // Generation stage: filter out low-similarity candidates
      const raw = findSimilar(store, notePath, 0.35, 30);
      const weighted = applyHistoryWeighting(notePath, raw);
      const basic = weighted.map((s: any) => ({
        ...s,
        title: s.path.split("/").pop()?.replace(/\.md$/, "") || s.path,
      }));

      for (const item of basic) inputs.add(item.path);
      // Missing notes are omitted. Each consumer checks its own ownership
      // after settlement, including when another pane initiated the read.
      const read = async (path: string) => {
        const input = await contentCache.current
          .read(path, notePath, current, () => api.readFile(path))
          .catch(error => {
            // A joined timer still owns one attempt. Don't publish a partial
            // result first. An ordinary attempt keeps the missing-file fallback.
            if (request.timerJoined) throw error;
            return undefined;
          });
        // Joining must not extend an input's original expiry or suppress a retry.
        request.shareUntil = Math.min(request.shareUntil, input?.expiresAt ?? -Infinity);
        return input?.text;
      };

      const sourceContent = await read(notePath) ?? "";
      if (!current()) return;
      const noteContents = new Map<string, string>();
      for (const item of basic) {
        const content = await read(item.path);
        if (!current()) return;
        if (content !== undefined) noteContents.set(item.path, content);
      }

      const history = loadSuggestionHistory();
      const accepted = history
        .filter(
          (record: any) =>
            record.sourcePath === notePath &&
            record.action === "accepted",
        )
        .sort((a: any, b: any) => b.timestamp - a.timestamp)
        .slice(0, 16);

      const acceptedConceptWeights = new Map<string, number>();
      if (accepted.length > 0) {
        const now = Date.now();
        for (const record of accepted) {
          const ageDays = Math.max(0, (now - record.timestamp) / (24 * 60 * 60 * 1000));
          const recencyWeight = Math.max(0.35, 1 - ageDays / 21);
          const targetName = record.targetPath
            .split("/")
            .pop()
            ?.replace(/\.md$/, "")
            .toLowerCase() || "";
          const tokens = targetName
            .replace(/[^a-z0-9\s]/g, " ")
            .split(/\s+/)
            .filter((token: string) => token.length > 2);
          for (const token of tokens) {
            acceptedConceptWeights.set(
              token,
              (acceptedConceptWeights.get(token) || 0) + recencyWeight,
            );
          }
        }
      }

      const sourceConcept = deriveCurrentConcept(sourceContent);
      const transitionMap = loadTransitionMap();

      // Candidate generation with strict quality filter.
      const enriched = enrichSuggestions(sourceContent, basic, noteContents)
        .map((suggestion: any) => {
          const candidateTokens = `${suggestion.title} ${suggestion.sharedConcepts.join(" ")}`
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, " ")
            .split(/\s+/)
            .filter((token: string) => token.length > 2);

          let trajectoryBoost = 0;
          if (acceptedConceptWeights.size > 0) {
            const tokenSet = new Set(candidateTokens);
            let overlapScore = 0;
            tokenSet.forEach((token) => {
              overlapScore += acceptedConceptWeights.get(token) || 0;
            });
            trajectoryBoost = Math.min(0.12, overlapScore * 0.028);
          }

          const transitionBoost = sourceConcept
            ? getTransitionBoost(sourceConcept, candidateTokens)
            : 0;
          const totalBoost = trajectoryBoost + transitionBoost;
          if (totalBoost <= 0) return suggestion;

          return {
            ...suggestion,
            similarity: Math.max(0, Math.min(1, suggestion.similarity + totalBoost)),
          };
        })
        .filter((suggestion: any) => suggestion.similarity >= 0.38 && (suggestion.sharedConcepts.length > 0 || suggestion.similarity >= 0.5))
        .sort((a: any, b: any) => b.similarity - a.similarity)
        .slice(0, 24);

      const sessionIntentTokens = [...acceptedConceptWeights.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([token]) => token);

      const clusterContextTokens = new Set<string>();
      enriched
        .filter((item: any) => item.group === "strong")
        .slice(0, 6)
        .forEach((item: any) => {
          item.sharedConcepts.forEach((concept: string) => {
            extractConceptTokens(concept, 4).forEach((token) => {
              clusterContextTokens.add(token);
            });
          });
        });

      const nextSteps = enriched
        .map((suggestion: any) => {
          // Strict relevance check: candidate MUST be genuinely connected to the current note
          const isRelevantToCurrentNote =
            suggestion.sharedConcepts.length > 0 || suggestion.similarity >= 0.42;
          if (!isRelevantToCurrentNote) return null;

          const candidateTokens = extractConceptTokens(
            `${suggestion.title} ${suggestion.sharedConcepts.join(" ")}`,
            10,
          );
          if (candidateTokens.length === 0) return null;

          const intentOverlap = candidateTokens.reduce(
            (sum, token) => sum + (acceptedConceptWeights.get(token) || 0),
            0,
          );

          const transitionLikelihood = sourceConcept
            ? getTransitionLikelihood(transitionMap, sourceConcept, candidateTokens)
            : 0;

          const clusterOverlap =
            candidateTokens.filter((token) => clusterContextTokens.has(token)).length /
            Math.max(1, candidateTokens.length);

          const sessionIntentOverlap =
            sessionIntentTokens.length > 0
              ? candidateTokens.filter((token) => sessionIntentTokens.includes(token)).length /
                sessionIntentTokens.length
              : 0;

          const guidanceScore =
            suggestion.similarity * 0.34 +
            Math.min(0.28, intentOverlap * 0.06) +
            Math.min(0.24, transitionLikelihood * 0.8) +
            clusterOverlap * 0.12 +
            sessionIntentOverlap * 0.1;

          const primaryHint = suggestion.sharedConcepts[0] || suggestion.title;
          const guidanceReason =
            transitionLikelihood > 0.02
              ? `Likely next direction based on recent flow toward ${primaryHint}`
              : `Builds your current trajectory around ${primaryHint}`;

          return {
            ...suggestion,
            similarity: Math.min(1, Math.max(suggestion.similarity, guidanceScore)),
            reason: guidanceReason,
          };
        })
        .filter((item: any): item is EnrichedSuggestion => Boolean(item))
        .sort((a: any, b: any) => b.similarity - a.similarity)
        .filter(
          (candidate: any, index: number, list: any[]) =>
            list.findIndex(
              (item: any) =>
                item.path === candidate.path ||
                item.title.toLowerCase().trim() === candidate.title.toLowerCase().trim(),
            ) === index,
        )
        .slice(0, 4);

      if (!current()) return;
      request.published = true;
      setInlineSuggestionsByPath((prev) => Object.fromEntries([...Object.entries(prev).filter(([path]) => path !== notePath).slice(-47), [notePath, enriched]]));
      setNextStepSuggestionsByPath((prev) => Object.fromEntries([...Object.entries(prev).filter(([path]) => path !== notePath).slice(-47), [notePath, nextSteps]]));
    } catch {
      request.failed = true;
    } finally {
      recordEmbeddingMetric("suggestionRefreshMs", performance.now() - refreshStart);
    }
  }, [ownsRequest]);

  const refreshInlineSuggestions = useCallback(async (notePath: string, fromTimer = false) => {
    if (!ownsSelection() || !visible.current.has(notePath)) return;
    syncGeneration();
    // Even a repeated demand must notice a store that just became empty.
    try {
      if (!loadStore().entries.size && !emptyStore.current) {
        discard();
        emptyStore.current = true;
      }
    } catch { return; }
    const previous = requests.current.get(notePath);
    if (previous && Date.now() <= previous.shareUntil) {
      if (previous.pending) {
        if (fromTimer) previous.timerJoined = true;
        return previous.pending;
      }
      // A focus change can satisfy a queued invalidation before its timer.
      // Explicit demand after settlement must still be allowed to rescan.
      if (fromTimer && previous.published) return;
    }

    const request: SuggestionRequest = { inputs: new Set([notePath]), shareUntil: Infinity };
    requests.current.set(notePath, request);
    request.pending = computeSuggestions(notePath, request);
    try {
      await request.pending;
    } finally {
      request.pending = undefined;
      if (requests.current.get(notePath) === request) contentCache.current.release(notePath);
    }
  }, [ownsSelection, syncGeneration, discard, computeSuggestions]);

  const refreshInlineAnnotation = useCallback((notePath: string) => {
    const cached = getCachedAnnotation(notePath);
    setInlineAnnotationByPath(prev => ({ ...prev, [notePath]: cached }));
  }, []);

  useLayoutEffect(() => {
    const matches = () => !!selection.vaultPath && matchesSelection(api, selection.vaultPath, selection.native);
    owner.current = matches() ? selection : null;
    discard();
    const scheduled = new Set<string>();
    const flush = async (path: string) => {
      const previous = requests.current.get(path);
      await refreshInlineSuggestions(path, true);
      // Retry only a failed join. A newer queued invalidation keeps its own
      // deadline, and a fresh attempt cannot recursively trigger this flush.
      if (previous?.timerJoined && previous.failed && !scheduled.has(path) && ownsRequest(path, previous)) {
        await refreshInlineSuggestions(path);
      }
    };
    const refresh = createSuggestionRefresh(() => {
      for (const path of scheduled) void flush(path);
      scheduled.clear();
    });
    const suspend = () => {
      owner.current = null;
      refresh.cancel();
      scheduled.clear();
      discard();
    };
    const confirm = () => {
      if (matches()) setConfirmation(value => value + 1);
    };
    const invalidate = (event: Event) => {
      if (!ownsSelection()) return;
      syncGeneration();
      const detail = (event as CustomEvent<{ path?: string; paths?: string[] }>).detail;
      const changed = detail?.paths ?? (detail?.path ? [detail.path] : []);
      // File events have no originating selection. Never import their text
      // into a different lifetime. Read the current committed bytes on retry.
      for (const path of changed) contentCache.current.delete(path);
      const affected = new Set<string>();
      for (const path of visible.current) {
        const request = requests.current.get(path);
        // An embedding outside the previous inputs can now enter the ranking.
        if (request && event.type === "openonyx:embedding-updated") request.shareUntil = -Infinity;
        if (changed.some(input => input === path || request?.inputs.has(input))) affected.add(path);
        if (event.type === "openonyx:embedding-updated" || affected.has(path)) scheduled.add(path);
      }
      if (affected.size) discard(affected);
      if (scheduled.size) refresh.schedule();
    };
    window.addEventListener("openonyx:vault-changing", suspend);
    window.addEventListener("openonyx:vault-confirmed", confirm);
    window.addEventListener("openonyx:embedding-updated", invalidate);
    window.addEventListener("openonyx:file-written", invalidate);
    return () => {
      owner.current = null;
      refresh.cancel();
      requests.current.clear();
      contentCache.current.clear();
      previousPath.current = null;
      window.removeEventListener("openonyx:vault-changing", suspend);
      window.removeEventListener("openonyx:vault-confirmed", confirm);
      window.removeEventListener("openonyx:embedding-updated", invalidate);
      window.removeEventListener("openonyx:file-written", invalidate);
    };
  }, [selection, ownsSelection, ownsRequest, discard, syncGeneration, refreshInlineSuggestions]);

  useLayoutEffect(() => {
    const next = new Set<string>(JSON.parse(visibleKey));
    const removed = new Set([...visible.current].filter(path => !next.has(path)));
    visible.current = next;
    if (removed.size) discard(removed);
  }, [visibleKey, discard]);

  useEffect(() => {
    if (!ownsSelection()) return;
    // App resets the embedding store in an earlier passive effect.
    syncGeneration();
    const previous = previousPath.current;
    if (previous && previous !== activePath) {
      const shown = inlineSuggestionsByPath[previous];
      if (shown?.length) {
        recordIgnoredSuggestions(previous, shown.map(item => item.path));
        const request = requests.current.get(previous);
        if (request) request.shareUntil = -Infinity;
      }
    }
    for (const path of visible.current) {
      if (!requests.current.has(path) || (path === activePath && path !== previous)) {
        void refreshInlineSuggestions(path);
      }
    }
    previousPath.current = activePath;
  }, [activePath, visibleKey, storeGeneration, ownsSelection, syncGeneration, refreshInlineSuggestions]);

  useEffect(() => {
    const tab = tabs.find(t => t.id === activeTabId);
    if (tab?.path.endsWith(".md")) refreshInlineAnnotation(tab.path);
  }, [activeTabId, tabs, refreshInlineAnnotation]);

  const dismiss = useCallback((path: string, target: string) => {
    if (!ownsSelection()) return;
    const request = requests.current.get(path);
    if (request) request.shareUntil = -Infinity;
    setInlineSuggestionsByPath(prev => prev[path]
      ? { ...prev, [path]: prev[path].filter(item => item.path !== target) }
      : prev);
  }, [ownsSelection]);

  const handleInlineAccept = useCallback(
    async (targetPath: string, linkType: LinkType) => {
      const tab = tabs.find((t) => t.id === activeTabId);
      if (!tab) return;
      try {
        const content = (await api.readFile(tab.path)) || "";
        const targetName = targetPath.split("/").pop()?.replace(/\.md$/, "") || targetPath;
        const sourceConcept = deriveCurrentConcept(content);
        const acceptedSuggestion = inlineSuggestions.find((item) => item.path === targetPath);
        const targetConcept =
          extractConceptTokens(
            acceptedSuggestion
              ? `${acceptedSuggestion.title} ${acceptedSuggestion.sharedConcepts.join(" ")}`
              : targetName,
            1,
          )[0] || null;

        if (sourceConcept && targetConcept) {
          recordTransition(sourceConcept, targetConcept);
        }

        const linkText =
          linkType === "related"
            ? `[[${targetName}]]`
            : `[[${targetName}]] %%${linkType}%%`;
        const separator = content.endsWith("\n") ? "\n" : "\n\n";
        await api.writeFile(tab.path, content + separator + linkText + "\n");
        recordSuggestion({
          sourcePath: tab.path,
          targetPath,
          action: "accepted",
          timestamp: Date.now(),
        });

        dismiss(tab.path, targetPath);
        // Reload editor content
        const updated = (await api.readFile(tab.path)) || "";
        setCurrentContent(updated);
      } catch (err) {
        console.error("Failed to create link:", err);
      }
    },
    [activeTabId, inlineSuggestions, tabs, setCurrentContent, dismiss],
  );

  const handleInlineReject = useCallback(
    (targetPath: string) => {
      const tab = tabs.find((t) => t.id === activeTabId);
      if (!tab) return;
      recordSuggestion({
        sourcePath: tab.path,
        targetPath,
        action: "rejected",
        timestamp: Date.now(),
      });

      dismiss(tab.path, targetPath);
    },
    [activeTabId, tabs, dismiss],
  );

  const handleGenerateInsight = useCallback(async (path: string, tabId: string) => {
    if (!path || isCanvasFile(path)) return;

    setGeneratingInsightPaths((prev) => {
      const next = new Set(prev);
      next.add(path);
      return next;
    });

    try {
      let content = "";
      if (activeTabId === tabId) {
        content = currentContentRef.current;
      } else {
        content = await api.readFile(path);
      }

      const ann = await getAnnotation(path, content);
      if (ann) {
        setInlineAnnotationByPath((prev) => ({
          ...prev,
          [path]: ann,
        }));
      }
    } catch (err) {
      console.warn("[Insight] Generation failed:", err);
    } finally {
      setGeneratingInsightPaths((prev) => {
        const next = new Set(prev);
        next.delete(path);
        return next;
      });
    }
  }, [activeTabId, currentContentRef]);

  return {
    inlineSuggestions,
    nextStepSuggestions,
    inlineSuggestionsByPath,
    setInlineSuggestionsByPath,
    nextStepSuggestionsByPath,
    setNextStepSuggestionsByPath,
    inlineAnnotationByPath,
    setInlineAnnotationByPath,
    generatingInsightPaths,
    setGeneratingInsightPaths,
    showInlineInsightByTab,
    setShowInlineInsightByTab,
    refreshInlineSuggestions,
    refreshInlineAnnotation,
    handleInlineAccept,
    handleInlineReject,
    handleGenerateInsight,
  };
}
