import { useEffect, useState } from "react";

/**
 * Subscribe to debounced note content broadcasts for the active path so leaf
 * panels update while typing without forcing a full App root re-render.
 */
export function useLiveNoteContent(
  path: string | null | undefined,
  propContent: string,
): string {
  const [live, setLive] = useState<{ path: string; content: string } | null>(null);

  useEffect(() => {
    setLive(null);
  }, [path, propContent]);

  useEffect(() => {
    if (!path || path.startsWith("__")) return;
    const onContentChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: string; content?: string }>).detail;
      if (detail?.path === path && typeof detail.content === "string") {
        setLive({ path, content: detail.content });
      }
    };
    window.addEventListener("openonyx:note-content-changed", onContentChanged as EventListener);
    return () => {
      window.removeEventListener("openonyx:note-content-changed", onContentChanged as EventListener);
    };
  }, [path]);

  return live && live.path === path ? live.content : propContent;
}
