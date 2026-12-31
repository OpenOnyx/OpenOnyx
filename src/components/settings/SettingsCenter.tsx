import React, { useState, useLayoutEffect, useRef } from "react";
import { Search, X } from "lucide-react";
import { findPreferences } from "./preferenceSearch";
import "./preferences.css";
import type { AppSettings } from "./SettingsPage";
import type { PluginRegistration, PluginSettingTabRegistration } from "../../types/plugin";
import type { Command as AppCommand } from "../../types";
import { FocusSettings } from "../focus/FocusSettings";
import { SettingsHome } from "./components/SettingsHome";
import { LiveTypographyStudio } from "./components/LiveTypographyStudio";
import { LiveThemeStudio } from "./components/LiveThemeStudio";
import { AIIntelligenceDashboard } from "./components/AIIntelligenceDashboard";
import { DatabaseInfrastructureView } from "./components/DatabaseInfrastructureView";
import { PluginLibraryHub } from "./components/PluginLibraryHub";
import { PreferenceCard, SegmentedControl, CustomToggle } from "./components/PreferenceCard";
import { CollaborationPanel } from "../spaces/CollaborationPanel";
import { PluginMarketplace } from "../plugins/PluginMarketplace";
import { authManager } from "../../lib/auth";
import { AuthModal } from "../modals/AuthModal";
import { version as APP_VERSION } from "../../../package.json";
import { DEFAULT_SETTINGS } from "../../types/settings";
import { openFilesCommand, quickSwitcherCommand } from "../../keybindings/fileCommands";
import { getAPI } from "../../utils/api";
import { buildVaultHealthReport, type VaultHealthReport } from "../../utils/vaultHealth";

export type StudioTab =
  | "home"
  | "workspace"
  | "editor"
  | "focus"
  | "appearance"
  | "ai"
  | "sync"
  | "extensions"
  | "system"
  | "hotkeys"
  | "collaboration";

interface SettingsCenterProps {
  settings: AppSettings;
  onSettingsChange: (settings: AppSettings) => void;
  onClose: () => void;
  commands?: AppCommand[];
  plugins?: PluginRegistration[];
  pluginSettingTabs?: PluginSettingTabRegistration[];
  onEnablePlugin?: (pluginId: string) => Promise<void>;
  onDisablePlugin?: (pluginId: string) => Promise<void>;
  onRefreshPlugins?: () => Promise<void>;
  onReloadPlugin?: (pluginId: string) => Promise<void>;
  onUninstallPlugin?: (pluginId: string) => Promise<boolean>;
  onInstallPlugin?: (repo: string, pluginId: string, version?: string) => Promise<boolean>;
  vaultPath?: string;
  onVaultReconstructed?: (path: string) => void;
  initialTab?: StudioTab;
}

const STUDIOS = [
  { id: "home" as const, label: "Settings Home", desc: "Quick tweaks, favorites & search" },
  { id: "workspace" as const, label: "Workspace", desc: "Default folders, views & file rules" },
  { id: "editor" as const, label: "Editor", desc: "Typography, [[Wikilinks]] & line width" },
  { id: "focus" as const, label: "Focus mode", desc: "Writing sessions and timers" },
  { id: "appearance" as const, label: "Appearance", desc: "Themes, font scale & zoom" },
  { id: "ai" as const, label: "AI", desc: "Providers, models & note indexer" },
  { id: "sync" as const, label: "Sync", desc: "Cloud database & storage connection" },
  { id: "extensions" as const, label: "Extensions", desc: "Community plugins & core suite" },
  { id: "system" as const, label: "System", desc: "Updates, accounts & factory reset" },
];

export function SettingsCenter({
  settings,
  onSettingsChange,
  onClose,
  commands = [],
  plugins = [],
  pluginSettingTabs = [],
  onEnablePlugin,
  onDisablePlugin,
  onRefreshPlugins,
  onReloadPlugin,
  onUninstallPlugin,
  onInstallPlugin,
  vaultPath,
  onVaultReconstructed,
  initialTab = "home",
}: SettingsCenterProps) {
  const [activeTab, setActiveTab] = useState<StudioTab>(initialTab);
  const [searchQuery, setSearchQuery] = useState("");
  const [isBrowsingPlugins, setIsBrowsingPlugins] = useState(false);
  const [currentUser] = useState(authManager.getUser());
  const [vaultHealthReport, setVaultHealthReport] = useState<VaultHealthReport | null>(null);
  const [isScanningVaultHealth, setIsScanningVaultHealth] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<"login" | "signup">("login");

  const mainRef = useRef<HTMLElement>(null);
  const [target, setTarget] = useState<{ label: string } | null>(null);
  const results = searchQuery.trim() ? findPreferences(searchQuery, settings.coreQuickSwitcher !== false) : [];
  const navigate = (tab: StudioTab, label = "") => {
    setActiveTab(tab);
    setSearchQuery("");
    setTarget({ label });
  };
  useLayoutEffect(() => {
    const main = mainRef.current;
    if (!main || !target) return;
    const headings = main.querySelectorAll<HTMLElement>("h2, h3, h4, label, .settings-sample");
    const match = Array.from(headings).find(el => el.textContent === target.label);
    const row = match?.closest<HTMLElement>(".preference-row") || match;
    if (row) {
      row.tabIndex = -1;
      row.focus({ preventScroll: true });
      row.scrollIntoView?.({ block: "center" });
    } else {
      main.scrollTop = 0;
      main.focus({ preventScroll: true });
    }
  }, [target]);

  const updateSetting = <K extends keyof AppSettings>(
    keyOrUpdates: K | Partial<AppSettings>,
    value?: AppSettings[K],
  ) => {
    if (typeof keyOrUpdates === "object" && keyOrUpdates !== null) {
      onSettingsChange({ ...settings, ...keyOrUpdates });
    } else {
      onSettingsChange({ ...settings, [keyOrUpdates as K]: value });
    }
  };

  const handleScanVaultHealth = async () => {
    setIsScanningVaultHealth(true);
    try {
      const api = getAPI();
      const tree = await api.getFileTree();
      const report = await buildVaultHealthReport(tree, (path) => api.readFile(path));
      setVaultHealthReport(report);
    } finally {
      setIsScanningVaultHealth(false);
    }
  };

  const handleSearchChange = (query: string) => {
    setSearchQuery(query);
    const term = query.trim().toLowerCase();
    if (term === "keyboard shortcuts" || (settings.coreQuickSwitcher !== false && term === "quick switcher")) {
      setActiveTab("hotkeys");
    }
  };
  const currentStudio = STUDIOS.find(s => s.id === activeTab);

  return (
    <div className="motion-dialog-backdrop fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
      <div className="motion-dialog preferences relative flex h-[min(95vh,920px)] w-[min(98vw,1360px)] overflow-hidden rounded-xl border border-[var(--border-medium)] bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-xl">
        
        {/* Plugin Marketplace Overlay Mode */}
        {isBrowsingPlugins ? (
          <PluginMarketplace
            onClose={() => setIsBrowsingPlugins(false)}
            onInstall={onInstallPlugin || (async () => false)}
            installedPluginIds={plugins.map((p) => p.manifest.id)}
          />
        ) : (
          <>
            {/* Left Sidebar Navigation */}
            <aside className="w-[240px] shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-secondary)] flex flex-col">
              <div className="preferences-heading">
                <h1>Settings</h1>
                <div className="preference-search">
                  <Search size={15} aria-hidden />
                  <input aria-label="Search settings" placeholder="Search settings..." value={searchQuery}
                    onChange={event => handleSearchChange(event.target.value)}
                    onKeyDown={event => {
                      if (event.nativeEvent.isComposing) return;
                      if (event.key === "Escape" && searchQuery) {
                        event.preventDefault();
                        event.stopPropagation();
                        setSearchQuery("");
                      }
                      if (event.key === "Enter" && results.length) {
                        event.preventDefault();
                        navigate(results[0][0], results[0][1]);
                      }
                      if (event.key === "ArrowDown" && results.length) {
                        event.preventDefault();
                        event.currentTarget.closest("aside")?.querySelector<HTMLButtonElement>(".preference-results button")?.focus();
                      }
                    }} />
                  {searchQuery && <button type="button" aria-label="Clear settings search"
                    onClick={event => {
                      event.currentTarget.parentElement?.querySelector("input")?.focus();
                      setSearchQuery("");
                    }}><X size={14}/></button>}
                </div>
              </div>
              {searchQuery.trim() ? <div className="preference-results">
                <span role="status">{results.length ? results.length + (results.length === 1 ? " match" : " matches") : "No matching settings"}</span>
                {results.map(([tab, label]) => (
                  <button key={label} type="button" onClick={() => navigate(tab, label)}>
                    {label}
                    <small>{STUDIOS.find(item => item.id === tab)?.label ?? (tab === "hotkeys" ? "Shortcuts" : "Cloud workspaces")}</small>
                  </button>
                ))}
              </div> : <div className="preference-sections">
                {[...STUDIOS, { id: "hotkeys" as const, label: "Shortcuts Registry" },
                  { id: "collaboration" as const, label: "Cloud Workspaces" }].map(studio => (
                  <button type="button" key={studio.id} data-tab-id={studio.id}
                    aria-current={activeTab === studio.id ? "page" : undefined}
                    onClick={() => navigate(studio.id)}>
                    {studio.label}
                  </button>
                ))}
              </div>}

              {/* Sidebar Footer */}
              <div className="p-3 border-t border-[var(--border-subtle)] text-[10px] font-mono text-[var(--text-muted)] text-center">
                OpenOnyx v{APP_VERSION}
              </div>
            </aside>

            {/* Right Pane */}
            <div className="flex-1 flex flex-col overflow-hidden bg-[var(--bg-primary)]">
              {/* Content Header Bar */}
              <div className="h-14 shrink-0 flex items-center justify-between px-6 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)]">
                <div className="preferences-title">
                  {activeTab === "hotkeys" ? "Shortcuts Registry" : currentStudio?.label || "Cloud Workspaces"}
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-md border border-[var(--border-medium)] bg-[var(--bg-primary)] px-3 py-1 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
                >
                  Done
                </button>
              </div>

              {/* Scrollable Content Body */}
              <main ref={mainRef} tabIndex={-1} className="flex-1 overflow-y-auto p-6 bg-[var(--bg-primary)]">
                <div className="mx-auto max-w-[1020px]">
                  
                  {/* 0. Settings Home */}
                  {activeTab === "home" && (
                    <SettingsHome
                      settings={settings}
                      onUpdateSetting={updateSetting}
                      onNavigate={(cat) => navigate(cat as StudioTab)}
                    />
                  )}

                  {/* 1. Workspace */}
                  {activeTab === "workspace" && (
                    <div className="flex flex-col gap-6">
                      <div className="border-b border-[var(--border-subtle)] pb-4">
                        <h2 className="text-base font-bold tracking-tight text-[var(--text-primary)]">
                          Workspace
                        </h2>
                        <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                          Configure default note placement, launch behavior, tabs, and file trash rules.
                        </p>
                      </div>

                      <div className="flex flex-col">
                        <div className="mb-6 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4">
                          <div className="flex items-center justify-between gap-4">
                            <div className="min-w-0">
                              <h3 className="text-[13px] font-bold text-[var(--text-primary)]">Vault Health Report</h3>
                              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                                Scan for broken links, duplicate titles, empty notes, large notes, and unreferenced attachments.
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={handleScanVaultHealth}
                              disabled={isScanningVaultHealth || !vaultPath}
                              className="h-8 shrink-0 rounded-md bg-[var(--text-primary)] px-3 text-xs font-bold text-[var(--bg-primary)] hover:opacity-90 disabled:opacity-60"
                            >
                              {isScanningVaultHealth ? "Scanning..." : "Scan Vault"}
                            </button>
                          </div>

                          {vaultHealthReport && (
                            <div className="mt-4">
                              <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                                {[
                                  ["Notes", vaultHealthReport.noteCount],
                                  ["Broken links", vaultHealthReport.brokenLinkCount],
                                  ["Duplicate titles", vaultHealthReport.duplicateTitleCount],
                                  ["Unused media", vaultHealthReport.orphanAttachmentCount],
                                ].map(([label, value]) => (
                                  <div key={label} className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3 py-2">
                                    <div className="text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">{label}</div>
                                    <div className="mt-0.5 text-sm font-bold text-[var(--text-primary)]">{value}</div>
                                  </div>
                                ))}
                              </div>

                              <div className="mt-3 max-h-64 overflow-y-auto rounded-md border border-[var(--border-subtle)]">
                                {vaultHealthReport.issues.length === 0 ? (
                                  <div className="bg-[var(--bg-primary)] px-3 py-3 text-[12px] text-[var(--text-secondary)]">No vault health issues found.</div>
                                ) : (
                                  vaultHealthReport.issues.slice(0, 50).map((issue) => (
                                    <button
                                      key={issue.id}
                                      type="button"
                                      className="flex w-full items-start gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3 py-2 text-left last:border-b-0 hover:bg-[var(--bg-hover)] disabled:cursor-default"
                                      onClick={() => issue.path && getAPI().writeClipboardText(issue.path)}
                                      title={issue.path ? "Copy path" : issue.detail}
                                      disabled={!issue.path}
                                    >
                                      <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                                        issue.severity === "danger" ? "bg-red-500" :
                                        issue.severity === "warning" ? "bg-yellow-500" :
                                        "bg-[var(--text-muted)]"
                                      }`} />
                                      <span className="min-w-0 flex-1">
                                        <span className="block text-[12px] font-semibold text-[var(--text-primary)]">{issue.title}</span>
                                        <span className="block truncate text-[11px] text-[var(--text-muted)]">{issue.path ? `${issue.path}: ` : ""}{issue.detail}</span>
                                      </span>
                                    </button>
                                  ))
                                )}
                              </div>
                            </div>
                          )}
                        </div>

                        <PreferenceCard
                          title="Startup Document Location"
                          description="File behavior when launching OpenOnyx."
                        >
                          <SegmentedControl
                            value={settings.defaultFileToOpen}
                            onChange={(v) => updateSetting("defaultFileToOpen", v as AppSettings["defaultFileToOpen"])}
                            options={[
                              { value: "last-opened", label: "Last Opened" },
                              { value: "new-tab", label: "New Tab" },
                            ]}
                          />
                        </PreferenceCard>

                        <PreferenceCard
                          title="Default New Note Path"
                          description="Target folder for freshly generated notes."
                        >
                          <SegmentedControl
                            value={settings.defaultNoteLocation}
                            onChange={(v) => updateSetting("defaultNoteLocation", v as AppSettings["defaultNoteLocation"])}
                            options={[
                              { value: "vault", label: "Vault Root" },
                              { value: "same-folder", label: "Active Folder" },
                            ]}
                          />
                        </PreferenceCard>

                        <PreferenceCard
                          title="Auto-Focus New Tabs"
                          description="Automatically switch to newly created tab links."
                        >
                          <CustomToggle
                            checked={settings.alwaysFocusNewTabs}
                            onChange={(v) => updateSetting("alwaysFocusNewTabs", v)}
                          />
                        </PreferenceCard>

                        <PreferenceCard
                          title="Auto-Update Internal Links"
                          description="Dynamically adjust links when files are renamed."
                        >
                          <CustomToggle
                            checked={settings.autoUpdateInternalLinks}
                            onChange={(v) => updateSetting("autoUpdateInternalLinks", v)}
                          />
                        </PreferenceCard>

                        <PreferenceCard
                          title="File Trash Disposal"
                          description="Target behavior when deleting notes or media."
                        >
                          <SegmentedControl
                            value={settings.deletedFilesMode}
                            onChange={(v) => updateSetting("deletedFilesMode", v as AppSettings["deletedFilesMode"])}
                            options={[
                              { value: "system-trash", label: "System Trash" },
                              { value: "app-trash", label: "App Trash" },
                              { value: "permanent", label: "Permanent" },
                            ]}
                          />
                        </PreferenceCard>

                        <PreferenceCard
                          title="Delete File Confirmation"
                          description="Show prompt before permanently removing files."
                        >
                          <CustomToggle
                            checked={settings.confirmBeforeDelete}
                            onChange={(v) => updateSetting("confirmBeforeDelete", v)}
                          />
                        </PreferenceCard>
                      </div>
                    </div>
                  )}

                  {/* 2. Editor */}
                  {activeTab === "editor" && (
                    <LiveTypographyStudio settings={settings} onUpdateSetting={updateSetting} />
                  )}

                  {activeTab === "focus" && (
                    <FocusSettings value={settings.focusTimer} onChange={next => updateSetting("focusTimer", next)} />
                  )}

                  {/* 3. Appearance */}
                  {activeTab === "appearance" && (
                    <LiveThemeStudio settings={settings} onUpdateSetting={updateSetting} />
                  )}

                  {/* 4. AI */}
                  {activeTab === "ai" && <AIIntelligenceDashboard />}

                  {/* 5. Sync */}
                  {activeTab === "sync" && <DatabaseInfrastructureView />}

                  {/* 6. Extensions */}
                  {activeTab === "extensions" && (
                    <PluginLibraryHub
                      settings={settings}
                      plugins={plugins}
                      pluginSettingTabs={pluginSettingTabs}
                      onUpdateSetting={updateSetting}
                      onEnablePlugin={onEnablePlugin}
                      onDisablePlugin={onDisablePlugin}
                      onRefreshPlugins={onRefreshPlugins}
                      onReloadPlugin={onReloadPlugin}
                      onUninstallPlugin={onUninstallPlugin}
                      onInstallPlugin={onInstallPlugin}
                      onBrowsePlugins={() => setIsBrowsingPlugins(true)}
                    />
                  )}

                  {/* 7. System */}
                  {activeTab === "system" && (
                    <div className="flex flex-col gap-6">
                      <div className="border-b border-[var(--border-subtle)] pb-4">
                        <h2 className="text-base font-bold tracking-tight text-[var(--text-primary)]">
                          System
                        </h2>
                        <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                          Version details, account authentication, update checker, and factory reset.
                        </p>
                      </div>

                      {/* App Version Info (Flat) */}
                      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5 text-center flex flex-col items-center justify-center gap-3">
                        <h3 className="text-base font-bold text-[var(--text-primary)]">OpenOnyx</h3>
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-[var(--bg-tertiary)] px-2 py-0.5 text-[10px] font-mono font-semibold text-[var(--text-secondary)] border border-[var(--border-subtle)]">
                            v{APP_VERSION}
                          </span>
                          <span className="rounded bg-[var(--bg-tertiary)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)] border border-[var(--border-subtle)]">
                            Local-First
                          </span>
                        </div>
                        <p className="max-w-md text-[11px] text-[var(--text-muted)]">
                          An open-source knowledge workspace for local-first notes, infinite canvas boards, neural RAG indexing, and spatial graph networks.
                        </p>
                      </div>

                      {/* Account Controls */}
                      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4 flex flex-col gap-3">
                        <h4 className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-primary)]">
                          User Account & Sync Identity
                        </h4>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          {currentUser
                            ? `Authenticated as ${currentUser.email}.`
                            : "Authenticate to enable cloud space sync and multi-user collaboration."}
                        </p>
                        {currentUser ? (
                          <button
                            type="button"
                            onClick={() => void authManager.signOut()}
                            className="h-8 rounded border border-[var(--border-medium)] bg-[var(--bg-tertiary)] px-3 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] self-start"
                          >
                            Sign Out
                          </button>
                        ) : (
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => { setAuthModalMode("login"); setShowAuthModal(true); }}
                              className="h-8 rounded bg-[var(--text-primary)] px-3 text-[11px] font-bold text-[var(--bg-primary)] hover:opacity-90"
                            >
                              Log In
                            </button>
                            <button
                              type="button"
                              onClick={() => { setAuthModalMode("signup"); setShowAuthModal(true); }}
                              className="h-8 rounded border border-[var(--border-medium)] bg-[var(--bg-tertiary)] px-3 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                            >
                              Sign Up
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Factory Reset */}
                      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4 flex items-center justify-between gap-4">
                        <div>
                          <h4 className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-primary)]">Reset Preferences</h4>
                          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                            Restores all visual styles and editor options to default values.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => onSettingsChange(DEFAULT_SETTINGS)}
                          className="h-8 rounded border border-[var(--border-medium)] bg-[var(--bg-tertiary)] px-3 text-[11px] font-bold text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          Reset Defaults
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 8. Shortcuts Registry */}
                  {activeTab === "hotkeys" && (
                    <div className="flex flex-col gap-6">
                      <div className="border-b border-[var(--border-subtle)] pb-4">
                        <h2 className="text-base font-bold tracking-tight text-[var(--text-primary)]">
                          Shortcuts Registry
                        </h2>
                        <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                          View global shortcuts and command palette keybindings.
                        </p>
                      </div>

                      <div className="flex flex-col">
                        {commands.length > 0
                          ? commands.map((cmd) => (
                              <PreferenceCard key={cmd.id} title={cmd.label}>
                                <kbd className="rounded bg-[var(--bg-tertiary)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-secondary)] border border-[var(--border-subtle)]">
                                  {cmd.shortcut || "Unbound"}
                                </kbd>
                              </PreferenceCard>
                            ))
                          : [
                              { label: "Create new note", shortcut: "Ctrl+N" },
                              { label: "Save active note", shortcut: "Ctrl+S" },
                              { label: "Find in active note", shortcut: "Ctrl+F" },
                              { label: "Search vault notes", shortcut: "Ctrl+Shift+F" },
                              { label: "Open Command Palette", shortcut: "Ctrl+P" },
                              openFilesCommand,
                              ...(settings.coreQuickSwitcher !== false ? [quickSwitcherCommand] : []),
                            ].map((cmd, idx) => (
                              <PreferenceCard key={idx} title={cmd.label}>
                                <kbd className="rounded bg-[var(--bg-tertiary)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-secondary)] border border-[var(--border-subtle)]">
                                  {cmd.shortcut}
                                </kbd>
                              </PreferenceCard>
                            ))}
                      </div>
                    </div>
                  )}

                  {/* 9. Collaboration */}
                  {activeTab === "collaboration" && (
                    <CollaborationPanel
                      vaultPath={vaultPath || null}
                      isSettingsMode={true}
                      onVaultReconstructed={onVaultReconstructed}
                      onGoToAccount={() => setActiveTab("system")}
                    />
                  )}
                </div>
              </main>
            </div>
          </>
        )}
      </div>

      {showAuthModal && (
        <AuthModal
          initialMode={authModalMode}
          onClose={() => setShowAuthModal(false)}
          onSuccess={() => setShowAuthModal(false)}
        />
      )}
    </div>
  );
}
