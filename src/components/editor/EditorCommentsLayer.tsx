import React, { useMemo, useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { EditorView } from "@codemirror/view";
import { X } from "lucide-react";
import type { NoteComment, PendingComment } from "../../types/comments";
import { CommentInputBox, CommentCard, CommentBadge } from "./CommentComponents";

interface EditorCommentsLayerProps {
  view: EditorView | null;
  containerEl?: HTMLElement | null;
  isReadMode?: boolean;
  sourceText?: string;
  comments: NoteComment[];
  pendingComment: PendingComment | null;
  activeCommentId: string | null;
  onSaveComment: (text: string, image?: string) => void;
  onCancelPending: () => void;
  onSelectComment: (commentId: string) => void;
  onResolveComment?: (commentId: string) => void;
  onDeleteComment: (commentId: string) => void;
  onEditComment: (commentId: string, content: string, image?: string) => void;
  onReplyComment: (commentId: string, content: string, image?: string) => void;
}

/**
 * Returns the document-relative vertical pixel coordinate for a given position
 * within view.scrollDOM. Uses coordsAtPos when available for visual accuracy
 * (accounts for wrapping, zoom, font size), with lineBlockAt fallback.
 */
function getLineTopForPos(view: EditorView, pos: number): number {
  if (!view || !view.state || !view.state.doc) return 20;
  const docLength = view.state.doc.length;
  const clampedPos = Math.max(0, Math.min(pos, docLength));

  try {
    const coords = view.coordsAtPos(clampedPos);
    if (coords && view.scrollDOM) {
      const scrollRect = view.scrollDOM.getBoundingClientRect();
      const topInScroller = coords.top - scrollRect.top + view.scrollDOM.scrollTop;
      if (Number.isFinite(topInScroller) && topInScroller >= 0) {
        return topInScroller;
      }
    }
  } catch {
    // fallback to lineBlockAt below
  }

  try {
    const block = view.lineBlockAt(clampedPos);
    return Math.max(8, block.top);
  } catch {
    return 20;
  }
}

function isTableRowText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.includes("|")) return false;
  if (trimmed.startsWith("|") && trimmed.endsWith("|")) return true;
  return /^[^|]+\|[^|]+/.test(trimmed);
}

function findTableRange(doc: any, lineNumber: number): { start: number; end: number } | null {
  if (lineNumber < 1 || lineNumber > doc.lines || !isTableRowText(doc.line(lineNumber).text)) return null;

  let start = lineNumber;
  while (start > 1 && isTableRowText(doc.line(start - 1).text)) start--;

  let end = lineNumber;
  while (end < doc.lines && isTableRowText(doc.line(end + 1).text)) end++;

  if (end - start < 1) return null;
  return { start, end };
}

interface LineCommentGroup {
  lineNumber: number;
  comments: NoteComment[];
  targetTop: number;
}

interface LayoutItem {
  key: string;
  isPending: boolean;
  comment?: NoteComment;
  targetTop: number;
  computedTop: number;
}

function getCommentImagePresence(comment: NoteComment): boolean {
  return Boolean(
    comment.image ||
      comment.content?.startsWith("data:image/") ||
      /!\[(.*?)\]\((data:image\/[^)]+|https?:\/\/[^)]+|blob:[^)]+)\)/.test(comment.content || ""),
  );
}

function shouldCollapseWideComment(comment: NoteComment, _isActive: boolean): boolean {
  const replyCount = comment.replies?.length || 0;
  const textLength = comment.content?.replace(/<[^>]*>/g, "").length || 0;
  const blockCount = comment.content?.match(/<(?:p|div|br|li)\b/gi)?.length || 0;
  return getCommentImagePresence(comment) || replyCount > 0 || textLength > 80 || blockCount > 1;
}

function estimateWideCommentHeight(comment: NoteComment, isActive: boolean): number {
  if (shouldCollapseWideComment(comment, isActive)) return 118;

  const replyCount = comment.replies?.length || 0;
  const textLength = comment.content?.replace(/<[^>]*>/g, "").length || 0;
  const replyImageCount = (comment.replies || []).filter((reply) =>
    Boolean(reply.image || reply.content?.startsWith("data:image/")),
  ).length;
  return 78 + Math.min(120, Math.ceil(textLength / 42) * 20) + (getCommentImagePresence(comment) ? 238 : 0) + replyCount * 72 + replyImageCount * 170;
}

export const EditorCommentsLayer: React.FC<EditorCommentsLayerProps> = (props) => {
  // Empty overlays must not subscribe to scrolling or measure the document.
  if (!props.pendingComment && !props.comments.some((comment) => !comment.resolved)) return null;
  return <ActiveEditorCommentsLayer {...props} />;
};

const ActiveEditorCommentsLayer: React.FC<EditorCommentsLayerProps> = ({
  view,
  containerEl,
  isReadMode = false,
  sourceText,
  comments,
  pendingComment,
  activeCommentId,
  onSaveComment,
  onCancelPending,
  onSelectComment,
  onDeleteComment,
  onEditComment,
  onReplyComment,
}) => {
  // Update tick to trigger re-measurement when doc, font size, content width, or viewport changes
  const [layoutTick, setLayoutTick] = useState(0);
  const [openPopoverLine, setOpenPopoverLine] = useState<number | null>(null);
  const [hoveredCommentId, setHoveredCommentId] = useState<string | null>(null);
  const [measuredCardHeights, setMeasuredCardHeights] = useState<Record<string, number>>({});

  const targetScrollEl = isReadMode && containerEl ? containerEl : (view?.scrollDOM || containerEl || null);

  // Re-measure real card heights after expand/collapse so following cards move
  // out of the way instead of relying on a stale content-length estimate.
  useLayoutEffect(() => {
    if (!targetScrollEl) return;

    const cardNodes = Array.from(targetScrollEl.querySelectorAll<HTMLElement>(".cm-wide-comment-card"));
    const updateHeights = () => {
      const next: Record<string, number> = {};
      for (const node of cardNodes) {
        const key = node.dataset.commentId;
        if (key) next[key] = node.offsetHeight;
      }

      setMeasuredCardHeights((current) => {
        const keys = Object.keys(next);
        if (keys.length === Object.keys(current).length && keys.every((key) => current[key] === next[key])) {
          return current;
        }
        return next;
      });
    };

    updateHeights();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateHeights);
    cardNodes.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [targetScrollEl, isReadMode, comments, pendingComment, activeCommentId, layoutTick]);

  const hasRenderableComments = comments.length > 0 || Boolean(pendingComment);

  useEffect(() => {
    if (!targetScrollEl || !hasRenderableComments) return;

    let frame = 0;
    const handleUpdate = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        setLayoutTick((t) => (t + 1) % 10000);
      });
    };

    // Preview anchors are document-relative and move with their scroll parent.
    // Only the virtualized editor needs to refine anchors as its viewport moves.
    if (!isReadMode) targetScrollEl.addEventListener("scroll", handleUpdate, { passive: true });
    window.addEventListener("resize", handleUpdate, { passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => handleUpdate());
      ro.observe(targetScrollEl);
      if (view?.contentDOM) ro.observe(view.contentDOM);
      const previewChild = targetScrollEl.querySelector(".markdown-preview");
      if (previewChild) ro.observe(previewChild);
    }

    const previewChild = isReadMode ? targetScrollEl.querySelector(".markdown-preview") : null;
    const mutationObserver = previewChild && typeof MutationObserver !== "undefined"
      ? new MutationObserver(handleUpdate)
      : null;
    if (previewChild && mutationObserver) {
      mutationObserver.observe(previewChild, { childList: true, subtree: true });
    }

    return () => {
      targetScrollEl.removeEventListener("scroll", handleUpdate);
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", handleUpdate);
      ro?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [targetScrollEl, view, isReadMode, hasRenderableComments]);

  // If an active comment is selected, open its popover in compact mode
  useEffect(() => {
    if (!activeCommentId) return;
    const comment = comments.find((c) => c.id === activeCommentId);
    if (!comment) return;
    try {
      if (view) {
        const docLength = view.state.doc.length;
        const line = view.state.doc.lineAt(Math.max(0, Math.min(comment.from, docLength)));
        setOpenPopoverLine(line.number);
      } else {
        setOpenPopoverLine(1);
      }
    } catch {
      setOpenPopoverLine(1);
    }
  }, [activeCommentId, comments, view]);

  // Close compact popover on Escape or click outside
  useEffect(() => {
    if (openPopoverLine === null) return;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (
        !target.closest(".cm-comment-popover") &&
        !target.closest(".cm-comment-badge")
      ) {
        setOpenPopoverLine(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenPopoverLine(null);
      }
    };
    document.addEventListener("pointerdown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openPopoverLine]);

  useEffect(() => {
    const handleHoverComment = (e: Event) => {
      const custom = e as CustomEvent<{ commentId: string | null }>;
      setHoveredCommentId(custom.detail?.commentId || null);
    };

    window.addEventListener("openonyx:hover-comment", handleHoverComment);
    return () => {
      window.removeEventListener("openonyx:hover-comment", handleHoverComment);
    };
  }, []);

  // Compute line top in either Editor mode or Read Mode
  const getLineTop = (pos: number, commentId?: string, isPending?: boolean): number => {
    // 1. If it's a pending comment and we have a valid targetTop, always honor it
    if (isPending && pendingComment?.targetTop && pendingComment.targetTop > 0) {
      return pendingComment.targetTop;
    }

    const scrollEl = targetScrollEl || (view?.scrollDOM ?? null);

    // 2. If a comment highlight mark exists in the DOM, compute its exact visual position
    // (Works in BOTH Read Mode and Editor Mode!)
    if (scrollEl && commentId) {
      const mark = scrollEl.querySelector(`.cm-comment-highlight[data-comment-id="${commentId}"]`);
      if (mark) {
        const cRect = scrollEl.getBoundingClientRect();
        const mRect = mark.getBoundingClientRect();
        return Math.max(8, mRect.top - cRect.top + scrollEl.scrollTop);
      }
    }

    // 3. If pending mark exists in DOM
    if (scrollEl && isPending) {
      const pendingMark = scrollEl.querySelector(".cm-comment-highlight.cm-comment-pending");
      if (pendingMark) {
        const cRect = scrollEl.getBoundingClientRect();
        const mRect = pendingMark.getBoundingClientRect();
        return Math.max(8, mRect.top - cRect.top + scrollEl.scrollTop);
      }
    }

    // 4. In Read Mode, estimate within the visible note content, excluding
    // the large bottom padding used for the floating dock. The scroller's
    // scrollHeight also includes this overlay and must never be used here.
    if (isReadMode && scrollEl) {
      const docLen = view?.state?.doc?.length || sourceText?.length || 1;
      const ratio = Math.max(0, Math.min(1, pos / docLen));
      const preview = scrollEl.querySelector<HTMLElement>(".markdown-preview");
      const scrollRect = scrollEl.getBoundingClientRect();
      const previewRect = preview?.getBoundingClientRect();
      const firstBlock = preview?.firstElementChild?.getBoundingClientRect();
      const lastBlock = preview?.lastElementChild?.getBoundingClientRect();
      const contentStart = firstBlock && firstBlock.height > 0
        ? firstBlock.top - scrollRect.top + scrollEl.scrollTop
        : previewRect ? previewRect.top - scrollRect.top + scrollEl.scrollTop : 20;
      const contentEnd = lastBlock && lastBlock.height > 0
        ? lastBlock.bottom - scrollRect.top + scrollEl.scrollTop
        : contentStart + (preview?.offsetHeight || scrollEl.clientHeight || 600);
      return Math.max(20, contentStart + ratio * Math.max(0, contentEnd - contentStart));
    }

    // 5. In Editor Mode, check if pos is inside a table line
    if (view && scrollEl) {
      try {
        const docLength = view.state.doc.length;
        const clampedPos = Math.max(0, Math.min(pos, docLength));
        const line = view.state.doc.lineAt(clampedPos);
        const lineNum = line.number;
        const tableRange = findTableRange(view.state.doc, lineNum);
        if (tableRange) {
          const tableStartLine = view.state.doc.line(tableRange.start);
          const tableWrappers = Array.from(scrollEl.querySelectorAll<HTMLElement>(".cm-live-table-wrapper"));
          let matchingWrapper: HTMLElement | null = null;
          for (const w of tableWrappers) {
            const wPos = view.posAtDOM(w);
            if (wPos >= tableStartLine.from && wPos <= view.state.doc.line(tableRange.end).to) {
              matchingWrapper = w;
              break;
            }
          }
          if (matchingWrapper) {
            const tableEl = matchingWrapper.querySelector("table");
            if (tableEl) {
              if (lineNum === tableRange.start) {
                const headerTr = tableEl.querySelector("thead tr");
                if (headerTr) {
                  const r = headerTr.getBoundingClientRect();
                  const cRect = scrollEl.getBoundingClientRect();
                  return Math.max(8, r.top - cRect.top + scrollEl.scrollTop);
                }
              } else if (lineNum >= tableRange.start + 2) {
                const bodyRowIdx = lineNum - (tableRange.start + 2);
                const bodyTrs = tableEl.querySelectorAll("tbody tr");
                const targetTr = bodyTrs[bodyRowIdx] || bodyTrs[bodyTrs.length - 1];
                if (targetTr) {
                  const r = targetTr.getBoundingClientRect();
                  const cRect = scrollEl.getBoundingClientRect();
                  return Math.max(8, r.top - cRect.top + scrollEl.scrollTop);
                }
              }
            }
          }
        }
      } catch {
        // fallback to getLineTopForPos below
      }

      return getLineTopForPos(view, pos);
    }

    return 20;
  };

  // Space calculation: check if there is room for full 300px cards in the right margin
  const spaceInfo = useMemo(() => {
    if (!targetScrollEl) {
      return { hasEnoughSpace: false, rightMargin: 0 };
    }
    const scrollerRect = targetScrollEl.getBoundingClientRect();
    const contentChild =
      (isReadMode ? targetScrollEl.querySelector(".markdown-preview") : view?.contentDOM) ||
      targetScrollEl.firstElementChild;
    const contentRect = contentChild ? contentChild.getBoundingClientRect() : scrollerRect;
    const rightMargin = scrollerRect.right - contentRect.right;
    return {
      hasEnoughSpace: rightMargin >= 320,
      rightMargin,
    };
  }, [targetScrollEl, view, isReadMode, layoutTick]);

  // Compact mode groups by line (Image 1)
  const lineGroups = useMemo<LineCommentGroup[]>(() => {
    if (!targetScrollEl) return [];
    const docLength = view?.state?.doc?.length || sourceText?.length || 0;
    const map = new Map<number, { comments: NoteComment[]; targetTop: number }>();

    for (const c of comments) {
      if (c.resolved) continue;
      let lineNum = 1;
      try {
        if (view) {
          const line = view.state.doc.lineAt(Math.max(0, Math.min(c.from, docLength)));
          lineNum = line.number;
        } else if (sourceText) {
          lineNum = sourceText.slice(0, Math.max(0, Math.min(c.from, docLength))).split("\n").length;
        } else {
          lineNum = Math.floor(c.from / 80) + 1;
        }
      } catch {
        lineNum = 1;
      }

      const top = getLineTop(c.from, c.id);
      // Group comments with matching line or close vertical distance
      let grouped = false;
      for (const [existingLine, data] of map.entries()) {
        if (existingLine === lineNum || Math.abs(data.targetTop - top) < 22) {
          data.comments.push(c);
          grouped = true;
          break;
        }
      }

      if (!grouped) {
        map.set(lineNum, { comments: [c], targetTop: top });
      }
    }

    return Array.from(map.entries())
      .map(([lineNum, data]) => ({
        lineNumber: lineNum,
        comments: data.comments,
        targetTop: data.targetTop,
      }))
      .sort((a, b) => a.targetTop - b.targetTop);
  }, [targetScrollEl, view, sourceText, comments, isReadMode, layoutTick]);

  useEffect(() => {
    if (!isReadMode || !activeCommentId) return;
    const group = lineGroups.find((item) => item.comments.some((comment) => comment.id === activeCommentId));
    if (group) setOpenPopoverLine(group.lineNumber);
  }, [isReadMode, activeCommentId, lineGroups]);

  // Wide mode layout items with vertical collision avoidance (Image 3)
  const wideLayoutItems = useMemo<LayoutItem[]>(() => {
    if (!targetScrollEl) return [];

    const items: LayoutItem[] = [];

    // Existing active comments
    for (const c of comments) {
      if (c.resolved) continue;
      const targetTop = getLineTop(c.from, c.id);
      items.push({
        key: c.id,
        isPending: false,
        comment: c,
        targetTop,
        computedTop: targetTop,
      });
    }

    // Pending draft comment
    if (pendingComment) {
      const targetTop = getLineTop(pendingComment.from, undefined, true);
      items.push({
        key: "pending-comment",
        isPending: true,
        targetTop,
        computedTop: targetTop,
      });
    }

    // Sort ascending by targetTop
    items.sort((a, b) => a.targetTop - b.targetTop);

    // Collision avoidance: ensure adjacent cards don't overlap vertically
    let currentY = 16;
    const MIN_GAP = 12;

    for (const item of items) {
      const desiredY = Math.max(16, item.targetTop);
      const actualY = Math.max(desiredY, currentY);
      item.computedTop = actualY;

      const estimatedHeight = item.isPending
        ? 170
        : item.comment
          ? measuredCardHeights[item.comment.id] || estimateWideCommentHeight(item.comment, item.comment.id === activeCommentId)
          : 90;
      currentY = actualY + estimatedHeight + MIN_GAP;
    }

    return items;
  }, [targetScrollEl, view, sourceText, comments, pendingComment, activeCommentId, isReadMode, layoutTick, measuredCardHeights]);

  if (!targetScrollEl) return null;
  const hasComments = comments.some((c) => !c.resolved);
  if (!hasComments && !pendingComment) return null;

  // Dense comments cannot all fit beside their anchors as full cards. Use
  // anchored badges instead of pushing later cards below the note.
  const isCompactMode = !spaceInfo.hasEnoughSpace || (isReadMode && wideLayoutItems.some(
    (item) => item.computedTop - item.targetTop > 80,
  ));

  const content = (
    <div
      className="cm-comments-layer pointer-events-none absolute left-0 right-0 top-0 z-[40]"
      style={{ height: "100%" }}
    >
      {/* ── Compact Mode (Image 1): Line Badges + Click-to-Open Popover ── */}
      {isCompactMode && (
        <>
          {lineGroups.map((group) => {
            const isPopoverOpen = openPopoverLine === group.lineNumber;
            return (
              <div
                key={`badge-line-${group.lineNumber}`}
                className="pointer-events-auto absolute right-[14px] transition-all duration-150 ease-out"
                style={{ top: `${group.targetTop}px` }}
              >
                <CommentBadge
                  count={group.comments.length}
                  isActive={isPopoverOpen}
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenPopoverLine(isPopoverOpen ? null : group.lineNumber);
                  }}
                />

                {/* Popover shown ONLY when clicked (Image 1 requirement) */}
                {isPopoverOpen && (
                  <div
                    className="cm-comment-popover pointer-events-auto absolute right-0 top-7 z-[60] flex w-[310px] flex-col gap-2 transition-all"
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <div className="flex justify-end">
                      <button
                        type="button"
                        title="Close"
                        className="flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        onClick={() => setOpenPopoverLine(null)}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="flex flex-col gap-2">
                      {group.comments.map((c) => (
                        <div key={c.id}>
                          <CommentCard
                            comment={c}
                            isActive={c.id === activeCommentId}
                            isTargetHovered={hoveredCommentId === c.id}
                            onSelect={() => {
                              onSelectComment(c.id);
                              if (view && !isReadMode) {
                                try {
                                  view.dispatch({
                                    selection: { anchor: c.from },
                                    scrollIntoView: true,
                                  });
                                } catch {}
                              }
                            }}
                            onDelete={() => onDeleteComment(c.id)}
                            onEdit={(text, img) => onEditComment(c.id, text, img)}
                            onReply={(text, img) => onReplyComment(c.id, text, img)}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {/* Pending Comment Input in Compact Mode */}
          {pendingComment && (
            <div
              className="pointer-events-auto absolute right-[14px] z-[65] transition-all duration-150 ease-out"
              style={{
                top: `${getLineTop(pendingComment.from, undefined, true)}px`,
              }}
            >
              <CommentInputBox
                initialImage={pendingComment.image}
                onSubmit={(text, img) => onSaveComment(text, img)}
                onCancel={onCancelPending}
                autoFocus
              />
            </div>
          )}
        </>
      )}

      {/* ── Wide Mode (Image 3): Full Cards in Right Margin ── */}
      {!isCompactMode && (
        <>
          {wideLayoutItems.map((item) => {
            if (item.isPending) {
              return (
                <div
                  key="pending-comment"
                  className="pointer-events-auto absolute right-[20px] transition-all duration-150 ease-out"
                  style={{ top: `${item.computedTop}px` }}
                >
                  <CommentInputBox
                    initialImage={pendingComment?.image}
                    onSubmit={(text, img) => onSaveComment(text, img)}
                    onCancel={onCancelPending}
                    autoFocus
                  />
                </div>
              );
            }

            if (item.comment) {
              const c = item.comment;
              const isActive = c.id === activeCommentId;
              return (
                <div
                  key={c.id}
                  className="cm-wide-comment-card pointer-events-auto absolute right-[20px] transition-all duration-200 ease-out"
                  data-comment-id={c.id}
                  style={{ top: `${item.computedTop}px` }}
                >
                  <CommentCard
                    comment={c}
                    isActive={isActive}
                    isTargetHovered={hoveredCommentId === c.id}
                    onSelect={() => {
                      onSelectComment(c.id);
                      if (view && !isReadMode) {
                        try {
                          view.dispatch({
                            selection: { anchor: c.from },
                            scrollIntoView: true,
                          });
                        } catch {}
                      }
                    }}
                    onDelete={() => onDeleteComment(c.id)}
                    onEdit={(text, img) => onEditComment(c.id, text, img)}
                    onReply={(text, img) => onReplyComment(c.id, text, img)}
                    defaultCollapsed={shouldCollapseWideComment(c, isActive)}
                  />
                </div>
              );
            }

            return null;
          })}
        </>
      )}
    </div>
  );

  return createPortal(content, targetScrollEl);
};
