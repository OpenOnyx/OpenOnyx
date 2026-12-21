import React, { useEffect, useState } from "react";
import {
  AI_PROVIDER_PRESETS,
  DEFAULT_MODEL_ID,
  discoverOllamaModels,
  getBaseUrl,
  getModelsForProvider,
  loadSettings,
  loadSettingsAsync,
  saveSettings,
  type AISettings,
  type AIModel,
} from "../../../utils/ai-settings";
import { isModelLoaded, loadStore } from "../../../utils/embeddings";
import { PreferenceCard } from "./PreferenceCard";

export function AIIntelligenceDashboard() {
  const [aiSettings, setAiSettings] = useState<AISettings>(() => loadSettings());
  const [store] = useState(() => loadStore());
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [ollamaModels, setOllamaModels] = useState<AIModel[]>([]);
  const [ollamaError, setOllamaError] = useState("");
  const [refreshModels, setRefreshModels] = useState(0);
  const indexedCount = store.entries.size;

  const models = aiSettings.provider === "ollama" ? ollamaModels : getModelsForProvider(aiSettings.provider);
  const matchedModel = models.find((m) => m.id === aiSettings.modelId);
  const isCustomModel = !matchedModel && (aiSettings.provider === "openrouter" || aiSettings.provider === "ollama");
  const customModelValue = aiSettings.provider === "ollama" ? aiSettings.modelId : isCustomModel ? aiSettings.modelId : aiSettings.customModelId || "";

  useEffect(() => {
    let cancelled = false;
    void loadSettingsAsync().then((settings) => { if (!cancelled) setAiSettings(settings); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (aiSettings.provider !== "ollama") return;
    let cancelled = false;
    const baseUrl = getBaseUrl({ ...aiSettings, supportsGrounding: false });
    const timer = window.setTimeout(() => {
      void discoverOllamaModels(baseUrl).then((available) => {
        if (cancelled) return;
        setOllamaModels(available);
        setOllamaError("");
        if (!aiSettings.modelId && available[0]) {
          setAiSettings((current) => {
            if (current.provider !== "ollama" || current.modelId) return current;
            const next = { ...current, modelId: available[0].id };
            saveSettings(next);
            return next;
          });
        }
      }).catch((error: unknown) => {
        if (!cancelled) {
          setOllamaModels([]);
          setOllamaError(error instanceof Error ? error.message : "Could not reach Ollama.");
        }
      });
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [aiSettings.provider, aiSettings.customBaseUrl, refreshModels]);

  const updateAISettings = (patch: Partial<AISettings>) => {
    setAiSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  };

  const activeProvider = AI_PROVIDER_PRESETS.find((p) => p.id === aiSettings.provider) || AI_PROVIDER_PRESETS[0];

  return (
    <div className="flex flex-col gap-8">
      {/* Header */}
      <div className="border-b border-[var(--border-subtle)] pb-4">
        <h2 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
          AI & Models
        </h2>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          Configure artificial intelligence models for note summaries, search, and assistance.
        </p>
      </div>

      {/* Connection Overview */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5">
        <div className="flex items-center justify-between">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">Active Provider</span>
            <div className="mt-1 text-base font-bold text-[var(--text-primary)]">{activeProvider.label}</div>
          </div>
          <div className="text-right">
            <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">Status</span>
            <div className="mt-1 text-xs font-bold text-[var(--text-primary)]">
              {aiSettings.provider === "ollama"
                ? (ollamaError ? "Ollama unavailable" : aiSettings.modelId ? "Model selected" : ollamaModels.length ? "Local models ready" : "No model selected")
                : aiSettings.apiKey ? "Key saved" : "Key Needed"}
            </div>
          </div>
        </div>
      </div>

      {/* Provider Selector */}
      <div>
        <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
          Provider
        </h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {AI_PROVIDER_PRESETS.map((preset) => {
            const isSelected = aiSettings.provider === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  const nextKey = aiSettings.providerKeys?.[preset.id] || "";
                  const nextModels = getModelsForProvider(preset.id);
                  updateAISettings({
                    provider: preset.id,
                    apiKey: nextKey,
                    modelId: aiSettings.providerModelIds?.[preset.id] || nextModels[0]?.id || (preset.id === "ollama" ? "" : DEFAULT_MODEL_ID),
                    customBaseUrl: aiSettings.providerBaseUrls?.[preset.id] || "",
                    providerKeys: { ...aiSettings.providerKeys, [aiSettings.provider]: aiSettings.apiKey },
                    providerBaseUrls: { ...aiSettings.providerBaseUrls, [aiSettings.provider]: aiSettings.customBaseUrl },
                    providerModelIds: { ...aiSettings.providerModelIds, [aiSettings.provider]: aiSettings.modelId },
                  });
                }}
                className={`flex items-center justify-between rounded-xl border p-4 text-left transition-all duration-150 ${
                  isSelected
                    ? "border-[var(--text-primary)] bg-[var(--bg-elevated)] font-bold shadow-xs"
                    : "border-[var(--border-subtle)] bg-[var(--bg-secondary)] hover:border-[var(--border-medium)]"
                }`}
              >
                <div>
                  <div className="text-xs font-bold text-[var(--text-primary)]">{preset.label}</div>
                  <div className="mt-0.5 text-[11px] text-[var(--text-muted)] font-mono">{preset.baseUrl}</div>
                </div>
                {isSelected && (
                  <span className="rounded-md bg-[var(--bg-tertiary)] px-2 py-0.5 text-[10px] font-bold text-[var(--text-primary)] border border-[var(--border-subtle)]">
                    Active
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* API Key Credentials Card */}
      {aiSettings.provider === "ollama" ? (
        <PreferenceCard title="Ollama Server" description="Run Ollama locally, then select a downloaded model. No API key is required.">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="url"
              aria-label="Ollama API base URL"
              value={aiSettings.customBaseUrl || activeProvider.baseUrl}
              onChange={(event) => updateAISettings({ customBaseUrl: event.target.value })}
              placeholder={activeProvider.baseUrl}
              className="h-8 w-72 rounded-lg border border-[var(--border-medium)] bg-[var(--bg-tertiary)] px-3 text-xs font-mono text-[var(--text-primary)] outline-none"
            />
            <button type="button" onClick={() => setRefreshModels((value) => value + 1)} className="h-8 rounded-lg border border-[var(--border-medium)] px-3 text-xs font-bold text-[var(--text-primary)] hover:bg-[var(--bg-hover)]">
              Refresh models
            </button>
          </div>
          {ollamaError && <p className="mt-2 text-xs text-[var(--text-muted)]">Could not reach Ollama. Check that it is running and the server URL is correct.</p>}
          {!ollamaError && ollamaModels.length === 0 && <p className="mt-2 text-xs text-[var(--text-muted)]">No downloaded models found. Pull a model with Ollama, then refresh.</p>}
        </PreferenceCard>
      ) : <PreferenceCard
        title="API Key"
        description={
          <>
            Saved locally on your device.{" "}
            <a
              href={activeProvider.keyUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-[var(--text-primary)] underline"
            >
              Get {activeProvider.label} Key
            </a>
          </>
        }
      >
        <input
          type="password"
          value={aiSettings.apiKey}
          onChange={(e) => updateAISettings({ apiKey: e.target.value })}
          placeholder={activeProvider.keyPlaceholder}
          className="h-8 w-64 rounded-lg border border-[var(--border-medium)] bg-[var(--bg-tertiary)] px-3 text-xs font-mono text-[var(--text-primary)] outline-none"
        />
      </PreferenceCard>}

      {/* Available Models Grid */}
      <div>
        <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
          Models
        </h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {models.map((model) => {
            const isSelected = aiSettings.modelId === model.id;
            return (
              <div
                key={model.id}
                onClick={() => updateAISettings({ modelId: model.id })}
                className={`cursor-pointer rounded-xl border p-4 transition-all duration-150 ${
                  isSelected
                    ? "border-[var(--text-primary)] bg-[var(--bg-elevated)] shadow-xs"
                    : "border-[var(--border-subtle)] bg-[var(--bg-secondary)] hover:border-[var(--border-medium)]"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[var(--text-primary)]">{model.label}</span>
                  {isSelected ? (
                    <span className="rounded-md bg-[var(--text-primary)] px-2 py-0.5 text-[10px] font-bold text-[var(--bg-primary)]">
                      Active
                    </span>
                  ) : (
                    <span className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                      Select
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-[var(--text-muted)]">{model.description}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Custom OpenRouter Model */}
      {(aiSettings.provider === "openrouter" || aiSettings.provider === "ollama") && (
        <PreferenceCard
          title="Custom Model Identifier"
          description={aiSettings.provider === "ollama" ? "Enter a downloaded Ollama model name if it is not listed above." : "Use any OpenRouter model identifier (e.g. deepseek/deepseek-v4-flash:free)."}
        >
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={customModelValue}
              onChange={(e) => {
                const val = e.target.value;
                updateAISettings({ customModelId: val, modelId: isCustomModel ? val : aiSettings.modelId });
              }}
              placeholder={aiSettings.provider === "ollama" ? "e.g. llama3.2" : "e.g. deepseek/deepseek-v4-flash:free"}
              className="h-8 w-64 rounded-lg border border-[var(--border-medium)] bg-[var(--bg-tertiary)] px-3 text-xs font-mono text-[var(--text-primary)] outline-none"
            />
            <button
              type="button"
              onClick={() => customModelValue.trim() && updateAISettings({ modelId: customModelValue.trim() })}
              className="h-8 rounded-lg bg-[var(--bg-tertiary)] px-3 text-xs font-bold text-[var(--text-primary)] border border-[var(--border-medium)] hover:bg-[var(--bg-hover)]"
            >
              Select
            </button>
          </div>
        </PreferenceCard>
      )}

      {/* Expandable Advanced Options Accordion */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAdvanced((prev) => !prev)}
          className="flex w-full items-center justify-between p-4 text-left text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
        >
          <span>Advanced AI Settings</span>
          <span>{showAdvanced ? "▲ Hide" : "▼ Show"}</span>
        </button>

        {showAdvanced && (
          <div className="flex flex-col gap-4 border-t border-[var(--border-subtle)] p-5 text-xs text-[var(--text-muted)]">
            <div className="flex items-center justify-between">
              <span>Local Vector Indexer Status</span>
              <span className="font-mono font-bold text-[var(--text-primary)]">
                {isModelLoaded() ? "Active" : "Idle"}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Indexed Notes Count</span>
              <span className="font-mono font-bold text-[var(--text-primary)]">{indexedCount} notes</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
