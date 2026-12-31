import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AlignCenter, AlignLeft, AlignRight, Image, Search, X } from "lucide-react";
import { getAPI } from "../../utils/api";
import { formatShortImageSrc } from "../../utils/resolveImageSrc";
import type { MediaRequest } from "./mediaControls";
import { assetKind, assetPath, resolveAsset, vaultAssets, type ImageAlignment, type MediaEdit } from "./mediaSource";

interface MediaProps {
  host: React.RefObject<HTMLDivElement | null>;
  onReveal?: (path: string) => void;
  onOpen?: (path: string) => void;
  onOpenPdf?: (path: string) => void;
  onError?: (message: string, type: "error") => void;
}

export function MediaInspector({ host, onReveal, onOpen, onOpenPdf, onError }: MediaProps) {
  const [request, setRequest] = useState<MediaRequest>();
  const callbacks = useRef({ onReveal, onOpen, onOpenPdf, onError });
  callbacks.current = { onReveal, onOpen, onOpenPdf, onError };
  useEffect(() => {
    const pane = host.current;
    if (!pane) return;
    let current = true;
    const handle = async (event: Event) => {
      const detail = (event as CustomEvent<MediaRequest>).detail;
      if (!detail?.opener || event.target !== detail.opener || !pane.contains(detail.opener)) return;
      if (detail.operation === "edit" && detail.commit) {
        setRequest(detail);
        return;
      }
      if (!assetPath(detail.source)) return;
      try {
        const files = await getAPI().getFileTree();
        if (!current || !pane.contains(detail.opener)) return;
        const path = resolveAsset(detail.source, vaultAssets(files));
        if (!path) {
          callbacks.current.onError?.("Couldn’t locate a unique file in this Library.", "error");
          return;
        }
        if (detail.operation === "reveal") callbacks.current.onReveal?.(path);
        else if (detail.operation === "open") {
          if (assetKind(path) === "pdf") callbacks.current.onOpenPdf?.(path);
          else callbacks.current.onOpen?.(path);
        }
      } catch {
        if (current) callbacks.current.onError?.("Couldn’t open this attachment.", "error");
      }
    };
    pane.addEventListener("studio:media-action", handle);
    return () => { current = false; pane.removeEventListener("studio:media-action", handle); };
  }, [host]);
  return request ? <ImageOptions request={request} close={() => setRequest(undefined)} /> : null;
}

function ImageOptions({ request, close }: { request: MediaRequest; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [alignment, setAlignment] = useState<ImageAlignment>(request.alignment ?? "left");
  const [caption, setCaption] = useState(request.caption ?? "");
  const [replacement, setReplacement] = useState<string>();
  const [choosing, setChoosing] = useState(false);
  const [images, setImages] = useState<string[]>();
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector<HTMLInputElement>("[aria-label=Caption]")?.focus({ preventScroll: true });
    return () => {
      el.close();
      if (request.opener.isConnected) request.opener.focus({ preventScroll: true });
    };
  }, [request]);

  useEffect(() => {
    if (!choosing || images) return;
    let active = true;
    void getAPI().getFileTree().then(files => {
      if (active) setImages(vaultAssets(files).filter(path => assetKind(path) === "image"));
    }).catch(() => {
      if (active) { setChoosing(false); setError("Couldn’t load images from this Library."); }
    });
    return () => { active = false; };
  }, [choosing, images]);

  function apply() {
    const patch: MediaEdit = {};
    if (caption !== request.caption) patch.caption = caption;
    if (alignment !== request.alignment) patch.alignment = alignment;
    if (replacement && images?.includes(replacement)) patch.replacement = replacement;
    if (!Object.keys(patch).length || request.commit?.(patch)) close();
    else setError("This image changed. Reopen its options and try again.");
  }
  const choices = images?.filter(path => path.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 60);

  return <dialog className="note-image-options" aria-label="Image options" ref={dialog}
    onCancel={event => { event.preventDefault(); close(); }}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (choosing) setChoosing(false);
        else close();
      }
      if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
        event.preventDefault();
        if (event.repeat) return;
        if (choosing && choices?.length) { setReplacement(choices[0]); setChoosing(false); }
        else if (!choosing) apply();
      }
    }}>
    <header>
      <h2>Image options</h2>
      <button type="button" aria-label="Close image options" onClick={close}><X size={17} /></button>
    </header>
    <div className="image-source">
      <Image size={17} aria-hidden />
      <span>{replacement ?? formatShortImageSrc(request.source)}</span>
      <button type="button" onClick={() => {
        setError(""); setQuery(""); setChoosing(!choosing);
      }}>{choosing ? "Back" : "Replace…"}</button>
    </div>
    {choosing ? <>
      <label className="media-search"><Search size={15} aria-hidden />
        <input autoFocus aria-label="Search Library images" placeholder="Search Library images…"
          value={query} onChange={e => setQuery(e.target.value)} />
      </label>
      <div className="image-options-list">
        {choices?.map(path => <button type="button" key={path} onClick={() => {
          setReplacement(path); setChoosing(false);
        }}>{path}</button>)}
        {!choices?.length && <p role="status">{images ? "No matching images in this Library." : "Loading images…"}</p>}
      </div>
    </> : <>
      <div className="image-align" role="group" aria-label="Image alignment">
        {([["left", AlignLeft], ["center", AlignCenter], ["right", AlignRight]] as const).map(([value, Icon]) =>
          <button type="button" key={value} aria-pressed={alignment === value} aria-label={"Align " + value}
            onClick={() => setAlignment(value)}><Icon size={15} />{value}</button>)}
      </div>
      <label className="image-caption-label">Caption
        <input aria-label="Caption" placeholder="Add a caption (optional)" maxLength={500} value={caption}
          onChange={e => setCaption(e.target.value)} />
      </label>
      <footer>
        <button type="button" onClick={close}>Cancel</button>
        <button type="button" onClick={apply}>Apply</button>
      </footer>
    </>}
    {error && <p role="alert">{error}</p>}
  </dialog>;
}
