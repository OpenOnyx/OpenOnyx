import React from "react";
import type { TaskContext } from "../../utils/vaultTasks";
const VaultTasks = React.lazy(() => import("../panels/VaultTasks").then(m => ({ default: m.VaultTasks })));
import { BacklinksPanel } from "../panels/BacklinksPanel";
import { OutgoingLinksPanel } from "../panels/OutgoingLinksPanel";
import { OutlinePane } from "../panels/OutlinePane";
import { UnlinkedMentionsPanel } from "../panels/UnlinkedMentionsPanel";
import { TagPane } from "../panels/TagPane";
import { parseFrontmatter } from "../../utils/frontmatter";
import { isNoteTool, type NoteTool } from "../../utils/noteTools";
import { getPluginScopeClass } from "../../lib/pluginStyles";
import type { Theme, FileEntry } from "../../types";
import { useLiveNoteContent } from "../../hooks/useLiveNoteContent";

const AIPage = React.lazy(() => import("../ai/AIPage").then(m => ({ default: m.AIPage })));

export type RightSidebarTabType = NoteTool | string;

function NoteProperties({ content }: { content: string }) {
  const { properties } = React.useMemo(() => parseFrontmatter(content), [content]);
  if (!properties.length) return <p className="note-tools-empty">Add YAML frontmatter at the top of this note to see its properties here.</p>;
  return <dl className="note-tools-properties" aria-label="Note properties">
    {properties.map(({ key, value }, i) => <div key={i}>
      <dt>{key}</dt>
      <dd>{Array.isArray(value) ? value.map((item, index) => <span key={index}>{item}</span>) : value || "—"}</dd>
    </div>)}
  </dl>;
}

interface PluginViewHostProps {
  view: { containerEl: HTMLElement; pluginId?: string };
}

function PluginViewHost({ view }: PluginViewHostProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const container = containerRef.current;
    if (!container || !view) return;

    // Clear previous content
    while (container.firstChild) {
      container.removeChild(container.firstChild);
    }

    // Apply plugin CSS scope class
    if (view.pluginId) {
      const scopeClass = getPluginScopeClass(view.pluginId);
      view.containerEl.classList.add(scopeClass);
    }

    // Mount the plugin's DOM element
    container.appendChild(view.containerEl);

    // Notify the view of resize so canvas-based plugins initialize properly
    const notifyResize = () => {
      (view as any).onResize?.();
    };
    const resizeTimer = setTimeout(notifyResize, 50);

    return () => {
      clearTimeout(resizeTimer);
      // Don't destroy the element on unmount — just detach it
      if (view.containerEl.parentNode === container) {
        container.removeChild(view.containerEl);
      }
    };
  }, [view]);

  return <div ref={containerRef} className="h-full w-full overflow-auto" />;
}

interface RightSidebarProps {
  tasks?: TaskContext;
  visible: boolean;
  vaultGeneration: number;
  nativeVaultGeneration?: number;
  selectionContext?: { text: string; path: string } | null;
  onClearSelectionContext?: () => void;
  activeTab: RightSidebarTabType;
  currentContent: string;
  allNoteNames: { name: string; path: string }[];
  handleLinkClick: (name: string, heading?: string) => void;
  backlinks: string[];
  openFile: (path: string, mode?: any) => void | Promise<void>;
  activeFilePath: string | null;
  activeFileName: string;
  showUnlinkedMentions?: boolean;
  width: number;
  vaultPath?: string | null;
  theme?: Theme;
  fileTree?: FileEntry[];
  onClose?: () => void;
  rightPluginViews?: Array<{
    viewType: string;
    displayText: string;
    icon: string;
    containerEl: HTMLElement;
    side: "left" | "right" | "main";
    pluginId?: string;
  }>;
  onClosePluginView?: (viewType: string) => void;
}

function RightSidebarComponent({
  tasks,
  visible,
  vaultGeneration,
  nativeVaultGeneration,
  selectionContext,
  onClearSelectionContext,
  activeTab,
  currentContent,
  allNoteNames,
  handleLinkClick,
  backlinks,
  openFile,
  activeFilePath,
  activeFileName,
  showUnlinkedMentions = true,
  width,
  vaultPath,
  theme,
  fileTree = [],
  onClose,
  rightPluginViews = [],
  onClosePluginView,
}: RightSidebarProps) {
  const liveContent = useLiveNoteContent(activeFilePath, currentContent);
  const deferredContent = React.useDeferredValue(liveContent);
  const aiVisible = visible && activeTab === "ai";
  const [hasOpenedAI, setHasOpenedAI] = React.useState(aiVisible);
  React.useEffect(() => { if (aiVisible) setHasOpenedAI(true); }, [aiVisible]);
  const activePluginView = rightPluginViews.find((v) => v.viewType === activeTab);
  const note = visible && !!activeFilePath && !activeFilePath.startsWith("__") && /\.md$/i.test(activeFilePath);
  const navigate = async (path: string, line?: number) => {
    await openFile(path);
    if (line) setTimeout(() => {
      document.dispatchEvent(new CustomEvent("editor:goto-line", { detail: line }));
    }, 150);
  };

  return (
    <div
      className="right-sidebar-panel flex flex-col h-full bg-[var(--bg-tree,var(--bg-secondary))] select-none overflow-hidden"
      style={{ width: `${width}px` }}
    >
      {/* Active Tab Panel Body */}
      <div className="flex-1 overflow-hidden relative">
        {visible && isNoteTool(activeTab) && activeTab !== "ai" && (
          <div className="right-sidebar-view note-tools-body" key={vaultGeneration + ":" + activeTab}>
            {activeTab === "tasks" && tasks ? (
              <React.Suspense fallback={null}><VaultTasks tree={fileTree} context={tasks} live={deferredContent}
                activePath={activeFilePath} open={navigate} /></React.Suspense>
            ) : activeTab === "tags" ? (
              <TagPane visible onTagClick={path => void openFile(path)} />
            ) : !note ? (
              <p className="note-tools-empty">Open a Markdown note to see this section.</p>
            ) : (
              <React.Fragment key={activeFilePath}>
                {activeTab === "outline" && <OutlinePane documentPath={activeFilePath} content={liveContent} visible
                  onHeadingClick={line => document.dispatchEvent(new CustomEvent("editor:goto-line", { detail: line }))} />}
                {activeTab === "properties" && <NoteProperties content={deferredContent} />}
                {activeTab === "outgoing" && <OutgoingLinksPanel content={deferredContent}
                  allNoteNames={allNoteNames} activeFileName={activeFileName} onLinkClick={handleLinkClick} visible />}
                {activeTab === "backlinks" && <BacklinksPanel backlinks={backlinks}
                  currentNoteName={activeFileName} onBacklinkClick={navigate} />}
                {showUnlinkedMentions && activeTab === "unlinked" && <UnlinkedMentionsPanel
                  currentNotePath={activeFilePath} currentNoteName={activeFileName} visible onNavigate={navigate} />}
              </React.Fragment>
            )}
          </div>
        )}

        {(aiVisible || hasOpenedAI) && vaultPath && (
          <div className="right-sidebar-view flex flex-col h-full overflow-hidden" style={{ display: activeTab === "ai" ? undefined : "none" }}>
            <React.Suspense fallback={<div className="flex h-full items-center justify-center text-xs text-[var(--text-muted)]">Loading AI...</div>}>
              <AIPage
                visible={aiVisible}
                vaultGeneration={vaultGeneration}
                nativeVaultGeneration={nativeVaultGeneration}
                vaultPath={vaultPath}
                theme={theme || "dark"}
                fileTree={fileTree}
                activeNotePath={activeFilePath}
                selectionContext={selectionContext}
                onClearSelectionContext={onClearSelectionContext}
                onOpenNote={(path) => {
                  void openFile(path);
                }}
                onClose={() => onClose?.()}
                isFullScreen={false}
              />
            </React.Suspense>
          </div>
        )}

        {activePluginView && (
          <div className="right-sidebar-plugin-view flex flex-col h-full overflow-hidden">
            <div className="flex-1 overflow-hidden">
              <PluginViewHost view={activePluginView} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export const RightSidebar = React.memo(RightSidebarComponent);
