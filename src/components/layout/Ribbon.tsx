import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Search,
  Pin,
  PinOff,
  ChevronUp,
  ChevronDown,
  ArrowLeft,
} from "lucide-react";
import { FoldersIcon } from "@phosphor-icons/react/dist/csr/Folders";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlass";
import { GraphIcon } from "@phosphor-icons/react/dist/csr/Graph";
import { BoundingBoxIcon } from "@phosphor-icons/react/dist/csr/BoundingBox";
import { SparkleIcon } from "@phosphor-icons/react/dist/csr/Sparkle";
import { GearSixIcon } from "@phosphor-icons/react/dist/csr/GearSix";
import { BookmarkSimpleIcon } from "@phosphor-icons/react/dist/csr/BookmarkSimple";
import { CalendarBlankIcon } from "@phosphor-icons/react/dist/csr/CalendarBlank";
import { HouseSimpleIcon } from "@phosphor-icons/react/dist/csr/HouseSimple";
import { UsersThreeIcon } from "@phosphor-icons/react/dist/csr/UsersThree";
import { DotsThreeIcon } from "@phosphor-icons/react/dist/csr/DotsThree";
import type { PluginRibbonAction } from "../../types/plugin";
import { setIcon } from "../../lib/obsidian-api/utils";
import {
  fitDockTools,
  normalizePinnedTools,
  readStudioPreference,
  writeStudioPreference,
} from "../../utils/studioTools";

export interface StudioTool {
  id: string;
  label: string;
  icon: string;
  run: (event: React.MouseEvent) => void;
  contextMenu?: (event: React.MouseEvent) => void;
  category?: string;
  disabled?: boolean;
}
interface RibbonProps {
  workspaceRef?: React.RefObject<HTMLDivElement | null>;
  onToggleExplorer?: () => void;
  onHome?: () => void;
  extraTools?: StudioTool[];
  activeToolIds?: string[];
  onGraph: () => void;
  onAIGraph?: () => void;
  onSettings: () => void;
  onDailyNote?: () => void;
  onThoughtModel?: () => void;
  onSpaces?: () => void;
  onCanvas?: () => void;
  onSearch?: () => void;
  onBookmarks?: () => void;
  pluginRibbonActions?: PluginRibbonAction[];
  showSettingsButton?: boolean;
  hasWallpaper?: boolean;
  activeLeftPluginView?: { pluginId?: string; viewType?: string } | null;
  leftPluginViews?: Array<{
    viewType: string;
    displayText: string;
    icon: string;
    pluginId?: string;
  }>;
  onSelectLeftPluginView?: (viewType: string) => void;
}

const DEFAULT_PINS = ["library", "search", "graph", "canvas", "ai"];
const icons = {
  library: FoldersIcon,
  search: MagnifyingGlassIcon,
  graph: GraphIcon,
  canvas: BoundingBoxIcon,
  ai: SparkleIcon,
  settings: GearSixIcon,
  bookmarks: BookmarkSimpleIcon,
  daily: CalendarBlankIcon,
  home: HouseSimpleIcon,
  spaces: UsersThreeIcon,
};
function ToolIcon({ tool }: { tool: StudioTool }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (ref.current) setIcon(ref.current, tool.icon);
  }, [tool.icon]);
  const Icon = icons[tool.id as keyof typeof icons];
  return Icon ? (
    <Icon size={22} weight="regular" aria-hidden="true" focusable="false" />
  ) : (
    <span ref={ref} className="studio-tool-icon" aria-hidden="true" />
  );
}
function RibbonComponent(props: RibbonProps) {
  const [pins, setPins] = useState(() =>
    normalizePinnedTools(readStudioPreference<unknown[]>("dock", DEFAULT_PINS)),
  );
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [customizing, setCustomizing] = useState(false);
  const [bounds, setBounds] = useState({ width: window.innerWidth, left: 0, right: window.innerWidth, compact: window.innerWidth <= 1050 });
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    writeStudioPreference("dock", pins);
  }, [pins]);
  useEffect(() => {
    // The portaled dock follows the space between both pinned panels.
    const workspace = props.workspaceRef?.current;
    const app = workspace?.closest<HTMLElement>(".studio-app") ?? document.body;
    const resize = () => {
      // The portaled dock and panel offsets use zoomed body units. Only the
      // media query deciding whether the status row stacks uses viewport units.
      const width = app.clientWidth || document.documentElement.clientWidth || window.innerWidth;
      const compact = window.innerWidth <= 1050;
      const span = workspace?.offsetWidth ?? 0;
      const left = workspace && span ? workspace.offsetLeft : 0;
      const right = span ? left + span : width;
      setBounds(previous => previous.width === width && previous.left === left && previous.right === right && previous.compact === compact
        ? previous : { width, left, right, compact });
    };
    resize();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(resize);
    if (workspace) observer.observe(workspace);
    observer.observe(app);
    observer.observe(document.documentElement);
    return () => observer.disconnect();
  }, [props.workspaceRef]);
  useEffect(() => {
    if (!open) return;
    search.current?.focus();
    const dismiss = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        more.current?.focus();
      }
    };
    document.addEventListener("mousedown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  useEffect(() => {
    const ribbon = (window as any).__oo_app?.workspace?.leftRibbon;
    if (!ribbon) return;
    const previous = ribbon.containerEl;
    ribbon.containerEl = root.current;
    ribbon.ribbonItemsEl = root.current;
    return () => {
      ribbon.containerEl = previous;
      ribbon.ribbonItemsEl = previous;
    };
  }, []);
  const tools: StudioTool[] = [];
  const add = (id: string, label: string, icon: string, run?: () => void) => {
    if (run) tools.push({ id, label, icon, run, category: "Workspace" });
  };
  add("library", "Library", "files", props.onToggleExplorer);
  add("search", "Search", "search", props.onSearch);
  add("graph", "Graph", "network", props.onGraph);
  tools.find((t) => t.id === "graph")!.contextMenu = (event) => {
    event.preventDefault();
    props.onAIGraph?.();
  };
  add("canvas", "Canvas", "frame", props.onCanvas);
  add("ai", "Ask Onyx", "sparkles", props.onThoughtModel);
  add("bookmarks", "Bookmarks", "bookmark", props.onBookmarks);
  add("daily", "Daily note", "calendar", props.onDailyNote);
  add("home", "Home", "home", props.onHome);
  add("spaces", "Spaces", "users", props.onSpaces);
  add("settings", "Settings", "settings", props.onSettings);
  tools.push(...(props.extraTools || []));
  for (const action of props.pluginRibbonActions || []) {
    tools.push({
      id: `plugin:${action.pluginId}:${(action as any).id || action.title}`,
      label: action.title,
      icon: action.icon,
      category: "Plugins",
      run: (event) => {
        if (action.el)
          action.el.dispatchEvent(
            new MouseEvent("click", {
              bubbles: true,
              cancelable: true,
              view: window,
            }),
          );
        else action.callback(event.nativeEvent);
      },
      contextMenu: (event) => {
        if (action.el) {
          event.preventDefault();
          action.el.dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              view: window,
              clientX: event.clientX,
              clientY: event.clientY,
            }),
          );
        }
      },
    });
  }
  for (const view of props.leftPluginViews || [])
    tools.push({
      id: `view:${view.viewType}`,
      label: view.displayText,
      icon: view.icon,
      category: "Plugins",
      run: () => props.onSelectLeftPluginView?.(view.viewType),
    });
  const pinned = pins
    .map((id) => tools.find((t) => t.id === id))
    .filter((t): t is StudioTool => !!t);
  // At compact sizes CSS stacks the status row below the dock. Otherwise
  // reserve its maximum width and inset, even when the Library is very wide.
  const { compact } = bounds;
  const statusLeft = compact ? bounds.width : bounds.width * 0.73 - 22;
  const safeRight = Math.min(bounds.right, statusLeft);
  const stackStatus = !compact && safeRight - bounds.left < 62 + 24;
  const right = stackStatus ? bounds.right : safeRight;
  const available = right - bounds.left;
  const visible = fitDockTools(pinned, Math.min(available - 24, 960));
  const halfWidth = (visible.length + 1) * 24 + 7;
  const center = compact || stackStatus
    ? bounds.left + available / 2
    : Math.max(bounds.left + 12 + halfWidth,
        Math.min(bounds.width / 2, right - 12 - halfWidth));
  // Keep the optical effect inside the clipped workspace, below floating
  // panels. Reuse the portaled toolbar's geometry in column coordinates.
  useLayoutEffect(() => {
    const column = props.workspaceRef?.current;
    if (!column) return;
    column.style.setProperty("--dock-center", `${center - bounds.left}px`);
    column.style.setProperty("--dock-width", `${halfWidth * 2}px`);
    return () => {
      column.style.removeProperty("--dock-center");
      column.style.removeProperty("--dock-width");
    };
  }, [props.workspaceRef, center, bounds.left, halfWidth]);
  const visibleIds = new Set(visible.map(tool => tool.id));
  const listedTools = tools.filter(tool => customizing || !visibleIds.has(tool.id));
  const togglePin = (id: string) =>
    setPins((current) =>
      current.includes(id)
        ? current.filter((value) => value !== id)
        : [...current, id],
    );
  const move = (id: string, direction: number) =>
    setPins((current) => {
      const next = [...current];
      const from = next.indexOf(id);
      const to = from + direction;
      if (from >= 0 && to >= 0 && to < next.length)
        [next[from], next[to]] = [next[to], next[from]];
      return next;
    });
  // The workspace clips its children and creates a stacking context below the
  // status bar. Mount the viewport dock outside it so the footer cannot cover it.
  return createPortal(
    <div
      ref={root}
      className="studio-dock"
      data-stacked={stackStatus || undefined}
      aria-label="Workspace tools"
      style={{ left: center, bottom: stackStatus ? 50 : undefined }}
    >
      <div className="studio-dock-items" role="toolbar" aria-label="Dock">
        {visible.map((tool) => (
          <button
            type="button"
            key={tool.id}
            className="studio-dock-button"
            aria-label={tool.label}
            disabled={tool.disabled}
            aria-pressed={props.activeToolIds?.includes(tool.id) || false}
            data-tooltip={tool.label}
            data-tooltip-position="top"
            onClick={tool.run}
            onContextMenu={(event) => {
              if (tool.contextMenu) tool.contextMenu(event);
              else {
                event.preventDefault();
                setQuery(tool.label);
                setOpen(true);
              }
            }}
          >
            <ToolIcon tool={tool} />
          </button>
        ))}
        <button
          type="button"
          ref={more}
          className="studio-dock-button"
          aria-label="More tools"
          data-tooltip="More tools"
          data-tooltip-position="top"
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={() => {
            setQuery("");
            setCustomizing(false);
            setOpen(!open);
          }}
        >
          <DotsThreeIcon size={22} weight="bold" aria-hidden="true" focusable="false" />
        </button>
      </div>
      {open && (
        <div
          ref={menu}
          className="studio-tools-menu"
          role="dialog"
          aria-label="Tools"
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            const elements = Array.from(
              menu.current?.querySelectorAll<HTMLElement>(
                "input, button:not(:disabled)",
              ) || [],
            );
            const index = elements.indexOf(
              document.activeElement as HTMLElement,
            );
            event.preventDefault();
            elements[
              (index + (event.key === "ArrowDown" ? 1 : -1) + elements.length) %
                elements.length
            ]?.focus();
          }}
        >
          <div className="studio-tools-heading">{customizing && <button type="button" aria-label="Back to tools" onClick={() => setCustomizing(false)}><ArrowLeft size={17} /></button>}<h2>{customizing ? "Customize dock" : "Tools"}</h2></div>
          <label className="studio-tool-search">
            <Search size={17} />
            <input
              ref={search}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Find a tool…"
              aria-label="Find a tool"
            />
          </label>
          <div className="studio-tools-list">
            {["Workspace", "Plugins", "Commands"].map((category) => {
              const matches = listedTools.filter(
                (tool) =>
                  (tool.category || "Workspace") === category &&
                  tool.label
                    .toLocaleLowerCase()
                    .includes(query.toLocaleLowerCase()),
              );
              return (
                matches.length > 0 && (
                  <section key={category}>
                    <h3>{category}</h3>
                    {matches.map((tool) => (
                      <div key={tool.id} className="studio-tool-row">
                        <button
                          type="button"
                          className="studio-tool-action"
                          disabled={tool.disabled}
                          title={
                            tool.disabled
                              ? "Available when this command has an active editor or matching context"
                              : tool.label
                          }
                          onClick={(event) => {
                            tool.run(event);
                            setOpen(false);
                          }}
                        >
                          <ToolIcon tool={tool} />
                          <span>{tool.label}</span>
                        </button>
                        {customizing && pins.includes(tool.id) && (
                          <>
                            <button
                              type="button"
                              title={`Move ${tool.label} left`}
                              aria-label={`Move ${tool.label} left`}
                              disabled={pins.indexOf(tool.id) === 0}
                              onClick={() => move(tool.id, -1)}
                            >
                              <ChevronUp size={14} />
                            </button>
                            <button
                              type="button"
                              title={`Move ${tool.label} right`}
                              aria-label={`Move ${tool.label} right`}
                              disabled={
                                pins.indexOf(tool.id) === pins.length - 1
                              }
                              onClick={() => move(tool.id, 1)}
                            >
                              <ChevronDown size={14} />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="studio-tool-pin"
                          title={`${pins.includes(tool.id) ? "Unpin" : "Pin"} ${tool.label}`}
                          aria-label={`${pins.includes(tool.id) ? "Unpin" : "Pin"} ${tool.label}`}
                          aria-pressed={pins.includes(tool.id)}
                          onClick={() => togglePin(tool.id)}
                        >
                          {pins.includes(tool.id) ? (
                            <PinOff size={15} />
                          ) : (
                            <Pin size={15} />
                          )}
                        </button>
                      </div>
                    ))}
                  </section>
                )
              );
            })}
            {!listedTools.some((tool) =>
              tool.label.toLowerCase().includes(query.toLowerCase()),
            ) && <p className="studio-tools-empty">No tools found.</p>}
          </div>
          <div className="studio-tools-footer">
            {customizing ? <button type="button" className="studio-reset-dock" onClick={() => setPins(DEFAULT_PINS)}>Reset dock to defaults</button> : <button type="button" className="studio-customize-dock" onClick={() => { setCustomizing(true); setQuery(""); search.current?.focus(); }}>Customize dock…</button>}
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
export const Ribbon = React.memo(RibbonComponent);
