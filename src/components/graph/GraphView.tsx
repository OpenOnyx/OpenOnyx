/**
 * Graph View Component - Canvas2D based
 * Matches app theme with smooth zoom and hover dimming
 */

import React, {
  useEffect,
  useRef,
  useState,
  useCallback,
  useMemo,
} from "react";
import { HexColorPicker } from "react-colorful";
import {
  Maximize,
  Minimize,
  SlidersHorizontal,
  ChevronRight,
  X,
  RotateCcw,
  Target,
} from "lucide-react";
import { GraphNode, GraphEdge, Theme } from "../../types";
import { GraphExcerpt, GraphNavigator, OpenGraphNote } from "./GraphNavigator";
import { GraphRenderer } from "./GraphRenderer";
import { getAPI } from "../../utils/api";

const api = getAPI();

function getVaultHash(path: string): string {
  let hash = 0;
  for (let i = 0; i < path.length; i++) {
    const chr = path.charCodeAt(i);
    hash = (hash << 5) - hash + chr;
    hash |= 0;
  }
  return Math.abs(hash).toString(36);
}

interface GraphSettings {
  searchTerm: string;
  existingFilesOnly: boolean;
  showOrphans: boolean;
  backgroundColor: string;
  nodeColor: string;
  connectedColor: string;
  edgeColor: string;
  nodeSize: number;
  linkWidth: number;
  textColor: string;
  textSize: number;
  showLabels: boolean;
  labelThreshold: number;
  centerForce: number;
  repelForce: number;
  linkForce: number;
  linkDistance: number;
}

function normalizeHexColor(value: string, fallback: string): string {
  const trimmed = value.trim();
  const hexMatch = trimmed.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hexMatch) {
    const raw = hexMatch[1];
    if (raw.length === 3) {
      return `#${raw.split("").map((char) => char + char).join("")}`;
    }
    return `#${raw.slice(0, 6)}`;
  }

  const rgbMatch = trimmed.match(/^rgba?\(([^)]+)\)$/i);
  if (rgbMatch) {
    const channels = rgbMatch[1]
      .split(",")
      .slice(0, 3)
      .map((part) => Number(part.trim().replace("%", "")));
    if (channels.length === 3 && channels.every(Number.isFinite)) {
      const toHex = (channel: number) => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, "0");
      return `#${toHex(channels[0])}${toHex(channels[1])}${toHex(channels[2])}`;
    }
  }

  return fallback;
}

function resolveThemeHexColor(variableName: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  const resolved = getComputedStyle(document.documentElement).getPropertyValue(variableName).trim();
  return resolved ? normalizeHexColor(resolved, fallback) : fallback;
}

// Default colors matching app theme
export const getDefaultSettings = (theme: Theme): GraphSettings => {
  // Determine standard theme parameters based on Obsidian-aligned color palettes
  let backgroundColor = "#121212";
  let nodeColor = "#d5d1d1";
  let connectedColor = "#c0c0c0";
  let edgeColor = "#5d5d5d";
  let textColor = "#e5e5e5";
  let nodeSize = 6;

  switch (theme) {
    case "light":
      backgroundColor = "#ffffff";
      nodeColor = "#171717";
      connectedColor = "#2563eb";
      edgeColor = "#8a8a8a";
      textColor = "#171715";
      nodeSize = 8;
      break;
    case "oceanic":
      backgroundColor = "#0f1215";
      nodeColor = "#ffffff";
      connectedColor = "#7dd3fc";
      edgeColor = "#878787";
      textColor = "#c9dcf0";
      nodeSize = 6;
      break;
    case "dark-plus":
      backgroundColor = "#000000";
      nodeColor = "#d5d1d1";
      connectedColor = "#c0c0c0";
      edgeColor = "#5d5d5d";
      textColor = "#ffffff";
      nodeSize = 6;
      break;
    case "blue-night":
      backgroundColor = "#06080e";
      nodeColor = "#d5d1d1";
      connectedColor = "#c0c0c0";
      edgeColor = "#5d5d5d";
      textColor = "#e2e8f0";
      nodeSize = 6;
      break;
    case "ember-night":
      backgroundColor = "#0f1110";
      nodeColor = "#f4d7a1";
      connectedColor = "#f97316";
      edgeColor = "#6b5a45";
      textColor = "#f7efe2";
      nodeSize = 6;
      break;
    case "aurora-grove":
      backgroundColor = "#07120f";
      nodeColor = "#b7f7d4";
      connectedColor = "#34d399";
      edgeColor = "#4f7c6a";
      textColor = "#e8fff3";
      nodeSize = 6;
      break;
    case "paper-sage":
      backgroundColor = "#fbfcf7";
      nodeColor = "#314238";
      connectedColor = "#4d7c5b";
      edgeColor = "#aab7a4";
      textColor = "#26332b";
      nodeSize = 8;
      break;
    case "rose-quartz":
      backgroundColor = "#fffafa";
      nodeColor = "#49343b";
      connectedColor = "#be3455";
      edgeColor = "#d6b6bf";
      textColor = "#2f2428";
      nodeSize = 8;
      break;
    case "custom":
      backgroundColor = resolveThemeHexColor("--bg-primary", "#121212");
      nodeColor = resolveThemeHexColor("--graph-node-color", "#d5d1d1");
      connectedColor = resolveThemeHexColor("--accent-primary", "#c0c0c0");
      edgeColor = resolveThemeHexColor("--graph-edge-color", "#5d5d5d");
      textColor = resolveThemeHexColor("--text-primary", "#e5e5e5");
      nodeSize = 6;
      break;
    case "onyx":
      backgroundColor = "#1a1c1b";
      nodeColor = "#ecefec";
      connectedColor = "#7bd9b1";
      edgeColor = "#374139";
      textColor = "#ecefec";
      break;
    case "openonyx":
      backgroundColor = "#0d0d0d";
      nodeColor = "#e8e8e5";
      connectedColor = "#65e6a0";
      edgeColor = "#5d5d5d";
      textColor = "#e8e8e5";
      break;
    case "dark":
    default:
      backgroundColor = "#121212";
      nodeColor = "#d5d1d1";
      connectedColor = "#c0c0c0";
      edgeColor = "#5d5d5d";
      textColor = "#e5e5e5";
      nodeSize = 6;
      break;
  }

  return {
    searchTerm: "",
    existingFilesOnly: false,
    showOrphans: true,
    backgroundColor,
    nodeColor,
    connectedColor,
    edgeColor,
    nodeSize,
    linkWidth: 1,
    textColor,
    textSize: 18,
    showLabels: true,
    labelThreshold: 0.5,
    centerForce: 10,
    repelForce: 100,
    linkForce: 50,
    linkDistance: 100,
  };
};

function hexToNumber(hex: string): number {
  return parseInt(normalizeHexColor(hex, "#000000").replace("#", ""), 16);
}

// UI Components
function Section({
  title,
  children,
  defaultOpen = true,
}: {
  title: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="graph-section">
      <button className="graph-section-header" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{title}</span>
        <ChevronRight aria-hidden size={14} style={{ transform: open ? "rotate(90deg)" : undefined }} />
      </button>
      {open && <div className="graph-section-content">{children}</div>}
    </div>
  );
}

function Toggle({
  label,
  checked,
  onChange,
  info,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  info?: string;
}) {
  return (
    <button type="button" role="switch" aria-checked={checked} className="graph-toggle-row" onClick={() => onChange(!checked)}>
      <span className="graph-toggle-label">
        {label}
        {info && (
          <span className="graph-info-icon" title={info}>
            ℹ
          </span>
        )}
      </span>
      <span className={`graph-toggle-switch ${checked ? "active" : ""}`}>
        <span className="graph-toggle-thumb" />
      </span>
    </button>
  );
}

function Slider({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  info,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step?: number;
  info?: string;
}) {
  return (
    <div className="graph-slider-row">
      <label className="graph-slider-label">
        {label}
        {info && (
          <span className="graph-info-icon" title={info}>
            ℹ
          </span>
        )}
      </label>
      <div className="graph-slider-control">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="graph-slider"
        />
        <span className="graph-slider-value">{value}</span>
      </div>
    </div>
  );
}

function ColorPicker({
  label,
  value,
  onChange,
  presets,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  presets?: string[];
}) {
  const [isOpen, setIsOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);

  return (
    <div className="graph-color-row">
      <label className="graph-color-label">{label}</label>
      <div className="graph-color-control">
        <div style={{ position: "relative" }} ref={popoverRef}>
          <button
            className="graph-color-input"
            style={{ backgroundColor: value }}
            onClick={() => setIsOpen(!isOpen)}
          />
          {isOpen && (
            <div
              style={{
                position: "absolute",
                top: "100%",
                right: 0,
                marginTop: "8px",
                zIndex: 1000,
                background: "var(--bg-elevated)",
                border: "1px solid var(--border-medium)",
                borderRadius: "var(--radius-md)",
                boxShadow: "none",
                padding: "8px",
              }}
            >
              <HexColorPicker color={value} onChange={onChange} />
            </div>
          )}
        </div>
        {presets && (
          <div className="graph-color-presets">
            {presets.map((c) => (
              <button
                key={c}
                className="graph-color-preset"
                style={{ backgroundColor: c }}
                onClick={() => onChange(c)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

interface GraphViewProps {
  onNodeClick: (noteName: string, heading?: string, notePath?: string) => void;
  onClose: () => void;
  isFullScreen?: boolean;
  onToggleFullScreen?: () => void;
  theme?: Theme;
  vaultPath?: string | null;
  localNodePath?: string;
}

interface GraphDataState {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export function GraphView({
  onNodeClick,
  onClose,
  isFullScreen = false,
  onToggleFullScreen,
  theme = "dark",
  vaultPath,
  localNodePath,
}: GraphViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<GraphRenderer | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const initDoneRef = useRef(false);
  const initialCenteredRef = useRef(false);
  const hasMeasuredValidRectRef = useRef(false);

  const [selectedId, selectNote] = useState<string | null>(null);
  const [showSettingsPanel, setShowSettingsPanel] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const simulationAlphaRef = useRef(0);
  const simulationProgressRef = useRef<HTMLSpanElement | null>(null);
  const [graphData, setGraphData] = useState<GraphDataState | null>(null);
  const [loading, setLoading] = useState(true);
  const [renderError, setRenderError] = useState(false);
  const [reinitCounter, setReinitCounter] = useState(0); // Force re-init on filter/theme change

  const isDark =
    theme === "dark" ||
    theme === "onyx" ||
    theme === "openonyx" ||
    (theme === "custom" && document.documentElement.dataset.themeMode === "dark") ||
    theme === "oceanic" ||
    theme === "dark-plus" ||
    theme === "blue-night" ||
    theme === "ember-night" ||
    theme === "aurora-grove";
  const vaultHash = useMemo(
    () => getVaultHash(vaultPath || "default"),
    [vaultPath],
  );

  // Dynamic theme settings keys
  const settingsKey = `openonyx-graph-settings-v8-${theme}-${vaultHash}`;
  const loadedSettingsKeyRef = useRef(settingsKey);
  const savedSettingsKeyRef = useRef(settingsKey);
  const positionsKey = `openonyx-graph-positions-v3-${vaultHash}`;

  const [settings, setSettings] = useState<GraphSettings>(() => {
    try {
      const saved = localStorage.getItem(settingsKey);
      if (saved) return { ...getDefaultSettings(theme), ...JSON.parse(saved) };
    } catch {}
    return getDefaultSettings(theme);
  });

  // Load settings when theme changes and update renderer background
  useEffect(() => {
    if (loadedSettingsKeyRef.current !== settingsKey) {
      loadedSettingsKeyRef.current = settingsKey;
      try {
        const saved = localStorage.getItem(settingsKey);
        if (saved) {
          setSettings({ ...getDefaultSettings(theme), ...JSON.parse(saved) });
        } else {
          setSettings(getDefaultSettings(theme));
        }
      } catch {
        setSettings(getDefaultSettings(theme));
      }

      // Force re-init with new theme colors
      setReinitCounter((c) => c + 1);
    }
  }, [theme, isDark, settingsKey]);

  // Save settings whenever they change
  useEffect(() => {
    if (savedSettingsKeyRef.current !== settingsKey) {
      savedSettingsKeyRef.current = settingsKey;
      return;
    }
    try {
      localStorage.setItem(settingsKey, JSON.stringify(settings));
      window.dispatchEvent(new Event("manual-graph-settings-changed"));
    } catch {}
  }, [settings, settingsKey]);

  useEffect(() => {
    if (theme !== "custom") return;

    const syncCustomThemeBackground = () => {
      const nextBackground = getDefaultSettings(theme).backgroundColor;
      setSettings((current) => (
        current.backgroundColor.toLowerCase() === nextBackground.toLowerCase()
          ? current
          : { ...current, backgroundColor: nextBackground }
      ));
    };

    syncCustomThemeBackground();
    window.addEventListener("oo:theme-settings-changed", syncCustomThemeBackground);
    return () => {
      window.removeEventListener("oo:theme-settings-changed", syncCustomThemeBackground);
    };
  }, [theme]);

  // Load graph data from API
  useEffect(() => {
    selectNote(null);
    let cancelled = false;
    if (!vaultPath) {
      setGraphData(null);
      setLoading(false);
      return;
    }

    const loadGraph = async () => {
      setGraphData(null);
      setLoading(true);
      try {
        const data = await api.getGraphData();
        if (!cancelled && data) {
          setGraphData(data);
        }
      } catch (err) {
        if (!cancelled) console.error("Failed to load graph:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadGraph();
    return () => { cancelled = true; };
  }, [vaultPath]);

  // Filter nodes based on settings
  const filteredData = useMemo(() => {
    if (!graphData) return { nodes: [], edges: [] };

    let nodes = [...graphData.nodes];
    let edges = [...graphData.edges];

    // Search filter
    if (settings.searchTerm) {
      const term = settings.searchTerm.toLowerCase();
      nodes = nodes.filter((n) => n.name.toLowerCase().includes(term));
    }

    // Create a set of valid node IDs
    const nodeIds = new Set(nodes.map((n) => n.id));

    // Filter edges to only include valid nodes
    edges = edges.filter((e) => {
      const sourceId = typeof e.source === "string" ? e.source : e.source.id;
      const targetId = typeof e.target === "string" ? e.target : e.target.id;
      return nodeIds.has(sourceId) && nodeIds.has(targetId);
    });

    // Build connected set
    const connected = new Set<string>();
    edges.forEach((e) => {
      const sourceId = typeof e.source === "string" ? e.source : e.source.id;
      const targetId = typeof e.target === "string" ? e.target : e.target.id;
      connected.add(sourceId);
      connected.add(targetId);
    });

    // Filter orphans if needed
    if (!settings.showOrphans) {
      nodes = nodes.filter((n) => connected.has(n.id));
    }

    // Update connections count
    const connectionCount = new Map<string, number>();
    edges.forEach((e) => {
      const sourceId = typeof e.source === "string" ? e.source : e.source.id;
      const targetId = typeof e.target === "string" ? e.target : e.target.id;
      connectionCount.set(sourceId, (connectionCount.get(sourceId) || 0) + 1);
      connectionCount.set(targetId, (connectionCount.get(targetId) || 0) + 1);
    });

    nodes = nodes.map((n) => ({
      ...n,
      connections: connectionCount.get(n.id) || 0,
    }));

    // Normalize edges to just source/target strings
    const normalizedEdges = edges.map((e) => ({
      source: typeof e.source === "string" ? e.source : e.source.id,
      target: typeof e.target === "string" ? e.target : e.target.id,
    }));

    return { nodes, edges: normalizedEdges };
  }, [
    graphData,
    settings.searchTerm,
    settings.showOrphans,
    settings.existingFilesOnly,
  ]);

  // Initialize renderer and worker
  useEffect(() => {
    if (!canvasRef.current || !containerRef.current || loading) return;
    if (filteredData.nodes.length === 0) {
      // Clear any existing renderer
      if (rendererRef.current) {
        rendererRef.current.destroy();
        rendererRef.current = null;
      }
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }

      const canvas = canvasRef.current;
      const container = containerRef.current;
      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.floor(rect.width * dpr));
      const height = Math.max(1, Math.floor(rect.height * dpr));

      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${Math.max(1, rect.width)}px`;
      canvas.style.height = `${Math.max(1, rect.height)}px`;

      const context = canvas.getContext("2d");
      if (context) {
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.fillStyle =
          settings.backgroundColor || (isDark ? "#121212" : "#fcfbf9");
        context.fillRect(0, 0, width, height);
      }

      return;
    }

    // Clean up previous instances
    if (rendererRef.current) {
      rendererRef.current.destroy();
      rendererRef.current = null;
    }
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }

    const canvas = canvasRef.current;
    const container = containerRef.current;
    const rect = container.getBoundingClientRect();

    // Skip initialization if container has no size yet
    if (rect.width < 10 || rect.height < 10) {
      const resizeObserver = new ResizeObserver((entries) => {
        const nextRect =
          entries[0]?.contentRect || container.getBoundingClientRect();
        if (nextRect.width >= 10 && nextRect.height >= 10) {
          setReinitCounter((count) => count + 1);
        }
      });
      resizeObserver.observe(container);
      return () => resizeObserver.disconnect();
    }

    // Use app theme background colors
    const bgColor = hexToNumber(
      settings.backgroundColor || (isDark ? "#121212" : "#fcfbf9"),
    );

    const renderer = new GraphRenderer(canvas, {
      width: rect.width,
      height: rect.height,
      backgroundColor: bgColor,
      isDark,
    });
    rendererRef.current = renderer;
    setRenderError(false);
    setSimulating(false);
    simulationAlphaRef.current = 0;
    let disposed = false;
    let centerTimer: number | undefined;

    const worker = new Worker(new URL("./graphWorker.ts", import.meta.url), {
      type: "module",
    });
    workerRef.current = worker;

    let ids: string[] = [];
    worker.onmessage = (e) => {
      if (disposed) return;
      if (e.data.ids) ids = e.data.ids;
      const { type, positions, alpha: a } = e.data;

      if (type === "tick" && renderer.isInitialized()) {
        const posArray = new Float32Array(positions);
        renderer.updatePositionsFromArray(ids, posArray);
        simulationAlphaRef.current = a;
        const progress = `${Math.round(a * 100)}%`;
        if (simulationProgressRef.current && simulationProgressRef.current.textContent !== progress) {
          simulationProgressRef.current.textContent = progress;
        }
        if (!initialCenteredRef.current && ids.length > 0) {
          initialCenteredRef.current = true;
          renderer.centerView(true);
        }
      } else if (type === "end") {
        setSimulating(false);
        simulationAlphaRef.current = 0;
        try {
          const allPositions = renderer.getAllPositions();
          const posObj: Record<string, { x: number; y: number }> = {};
          allPositions.forEach((pos, id) => {
            posObj[id] = pos;
          });
          localStorage.setItem(positionsKey, JSON.stringify(posObj));
        } catch {}
        renderer.centerView();
      }
    };

    renderer
      .init()
      .then(() => {
        if (disposed) return;
        renderer.setCallbacks({
          onNodeClick: selectNote,
          onEdgeClick: () => selectNote(null),
          onNodeDrag: (nodeId, x, y, active) => {
            worker.postMessage({
              type: "drag",
              data: { id: nodeId, x, y, active },
            });
          },
        });

        // Apply Obsidian-style colors
        renderer.setNodeStyle({
          color: hexToNumber(settings.nodeColor),
          size: settings.nodeSize,
          selectedColor: hexToNumber(settings.nodeColor),
          hoveredColor: hexToNumber(settings.connectedColor),
          connectedColor: hexToNumber(settings.connectedColor),
        });
        renderer.setEdgeStyle({
          color: hexToNumber(settings.edgeColor),
          width: settings.linkWidth,
          highlightColor: hexToNumber(settings.connectedColor),
        });
        renderer.setLabelStyle({
          color: settings.textColor,
          size: settings.textSize,
          show: settings.showLabels,
          threshold: settings.labelThreshold,
        });

        // Load saved positions
        let savedPositions: Record<string, { x: number; y: number }> | null =
          null;
        try {
          const saved = localStorage.getItem(positionsKey);
          if (saved) savedPositions = JSON.parse(saved);
        } catch {}

        const nodesWithPositions = filteredData.nodes.map((n) => {
          if (savedPositions && savedPositions[n.id]) {
            return { ...n, ...savedPositions[n.id] };
          }
          const angle = Math.random() * Math.PI * 2;
          const radius = 100 + Math.random() * 900;
          return {
            ...n,
            x: Math.cos(angle) * radius,
            y: Math.sin(angle) * radius,
          };
        });

        renderer.setData(nodesWithPositions, filteredData.edges);
        if (selectedRef.current) renderer.selectNode(selectedRef.current);

        worker.postMessage({
          type: "init",
          data: {
            nodes: nodesWithPositions.map((n) => ({
              id: n.id,
              x: n.x,
              y: n.y,
              connections: n.connections || 0,
            })),
            edges: filteredData.edges.map((e) => ({
              source: e.source,
              target: e.target,
            })),
            forces: {
              centerStrength: settings.centerForce / 100,
              repelStrength: settings.repelForce * 10,
              linkStrength: settings.linkForce / 50,
              linkDistance: settings.linkDistance * 2.5,
              collisionRadius: 60,
            },
          },
        });

        const hasUnplacedNodes = filteredData.nodes.some(
          (n) => !savedPositions || !savedPositions[n.id]
        );

        if (!savedPositions || Object.keys(savedPositions).length === 0 || hasUnplacedNodes) {
          setSimulating(true);
          renderer.centerView(true);
          worker.postMessage({ type: "start" });
        } else {
          renderer.centerView(true);
          centerTimer = window.setTimeout(() => { if (!disposed) renderer.centerView(); }, 50);
        }
      })
      .catch((error) => {
        if (disposed) return;
        console.error('[Graph] Renderer initialization failed:', error);
        disposed = true;
        worker.terminate();
        renderer.destroy();
        if (workerRef.current === worker) workerRef.current = null;
        if (rendererRef.current === renderer) rendererRef.current = null;
        setRenderError(true);
      });

    // Follow the display's frame clock, including high-refresh monitors.
    let resizeFrame: number | null = null;
    const handleResize = () => {
      if (disposed) return;
      if (resizeFrame !== null) return;
      resizeFrame = window.requestAnimationFrame(() => {
        resizeFrame = null;
        const rect = container.getBoundingClientRect();
        if (rect.width > 10 && rect.height > 10) {
          renderer.resize(rect.width, rect.height);
          if (!hasMeasuredValidRectRef.current) {
            hasMeasuredValidRectRef.current = true;
            renderer.centerView(true);
          }
        }
      });
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      if (centerTimer !== undefined) window.clearTimeout(centerTimer);
      if (resizeFrame !== null) window.cancelAnimationFrame(resizeFrame);
      resizeObserver.disconnect();
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
      if (rendererRef.current) {
        rendererRef.current.destroy();
        rendererRef.current = null;
      }
    };
  }, [
    filteredData,
    loading,
    isDark,
    reinitCounter,
    settings.backgroundColor,
  ]);

  const selected = selectedId ? filteredData.nodes.find(node => node.id === selectedId) : null;
  const selectedRef = useRef<string | null>(null);
  useEffect(() => {
    selectedRef.current = selected?.id ?? null;
    if (selectedId && !selected) selectNote(null);
    if (rendererRef.current?.isInitialized()) rendererRef.current.selectNode(selectedRef.current);
  }, [selected, selectedId]);

  // Update styles when visual settings change
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer || !renderer.isInitialized()) return;

    renderer.setNodeStyle({
      color: hexToNumber(settings.nodeColor),
      size: settings.nodeSize,
      selectedColor: hexToNumber(settings.nodeColor),
      hoveredColor: hexToNumber(settings.connectedColor),
      connectedColor: hexToNumber(settings.connectedColor),
    });
    renderer.setEdgeStyle({
      color: hexToNumber(settings.edgeColor),
      width: settings.linkWidth,
      highlightColor: hexToNumber(settings.connectedColor),
    });
    renderer.setLabelStyle({
      color: settings.textColor,
      size: settings.textSize,
      show: settings.showLabels,
      threshold: settings.labelThreshold,
    });
  }, [
    settings.nodeColor,
    settings.connectedColor,
    settings.edgeColor,
    settings.nodeSize,
    settings.linkWidth,
    settings.textColor,
    settings.textSize,
    settings.showLabels,
    settings.labelThreshold,
  ]);

  useEffect(() => {
    const worker = workerRef.current;
    if (!worker) return;

    // Send force parameter updates -- the worker updates forces in-place
    // without recreating them, preventing state loss and scatter
    worker.postMessage({
      type: "forces",
      data: {
        centerStrength: settings.centerForce / 100,
        repelStrength: settings.repelForce * 10,
        linkStrength: settings.linkForce / 50,
        linkDistance: settings.linkDistance * 2.5,
      },
    });

    // Gently reheat so nodes settle into new equilibrium
    // The worker uses alpha(0.5) not alpha(1), preventing violent scatter
    setSimulating(true);
    worker.postMessage({ type: "reheat" });
  }, [
    settings.centerForce,
    settings.repelForce,
    settings.linkForce,
    settings.linkDistance,
  ]);

  const recalculateLayout = useCallback(() => {
    const worker = workerRef.current;
    if (!worker) return;

    setSimulating(true);
    worker.postMessage({ type: "reheat" });
  }, []);

  const resetSettings = useCallback(() => {
    setSettings(getDefaultSettings(theme));
  }, [theme]);

  const centerView = useCallback(() => {
    rendererRef.current?.centerView();
  }, []);

  if (!vaultPath) return <div className="graph-view-container"><div className="graph-empty">Open a vault to view its graph.</div></div>;

  if (loading) {
    return (
      <div className="graph-view-container">
        <div className="graph-loading">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-[var(--border-medium)] border-t-[var(--accent-primary)]" />
          <span>Loading graph...</span>
        </div>
      </div>
    );
  }

  return (
    <div className={`graph-view-container ${isFullScreen ? "fullscreen" : ""}`}>
      {/* Main content */}
      <div className="graph-main">
        <GraphNavigator nodes={filteredData.nodes} onPick={(id) => {
          selectNote(id);
          rendererRef.current?.centerNode(id);
          setShowSettingsPanel(false);
        }} />
        {/* Canvas area */}
        <div ref={containerRef} className="graph-canvas-container">
          <canvas ref={canvasRef} />
          {renderError && <div role="alert" className="graph-empty">
            <span>Graph could not start.</span>
            <button className="graph-btn" onClick={() => setReinitCounter(value => value + 1)}>Try again</button>
          </div>}
          {filteredData.nodes.length === 0 && !loading && (
            <div className="graph-empty">
              <span>No nodes to display</span>
            </div>
          )}

          {selected && <aside className="ai-graph-focus-card" aria-label="Selected graph note">
            <button type="button" className="graph-btn graph-dismiss" aria-label="Deselect note" title="Deselect note" onClick={() => selectNote(null)}><X size={15} /></button>
            <div className="ai-graph-focus-title">{selected.name}</div>
            <GraphExcerpt path={selected.path} />
            <div className="graph-note-actions">
              <span>{selected.connections} {selected.connections === 1 ? "connection" : "connections"}</span>
              <OpenGraphNote onOpen={() => onNodeClick(selected.name, undefined, selected.path || undefined)} />
            </div>
          </aside>}
          <div className="graph-node-counter">{filteredData.nodes.length} nodes</div>
        </div>

        {/* Settings panel */}
        {showSettingsPanel && (
          <div className="graph-settings-panel">
            <Section title="Filters">
              <div className="graph-search-row">
                <input
                  type="text"
                  aria-label="Filter nodes by name" placeholder="Filter by name…"
                  value={settings.searchTerm}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, searchTerm: e.target.value }))
                  }
                  className="graph-search-input"
                />
              </div>
              <Toggle
                label="Existing files only"
                checked={settings.existingFilesOnly}
                onChange={(v) => {
                  setSettings((s) => ({ ...s, existingFilesOnly: v }));
                  setReinitCounter((k) => k + 1);
                }}
                info="Hide phantom (unresolved) links"
              />
              <Toggle
                label="Show orphans"
                checked={settings.showOrphans}
                onChange={(v) => {
                  setSettings((s) => ({ ...s, showOrphans: v }));
                  setReinitCounter((k) => k + 1);
                }}
                info="Show notes with no links"
              />
            </Section>

            <Section title="Display" defaultOpen={false}>
              <ColorPicker
                label="Background"
                value={
                  settings.backgroundColor || (isDark ? "#121212" : "#fcfbf9")
                }
                onChange={(v) => {
                  setSettings((s) => ({ ...s, backgroundColor: v }));
                  const renderer = rendererRef.current;
                  if (renderer && renderer.isInitialized()) {
                    renderer.setBackgroundColor(hexToNumber(v));
                  }
                }}
                presets={["#121212", "#151515", "#fcfbf9", "#ffffff"]}
              />
              <ColorPicker
                label="Node color"
                value={settings.nodeColor}
                onChange={(v) => setSettings((s) => ({ ...s, nodeColor: v }))}
                presets={[
                  "#a0a0a0",
                  "#7f7f7f",
                  "#606060",
                  "#404040",
                  "#808080",
                ]}
              />
              <ColorPicker
                label="Connected"
                value={settings.connectedColor}
                onChange={(v) =>
                  setSettings((s) => ({ ...s, connectedColor: v }))
                }
                presets={[
                  "#c0c0c0",
                  "#a0a0a0",
                  "#808080",
                  "#606060",
                  "#b0b0b0",
                ]}
              />
              <ColorPicker
                label="Edge color"
                value={settings.edgeColor}
                onChange={(v) => setSettings((s) => ({ ...s, edgeColor: v }))}
                presets={[
                  "#505050",
                  "#404040",
                  "#606060",
                  "#707070",
                  "#808080",
                ]}
              />
              <Slider
                label="Node size"
                value={settings.nodeSize}
                onChange={(v) => setSettings((s) => ({ ...s, nodeSize: v }))}
                min={2}
                max={15}
              />
              <Slider
                label="Link width"
                value={settings.linkWidth}
                onChange={(v) => setSettings((s) => ({ ...s, linkWidth: v }))}
                min={0.5}
                max={5}
                step={0.5}
              />
            </Section>

            <Section title="Text" defaultOpen={false}>
              <Toggle
                label="Show labels"
                checked={settings.showLabels}
                onChange={(v) => setSettings((s) => ({ ...s, showLabels: v }))}
              />
              <ColorPicker
                label="Text color"
                value={settings.textColor}
                onChange={(v) => setSettings((s) => ({ ...s, textColor: v }))}
                presets={[
                  "#808080",
                  "#909090",
                  "#a0a0a0",
                  "#707070",
                  "#606060",
                ]}
              />
              <Slider
                label="Text size"
                value={settings.textSize}
                onChange={(v) => setSettings((s) => ({ ...s, textSize: v }))}
                min={8}
                max={48}
              />
              <Slider
                label="Show at zoom"
                value={settings.labelThreshold}
                onChange={(v) =>
                  setSettings((s) => ({ ...s, labelThreshold: v }))
                }
                min={0.1}
                max={1}
                step={0.1}
                info="Labels appear above this zoom level"
              />
            </Section>

            <Section title="Forces" defaultOpen={false}>
              <Slider
                label="Center force"
                value={settings.centerForce}
                onChange={(v) => setSettings((s) => ({ ...s, centerForce: v }))}
                min={0}
                max={100}
                info="Pulls nodes toward center (Obsidian default: 10)"
              />
              <Slider
                label="Repel force"
                value={settings.repelForce}
                onChange={(v) => setSettings((s) => ({ ...s, repelForce: v }))}
                min={0}
                max={500}
                info="Pushes nodes apart (Obsidian default: 100)"
              />
              <Slider
                label="Link force"
                value={settings.linkForce}
                onChange={(v) => setSettings((s) => ({ ...s, linkForce: v }))}
                min={0}
                max={100}
                info="Link spring strength (Obsidian default: 50)"
              />
              <Slider
                label="Link distance"
                value={settings.linkDistance}
                onChange={(v) =>
                  setSettings((s) => ({ ...s, linkDistance: v }))
                }
                min={10}
                max={500}
                info="Target distance between linked nodes (Obsidian default: 100)"
              />
            </Section>

            <div className="graph-settings-actions">
              <button className="graph-btn-secondary" onClick={resetSettings}>
                Reset All
              </button>
              <button className="graph-btn-primary" onClick={recalculateLayout}>
                Recalculate
              </button>
            </div>
          </div>
        )}

        <div className="graph-tools-rail">
          {simulating && (
            <div className="graph-tools-sim-indicator">
              <div className="graph-sim-spinner" />
              <span ref={simulationProgressRef}>{Math.round(simulationAlphaRef.current * 100)}%</span>
            </div>
          )}

          <div className="graph-tools-group">
            <button className="graph-btn" onClick={centerView} aria-label="Zoom to fit (Center view)" title="Zoom to fit (Center view)">
              <Target size={14} />
            </button>
            <button
              className="graph-btn"
              onClick={recalculateLayout}
              aria-label="Recalculate layout" title="Recalculate layout"
            >
              <RotateCcw size={14} />
            </button>
            <button
              className={`graph-btn ${showSettingsPanel ? "active" : ""}`}
              onClick={() => setShowSettingsPanel(!showSettingsPanel)}
              aria-label="Graph filters and settings" title="Graph filters and settings"
              aria-expanded={showSettingsPanel}
            >
              <SlidersHorizontal size={16} />
            </button>
            {onToggleFullScreen && (
              <button
                className="graph-btn"
                onClick={onToggleFullScreen}
                aria-label={isFullScreen ? "Exit fullscreen" : "Fullscreen"}
                title={isFullScreen ? "Exit fullscreen" : "Fullscreen"}
              >
                {isFullScreen ? <Minimize size={14} /> : <Maximize size={14} />}
              </button>
            )}
            <button className="graph-btn" onClick={onClose} aria-label="Close graph" title="Close">
              <X size={14} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default GraphView;
