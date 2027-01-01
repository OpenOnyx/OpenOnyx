export type Paper = "Letter" | "A4";
export type ExportStyle = {
  paper: Paper; margin: number; size: number; serif: boolean; tone: "Paper" | "Warm" | "Onyx"; chapters: boolean;
};

export const initialStyle: ExportStyle = { paper:"Letter", margin:18, size:12, serif:false, tone:"Paper", chapters:false };

export function sheetGeometry(style: ExportStyle) {
  const [w,h] = style.paper === "A4" ? [210,297] : [215.9,279.4];
  const width = Math.round(w * 96 / 25.4), height = Math.round(h * 96 / 25.4);
  const margin = Math.round(style.margin * 96 / 25.4);
  return { width, height, margin, column:width - 2 * margin, contentHeight:height - 2 * margin };
}

// Screen columns and printed pages share one sanitized document and typography.
export function stylePages(html: string, style: ExportStyle, preview: boolean) {
  const { width, height, margin, column, contentHeight } = sheetGeometry(style);
  const dark = style.tone === "Onyx";
  const background = dark ? "#1b1e1d" : style.tone === "Warm" ? "#faf4e7" : "#fff";
  const face = style.serif ? 'Georgia, "Times New Roman", serif' : 'Inter, Arial, sans-serif';
  const css = `
    @page { size: ${style.paper}; margin: ${style.margin}mm; background: ${background}; }
    html,body { background:${background}; color:${dark ? "#e8ede9" : "#242424"}; }
    body { font-family:${face}; font-size:${style.size}pt; overflow-wrap:anywhere; }
    main { max-width:none; }
    h1,h2,h3,h4,h5,h6 { color: inherit; break-after:avoid; }
    h1 { font-size:2em; } h2 { font-size:1.45em; padding-bottom:.3em; } h3 { font-size:1.2em; }
    tr, img { break-inside: avoid; }
    img { max-height:${contentHeight}px; object-fit:contain; }
    pre,td,th { white-space:pre-wrap; overflow-wrap:anywhere; }
    table { font-size:.9em; }
    ${dark ? "th, td, tr, :not(pre)>code, pre, blockquote { color:#ecefec; background:#242827; border-color:#464b49; } a,.internal-link {color:#7be1bd;}" : ""}
    ${style.chapters ? "main > h2:not(:first-child) { break-before:"+(preview ? "column" : "page")+"; }" : ""}
    ${preview ? `
      html { overflow:hidden; width:${width}px; height:${height}px; }
      body { margin:${margin}px; }
      main { display:block; margin:0; width:${column}px; height:${contentHeight}px; column-width:${column}px;
        column-fill:auto; column-gap:0; overflow:hidden; }
    ` : ""}
  `;
  const restriction = preview ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob: vault: asset:; style-src 'unsafe-inline'">` : "";
  return html.replace("<head>", "<head>" + restriction).replace("</head>", "<style>" + css + "</style></head>");
}
