import {
  type CanvasEdge,
  type CanvasFileNode,
  type CanvasGroupNode,
  type CanvasLinkNode,
  type CanvasNode,
  type CanvasTextNode,
  resolveCanvasColor,
} from "../../types/canvas";
import { getDisplayDomain, cleanEmbedUrl } from "../../utils/urlHelper";

export interface Point2D {
  x: number;
  y: number;
}

export interface Rect2D {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CanvasScribblePoint2D {
  x: number;
  y: number;
}

export interface CanvasScribbleStroke2D {
  id: string;
  points: CanvasScribblePoint2D[];
  width: number;
  color?: string;
}

export type CanvasEdgeSide = "top" | "right" | "bottom" | "left";
export type EdgeStretchHandle = "from" | "to";

export interface EdgeGeometry {
  p1: Point2D;
  p2: Point2D;
  cp1: Point2D;
  cp2: Point2D;
  baseDist: number;
  fromStretch: number;
  toStretch: number;
}

export const EDGE_MIN_WIDTH = 1;
export const EDGE_MAX_WIDTH = 14;
export const EDGE_DEFAULT_WIDTH = 2;
export const EDGE_MIN_STRETCH = 0.1;
export const EDGE_MAX_STRETCH = 5;
export const EDGE_DEFAULT_STRETCH = 1;

export const OVERVIEW_DOM_NODE_CAP = 120;
export const OVERVIEW_ZOOM_THRESHOLD = 0.35;
export const OVERVIEW_ZOOM_NODE_THRESHOLD = 24;

export function rectIntersects(a: Rect2D, b: Rect2D): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

export function shouldUseOverviewCanvas(
  hasCanvas2D: boolean,
  visibleNodeCount: number,
  zoom: number,
): boolean {
  if (!hasCanvas2D) return false;
  return (
    visibleNodeCount > OVERVIEW_DOM_NODE_CAP ||
    (zoom < OVERVIEW_ZOOM_THRESHOLD &&
      visibleNodeCount > OVERVIEW_ZOOM_NODE_THRESHOLD)
  );
}

export function clampEdgeWidth(value?: number): number {
  const width =
    typeof value === "number" && Number.isFinite(value)
      ? value
      : EDGE_DEFAULT_WIDTH;
  return Math.max(EDGE_MIN_WIDTH, Math.min(EDGE_MAX_WIDTH, width));
}

export function clampEdgeStretch(value?: number): number {
  const stretch =
    typeof value === "number" && Number.isFinite(value)
      ? value
      : EDGE_DEFAULT_STRETCH;
  return Math.max(EDGE_MIN_STRETCH, Math.min(EDGE_MAX_STRETCH, stretch));
}

export function bestSides(
  a: Pick<CanvasNode, "x" | "y" | "width" | "height">,
  b: Pick<CanvasNode, "x" | "y" | "width" | "height">,
): [CanvasEdgeSide, CanvasEdgeSide] {
  const dx = b.x + b.width / 2 - (a.x + a.width / 2);
  const dy = b.y + b.height / 2 - (a.y + a.height / 2);
  if (Math.abs(dx) > Math.abs(dy)) {
    return dx > 0 ? ["right", "left"] : ["left", "right"];
  }
  return dy > 0 ? ["bottom", "top"] : ["top", "bottom"];
}

export function portXY(
  n: Pick<CanvasNode, "x" | "y" | "width" | "height">,
  s: CanvasEdgeSide,
): Point2D {
  switch (s) {
    case "top":
      return { x: n.x + n.width / 2, y: n.y };
    case "bottom":
      return { x: n.x + n.width / 2, y: n.y + n.height };
    case "left":
      return { x: n.x, y: n.y + n.height / 2 };
    case "right":
      return { x: n.x + n.width, y: n.y + n.height / 2 };
  }
}

export function cpOffset(s: CanvasEdgeSide, dist: number): { dx: number; dy: number } {
  switch (s) {
    case "top":
      return { dx: 0, dy: -dist };
    case "bottom":
      return { dx: 0, dy: dist };
    case "left":
      return { dx: -dist, dy: 0 };
    case "right":
      return { dx: dist, dy: 0 };
  }
}

export function edgeSideStretch(edge: CanvasEdge, side: EdgeStretchHandle): number {
  if (side === "from") {
    return clampEdgeStretch(edge.fromStretch ?? edge.stretch);
  }
  return clampEdgeStretch(edge.toStretch ?? edge.stretch);
}

export function resolveNodeBox(
  node: CanvasNode,
  overrides?: ReadonlyMap<string, Partial<CanvasNode>>,
): CanvasNode {
  const patch = overrides?.get(node.id);
  if (!patch) return node;
  return { ...node, ...patch } as CanvasNode;
}

export function edgeGeometry(
  edge: CanvasEdge,
  nodeMap: ReadonlyMap<string, CanvasNode>,
  overrides?: ReadonlyMap<string, Partial<CanvasNode>>,
): EdgeGeometry | null {
  const rawA = nodeMap.get(edge.fromNode);
  const rawB = nodeMap.get(edge.toNode);
  if (!rawA || !rawB) return null;
  const a = overrides?.size ? resolveNodeBox(rawA, overrides) : rawA;
  const b = overrides?.size ? resolveNodeBox(rawB, overrides) : rawB;

  const [fs0, ts0] = bestSides(a, b);
  const fs = edge.fromSide || fs0;
  const ts = edge.toSide || ts0;
  const p1 = portXY(a, fs);
  const p2 = portXY(b, ts);
  const baseDist = Math.max(80, Math.hypot(p2.x - p1.x, p2.y - p1.y) * 0.45);
  const defaultFromStretch = edgeSideStretch(edge, "from");
  const defaultToStretch = edgeSideStretch(edge, "to");
  const c1 = cpOffset(fs, baseDist * defaultFromStretch);
  const c2 = cpOffset(ts, baseDist * defaultToStretch);
  const fromDx =
    typeof edge.fromControlDx === "number" && Number.isFinite(edge.fromControlDx)
      ? edge.fromControlDx
      : c1.dx;
  const fromDy =
    typeof edge.fromControlDy === "number" && Number.isFinite(edge.fromControlDy)
      ? edge.fromControlDy
      : c1.dy;
  const toDx =
    typeof edge.toControlDx === "number" && Number.isFinite(edge.toControlDx)
      ? edge.toControlDx
      : c2.dx;
  const toDy =
    typeof edge.toControlDy === "number" && Number.isFinite(edge.toControlDy)
      ? edge.toControlDy
      : c2.dy;
  const cp1 = { x: p1.x + fromDx, y: p1.y + fromDy };
  const cp2 = { x: p2.x + toDx, y: p2.y + toDy };

  return {
    p1,
    p2,
    cp1,
    cp2,
    baseDist,
    fromStretch: Math.hypot(fromDx, fromDy) / baseDist,
    toStretch: Math.hypot(toDx, toDy) / baseDist,
  };
}

export function cubicBezierPoint(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  t: number,
): Point2D {
  const it = 1 - t;
  const it2 = it * it;
  const t2 = t * t;
  return {
    x: it2 * it * p0.x + 3 * it2 * t * p1.x + 3 * it * t2 * p2.x + t2 * t * p3.x,
    y: it2 * it * p0.y + 3 * it2 * t * p1.y + 3 * it * t2 * p2.y + t2 * t * p3.y,
  };
}

export function edgeMidpoint(
  edge: CanvasEdge,
  nodeMap: ReadonlyMap<string, CanvasNode>,
): Point2D | null {
  const geometry = edgeGeometry(edge, nodeMap);
  if (!geometry) return null;
  return cubicBezierPoint(geometry.p1, geometry.cp1, geometry.cp2, geometry.p2, 0.5);
}

export function pickStretchHandle(
  point: Point2D,
  geometry: EdgeGeometry,
): EdgeStretchHandle {
  const fromDist = Math.hypot(point.x - geometry.cp1.x, point.y - geometry.cp1.y);
  const toDist = Math.hypot(point.x - geometry.cp2.x, point.y - geometry.cp2.y);
  return fromDist <= toDist ? "from" : "to";
}

export function colorWithAlpha(color: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  if (color.startsWith("#")) {
    let h = color.slice(1);
    if (h.length === 3) {
      h = h
        .split("")
        .map((ch) => ch + ch)
        .join("");
    }
    if (h.length === 6) {
      const r = parseInt(h.slice(0, 2), 16);
      const g = parseInt(h.slice(2, 4), 16);
      const b = parseInt(h.slice(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${a})`;
    }
  }
  const rgb = color.match(/^rgba?\(([^)]+)\)$/i);
  if (rgb) {
    const parts = rgb[1].split(",").map((s) => s.trim());
    if (parts.length >= 3) {
      return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${a})`;
    }
  }
  return color;
}

/** Hit-test non-group cards before background groups in reverse visual stacking order. */
export function hitTestNodeAtPoint(
  nodes: readonly CanvasNode[],
  point: Point2D,
  overrides?: ReadonlyMap<string, Partial<CanvasNode>>,
  filter?: "card" | "group",
): CanvasNode | null {
  if (filter !== "group") {
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const n = overrides?.size ? resolveNodeBox(nodes[i], overrides) : nodes[i];
      if (n.type === "group") continue;
      if (
        point.x >= n.x &&
        point.x <= n.x + n.width &&
        point.y >= n.y &&
        point.y <= n.y + n.height
      ) {
        return n;
      }
    }
  }
  if (filter !== "card") {
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const n = overrides?.size ? resolveNodeBox(nodes[i], overrides) : nodes[i];
      if (n.type !== "group") continue;
      if (
        point.x >= n.x &&
        point.x <= n.x + n.width &&
        point.y >= n.y &&
        point.y <= n.y + n.height
      ) {
        return n;
      }
    }
  }
  return null;
}

export function hitTestEdgeAtPoint(
  edges: readonly CanvasEdge[],
  nodeMap: ReadonlyMap<string, CanvasNode>,
  point: Point2D,
  zoom: number,
  overrides?: ReadonlyMap<string, Partial<CanvasNode>>,
): { edge: CanvasEdge; handle: EdgeStretchHandle } | null {
  const threshold = Math.max(10, 12 / Math.max(zoom, 0.1));
  const samples = 18;
  for (let i = edges.length - 1; i >= 0; i -= 1) {
    const edge = edges[i];
    const geometry = edgeGeometry(edge, nodeMap, overrides);
    if (!geometry) continue;
    const { p1, p2, cp1, cp2 } = geometry;
    const minX = Math.min(p1.x, p2.x, cp1.x, cp2.x) - threshold;
    const maxX = Math.max(p1.x, p2.x, cp1.x, cp2.x) + threshold;
    const minY = Math.min(p1.y, p2.y, cp1.y, cp2.y) - threshold;
    const maxY = Math.max(p1.y, p2.y, cp1.y, cp2.y) + threshold;
    if (point.x < minX || point.x > maxX || point.y < minY || point.y > maxY) {
      continue;
    }

    const hitDist = Math.max(threshold, clampEdgeWidth(edge.width) * 2.5);
    let prev = p1;
    for (let s = 1; s <= samples; s += 1) {
      const cur = cubicBezierPoint(p1, cp1, cp2, p2, s / samples);
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      const lenSq = dx * dx + dy * dy;
      const t =
        lenSq === 0
          ? 0
          : Math.max(0, Math.min(1, ((point.x - prev.x) * dx + (point.y - prev.y) * dy) / lenSq));
      const dist = Math.hypot(point.x - (prev.x + t * dx), point.y - (prev.y + t * dy));
      if (dist <= hitDist) {
        return { edge, handle: pickStretchHandle(point, geometry) };
      }
      prev = cur;
    }
  }
  return null;
}

export interface CanvasThemePalette {
  nodeBg: string;
  nodeBorder: string;
  edgeColor: string;
  selectionColor: string;
  scribbleColor: string;
  textPrimary: string;
  textSecondary: string;
  groupBg: string;
}

export function readCanvasThemePalette(
  el: HTMLElement | null,
  isLight: boolean,
): CanvasThemePalette {
  const cs = el ? getComputedStyle(el) : null;
  const pick = (name: string, fallback: string) =>
    cs?.getPropertyValue(name).trim() || fallback;
  return {
    nodeBg: pick("--cv-node-bg", isLight ? "#ffffff" : "#161618"),
    nodeBorder: pick("--cv-node-border", isLight ? "#d4d4d8" : "#2f2f35"),
    edgeColor: pick("--cv-edge", isLight ? "#71717a" : "#71717a"),
    selectionColor: pick("--cv-sel", "#7c3aed"),
    scribbleColor: pick("--cv-scribble", isLight ? "#111827" : "#f9fafb"),
    textPrimary: pick("--text-primary", isLight ? "#18181b" : "#e4e4e7"),
    textSecondary: pick("--text-secondary", isLight ? "#52525b" : "#a1a1aa"),
    groupBg: isLight ? "rgba(0, 0, 0, 0.03)" : "rgba(255, 255, 255, 0.03)",
  };
}

function getNodeOverviewLabel(node: CanvasNode): string {
  switch (node.type) {
    case "file": {
      const base = (node as CanvasFileNode).file.split("/").pop() || "";
      return base.replace(/\.md$/i, "");
    }
    case "text": {
      const text = (node as CanvasTextNode).text || "";
      const firstLine = text.split("\n").find((l) => l.trim()) || "";
      return firstLine.replace(/^#+\s*/, "").slice(0, 64);
    }
    case "link": {
      const url = cleanEmbedUrl(((node as CanvasLinkNode).url || "").replace(/#no-embed/g, "").trim());
      return getDisplayDomain(url) || url;
    }
    case "group": {
      const label = (node as CanvasGroupNode).label || "";
      const firstLine = label.split("\n").find((l) => l.trim()) || "";
      return firstLine.replace(/^#+\s*/, "").slice(0, 48);
    }
  }
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  if (radius <= 0.5) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y + h, radius);
  ctx.closePath();
}

export interface DrawCanvasSceneParams {
  viewport: { x: number; y: number; zoom: number };
  areaSize: { width: number; height: number };
  nodes: readonly CanvasNode[];
  nodeMap: ReadonlyMap<string, CanvasNode>;
  edges: readonly CanvasEdge[];
  scribbles: readonly CanvasScribbleStroke2D[];
  selectedEdges: ReadonlySet<string>;
  selectedScribbles: ReadonlySet<string>;
  skipDomNodeIds: ReadonlySet<string>;
  drawOverviewNodes: boolean;
  overrides?: ReadonlyMap<string, Partial<CanvasNode>>;
  palette: CanvasThemePalette;
  cullingPadding?: number;
}

/**
 * Draw edges, scribbles, and (when in Overview LOD) groups & card summaries
 * on a viewport-sized 2D canvas without inflating DOM or WebKitGTK backing stores.
 */
export function drawCanvasScene(
  ctx: CanvasRenderingContext2D,
  dpr: number,
  params: DrawCanvasSceneParams,
): void {
  const {
    viewport,
    areaSize,
    nodes,
    nodeMap,
    edges,
    scribbles,
    selectedEdges,
    selectedScribbles,
    skipDomNodeIds,
    drawOverviewNodes,
    overrides,
    palette,
    cullingPadding = 320,
  } = params;

  const width = Math.max(1, areaSize.width);
  const height = Math.max(1, areaSize.height);
  const z = Math.max(0.05, viewport.zoom);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.translate(viewport.x, viewport.y);
  ctx.scale(z, z);

  const visibleRect: Rect2D = {
    x: -viewport.x / z - cullingPadding,
    y: -viewport.y / z - cullingPadding,
    width: width / z + cullingPadding * 2,
    height: height / z + cullingPadding * 2,
  };

  const hairline = Math.max(1 / z, 1);

  if (drawOverviewNodes) {
    // 1. Background groups first
    for (let i = 0; i < nodes.length; i += 1) {
      const raw = nodes[i];
      if (raw.type !== "group" || skipDomNodeIds.has(raw.id)) continue;
      const g = overrides?.size ? resolveNodeBox(raw, overrides) : raw;
      if (!rectIntersects(g, visibleRect)) continue;

      const resolvedColor = resolveCanvasColor(g.color);
      const fill = resolvedColor
        ? colorWithAlpha(resolvedColor, g.opacity !== undefined ? g.opacity : 0.1)
        : palette.groupBg;
      const stroke = resolvedColor ? colorWithAlpha(resolvedColor, 0.72) : palette.nodeBorder;

      ctx.beginPath();
      drawRoundedRectPath(ctx, g.x, g.y, g.width, g.height, 8);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 1.5 * hairline;
      ctx.strokeStyle = stroke;
      ctx.stroke();

      const screenW = g.width * z;
      if (screenW >= 24) {
        const label = getNodeOverviewLabel(g);
        if (label) {
          const fontSize = Math.min(13 / z, Math.max(11 / z, 18));
          ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
          ctx.fillStyle = resolvedColor || palette.textPrimary;
          ctx.textBaseline = "bottom";
          ctx.textAlign = "left";
          ctx.fillText(label, g.x + 4 / z, g.y - 4 / z);
        }
      }
    }
  }

  // 2. Edges culled to viewport bounds
  for (let i = 0; i < edges.length; i += 1) {
    const edge = edges[i];
    const geometry = edgeGeometry(edge, nodeMap, overrides);
    if (!geometry) continue;
    const { p1, p2, cp1, cp2 } = geometry;
    const minX = Math.min(p1.x, p2.x, cp1.x, cp2.x);
    const minY = Math.min(p1.y, p2.y, cp1.y, cp2.y);
    const maxX = Math.max(p1.x, p2.x, cp1.x, cp2.x);
    const maxY = Math.max(p1.y, p2.y, cp1.y, cp2.y);
    if (
      !rectIntersects(
        { x: minX - 20, y: minY - 20, width: maxX - minX + 40, height: maxY - minY + 40 },
        visibleRect,
      )
    ) {
      continue;
    }

    const selected = selectedEdges.has(edge.id);
    const edgeWidth = clampEdgeWidth(edge.width);
    const color = selected ? palette.selectionColor : resolveCanvasColor(edge.color) || palette.edgeColor;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.bezierCurveTo(cp1.x, cp1.y, cp2.x, cp2.y, p2.x, p2.y);
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(selected ? edgeWidth + 1.2 : edgeWidth, 0.85 / z);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (edge.locked) {
      ctx.setLineDash([6, 4]);
      ctx.globalAlpha = 0.92;
    }
    ctx.stroke();

    if (edge.toEnd !== "none") {
      const arrowScale = Math.max(0.75, Math.min(2.25, edgeWidth / EDGE_DEFAULT_WIDTH));
      const angle = Math.atan2(p2.y - cp2.y, p2.x - cp2.x);
      ctx.save();
      ctx.translate(p2.x, p2.y);
      ctx.rotate(angle);
      ctx.scale(arrowScale, arrowScale);
      ctx.beginPath();
      ctx.moveTo(-7, -4.5);
      ctx.lineTo(0, 0);
      ctx.lineTo(-7, 4.5);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    }

    if (edge.label && z >= 0.45) {
      const mid = cubicBezierPoint(p1, cp1, cp2, p2, 0.5);
      const fontSize = Math.min(18, Math.max(12, 12 * Math.min(3, Math.max(1, 1 + (1 / z - 1) * 0.28))));
      ctx.font = `500 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      ctx.fillStyle = palette.textSecondary;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(edge.label, mid.x, mid.y - (8 + edgeWidth * 0.2));
    }
    ctx.restore();
  }

  // 3. Scribbles culled by bbox
  for (let i = 0; i < scribbles.length; i += 1) {
    const stroke = scribbles[i];
    const pts = stroke.points;
    if (!pts.length) continue;
    let sx0 = Infinity;
    let sy0 = Infinity;
    let sx1 = -Infinity;
    let sy1 = -Infinity;
    for (let j = 0; j < pts.length; j += 1) {
      const pt = pts[j];
      if (pt.x < sx0) sx0 = pt.x;
      if (pt.y < sy0) sy0 = pt.y;
      if (pt.x > sx1) sx1 = pt.x;
      if (pt.y > sy1) sy1 = pt.y;
    }
    if (
      !rectIntersects(
        { x: sx0 - stroke.width, y: sy0 - stroke.width, width: sx1 - sx0 + stroke.width * 2, height: sy1 - sy0 + stroke.width * 2 },
        visibleRect,
      )
    ) {
      continue;
    }

    const selected = selectedScribbles.has(stroke.id);
    ctx.save();
    ctx.beginPath();
    if (pts.length === 1) {
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[0].x + 0.01, pts[0].y);
    } else if (pts.length === 2) {
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
    } else {
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let j = 1; j < pts.length - 1; j += 1) {
        const p = pts[j];
        const next = pts[j + 1];
        ctx.quadraticCurveTo(p.x, p.y, (p.x + next.x) / 2, (p.y + next.y) / 2);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x, last.y);
    }
    ctx.strokeStyle = selected ? palette.selectionColor : stroke.color || palette.scribbleColor;
    ctx.lineWidth = stroke.width + (selected ? 1.15 : 0);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.globalAlpha = selected ? 1 : 0.92;
    ctx.stroke();
    ctx.restore();
  }

  // 4. Overview nodes (files, text cards, links)
  if (drawOverviewNodes) {
    for (let i = 0; i < nodes.length; i += 1) {
      const raw = nodes[i];
      if (raw.type === "group" || skipDomNodeIds.has(raw.id)) continue;
      const n = overrides?.size ? resolveNodeBox(raw, overrides) : raw;
      if (!rectIntersects(n, visibleRect)) continue;

      const resolvedColor = resolveCanvasColor(n.color);
      ctx.beginPath();
      drawRoundedRectPath(ctx, n.x, n.y, n.width, n.height, 8);
      ctx.fillStyle = palette.nodeBg;
      ctx.fill();
      ctx.lineWidth = hairline;
      ctx.strokeStyle = resolvedColor || palette.nodeBorder;
      ctx.stroke();

      const screenW = n.width * z;
      const screenH = n.height * z;
      if (screenW >= 34 && screenH >= 14) {
        const label = getNodeOverviewLabel(n);
        if (label) {
          const fontPx = Math.min(26, Math.max(10 / z, 11 / z));
          ctx.save();
          ctx.beginPath();
          ctx.rect(n.x + 6 / z, n.y + 2 / z, Math.max(0, n.width - 12 / z), Math.max(0, n.height - 4 / z));
          ctx.clip();
          ctx.font = `600 ${fontPx}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
          ctx.fillStyle = palette.textPrimary;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(label, n.x + n.width / 2, n.y + n.height / 2, Math.max(1, n.width - 12 / z));
          ctx.restore();
        }
      }
    }
  }
}

/** Paint minimap nodes onto a compact 2D canvas without thousands of SVG elements. */
export function drawMiniMapCanvas(
  canvas: HTMLCanvasElement,
  nodes: readonly CanvasNode[],
  world: Rect2D,
  width: number,
  height: number,
  isLight: boolean,
): void {
  const ctx = canvas.getContext?.("2d");
  if (!ctx) return;
  const dpr = typeof window !== "undefined" ? Math.max(1, Math.min(2, window.devicePixelRatio || 1)) : 1;
  const targetW = Math.round(width * dpr);
  const targetH = Math.round(height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const sx = width / Math.max(1, world.width);
  const sy = height / Math.max(1, world.height);
  const defaultFill = isLight ? "rgba(113, 113, 122, 0.3)" : "rgba(161, 161, 170, 0.3)";
  const lockedFill = "rgba(245, 158, 11, 0.38)";

  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    ctx.fillStyle = node.locked ? lockedFill : defaultFill;
    ctx.fillRect(
      (node.x - world.x) * sx,
      (node.y - world.y) * sy,
      Math.max(1.5, node.width * sx),
      Math.max(1.5, node.height * sy),
    );
  }
}
