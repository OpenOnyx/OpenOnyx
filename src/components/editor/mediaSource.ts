import type { FileEntry } from "../../types";

export type ImageAlignment = "left" | "center" | "right";
export interface MediaEdit {
  width?: number;
  alignment?: ImageAlignment;
  caption?: string;
  replacement?: string;
  crop?: "cover" | "contain";
  ox?: number;
  oy?: number;
}

const image = /\.(?:png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i;
const attachment = /\.(?:pdf|txt|rtf|csv|tsv|docx|xlsx|pptx|odt|ods|mp3|wav|m4a|ogg|mp4|webm|mov|zip)$/i;

export function assetKind(path: string) {
  if (image.test(path)) return "image";
  if (/\.pdf$/i.test(path)) return "pdf";
  return attachment.test(path) ? "attachment" : null;
}

// Only vault-relative files are eligible for original-file actions. Never trust
// absolute paths, URI schemes, encoded path separators, or dot segments.
export function assetPath(raw: string): string | null {
  if (!raw || raw.length > 1024) return null;
  const path = raw.trim().replace(/^<(.+)>$/, "$1").replace(/^vault:\/\/local\//i, "")
    .replace(/^\.\//, "").replace(/#page=\d+$/i, "");
  if (!assetKind(path) || /[\\:\x00-\x1f?#%<>"|[\]]/.test(path)) return null;
  if (path.split("/").some(part => !part || part.startsWith(".") || part.trim() !== part)) return null;
  return path;
}

export function vaultAssets(files: FileEntry[]): string[] {
  const paths: string[] = [];
  const collect = (entries: FileEntry[]) => {
    for (const entry of entries) {
      if (entry.isDirectory) collect(entry.children ?? []);
      else if (entry.path && assetPath(entry.path) === entry.path) paths.push(entry.path);
    }
  };
  collect(files);
  return paths;
}

export function resolveAsset(source: string, paths: string[]) {
  const path = assetPath(source);
  if (!path) return null;
  if (paths.includes(path)) return path;
  if (path.includes("/")) return null;
  const matches = paths.filter(item => item.endsWith("/" + path));
  return matches.length === 1 ? matches[0] : null;
}

export function presentation(value = "") {
  const alignment = /(?:^|[\s,|])align=(left|center|right)(?=$|[\s,|])/.exec(value);
  const caption = /(?:^|[\s,|])caption=([^\s,|]+)/.exec(value);
  let text = caption?.[1] ?? "";
  try { text = decodeURIComponent(text); } catch { /* Keep malformed user text readable. */ }
  return { alignment: (alignment?.[1] ?? "left") as ImageAlignment, caption: text };
}

function setToken(value: string, token: string, next: string, wiki: boolean) {
  const key = token === "w" ? "w(?:idth)?" : token;
  const regex = new RegExp("(^|[\\s,|])(" + key + "=)[^\\s,|]+", "i");
  if (regex.test(value)) {
    const changed = value.replace(regex, (_, sep, prefix) => next ? sep + prefix + next : "");
    return next ? changed : changed.replace(/^[,\s|]+/, "");
  }
  return next ? value + (value ? wiki ? "|" : " " : "") + token + "=" + next : value;
}

// Patch only the changed fields. Preserve Markdown titles, angle brackets,
// wiki aliases and the user's choice of an alt-width or title-width hint.
export function reviseImage(raw: string, edit: MediaEdit): string | null {
  const wiki = /^!\[\[([^|\]\n]+)(?:\|([^\]\n]*))?\]\]$/.exec(raw);
  const md = /^!\[([^\]\n]*)\]\((<[^>\n]+>|[^)\n"]+?)(?:(\s+)"([^"\n]*)")?\)$/.exec(raw);
  if (!wiki && !md) return null;
  let options = wiki?.[2] ?? md?.[4] ?? "";
  let alt = md?.[1] ?? "";
  let src = wiki?.[1] ?? md![2];
  if (edit.replacement !== undefined) {
    if (assetPath(edit.replacement) !== edit.replacement || !edit.replacement) return null;
    const old = assetPath(src);
    if (assetKind(edit.replacement) !== (old ? assetKind(old) : "image")) return null;
    src = !wiki && (src.startsWith("<") || /[ ()]/.test(edit.replacement))
      ? "<" + edit.replacement + ">" : edit.replacement;
  }
  if (edit.width !== undefined) {
    if (!Number.isFinite(edit.width)) return null;
    const width = String(Math.min(1400, Math.max(120, Math.round(edit.width))));
    const dimension = /(^|\|)\d{2,4}(?:x\d+)?(?=$|\|)/;
    if (wiki) options = dimension.test(options) ? options.replace(dimension, (_, sep) => sep + width)
      : options + (options ? "|" : "") + width;
    else if (!/(?:^|[\s,])w(?:idth)?=/i.test(options) && /(^|\|)\d{2,4}(?:x\d+)?$/.test(alt)) {
      alt = alt.replace(/\d{2,4}(?:x\d+)?$/, width);
    } else options = setToken(options, "w", width, false);
  }
  if (edit.crop) {
    options = setToken(options, "crop", edit.crop === "cover" ? "cover" : "", !!wiki);
    for (const prop of ["ox", "oy"] as const) {
      options = setToken(options, prop, edit.crop === "cover" && edit[prop] ? String(edit[prop]) : "", !!wiki);
    }
    options = options.replace(/^[,\s|]+|[,\s|]+$/g, "");
  }
  if (edit.alignment) {
    options = setToken(options, "align", edit.alignment === "left" ? "" : edit.alignment, !!wiki);
  }
  if (edit.caption !== undefined) {
    const caption = encodeURIComponent(edit.caption.trim()).replace(/\(/g, "%28").replace(/\)/g, "%29");
    options = setToken(options, "caption", caption, !!wiki);
  }
  if (wiki) return "![[" + src + (options ? "|" + options : "") + "]]";
  return "![" + alt + "](" + src + (options ? (md![3] || " ") + '"' + options + '"' : "") + ")";
}
