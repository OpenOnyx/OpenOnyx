import type { PDFDocumentProxy, PDFPageProxy, TextLayer } from 'pdfjs-dist';
import { ChevronDown, ChevronUp, PanelsLeftBottom, Search, X, createElement } from 'lucide';
import { consumeJump, getPosition, positionKey, quotePage, readMarks, relativeBox, type Box, type Mark } from './pdfStudyState';

export interface StudyOptions { path: string; vault: string; send(text: string): void }

export function createPdfStudy(options: StudyOptions, host: HTMLElement, toolbar: HTMLElement, viewport: HTMLElement) {
  const key = positionKey(options.vault, options.path);
  const abort = new AbortController();
  const { signal } = abort;
  let pdf: PDFDocumentProxy | undefined, marks: Mark[] = [], markKey = '';
  let observer: IntersectionObserver | undefined;
  let matches: number[] = [], index = 0, query = '', generation = 0;
  let searchTimer: number, saveTimer: number;
  let position = getPosition(key);
  let pages: HTMLElement[] = [];
  const layers = new Map<HTMLElement, TextLayer>();
  const create = (name: string) => {
    const el = document.createElement('div');
    el.className = name;
    return el;
  };
  function control(title: string, action: () => void, icon?: typeof Search) {
    const el = document.createElement('button');
    el.type = 'button'; el.title = title; el.setAttribute('aria-label', title);
    if (icon) el.append(createElement(icon, {width: 16, height: 16}));
    else el.textContent = title;
    el.onclick = action;
    return el;
  }
  const thumbs = create('pdf-thumbnails'), bar = create('pdf-find'), menu = create('pdf-selection');
  const status = document.createElement('span');
  const input = document.createElement('input');
  input.type = 'search'; input.placeholder = 'Find in PDF'; input.setAttribute('aria-label', input.placeholder);
  status.setAttribute('role', 'status');
  thumbs.hidden = bar.hidden = menu.hidden = true;
  const toggle = control('Page thumbnails', () => {
    thumbs.hidden = !thumbs.hidden;
    toggle.setAttribute('aria-expanded', String(!thumbs.hidden));
    if (!thumbs.hidden) {
      if (!thumbs.childElementCount) buildThumbnails();
      const selected = thumbs.children[position.page - 1] as HTMLElement;
      if (selected) thumbs.scrollTop = selected.offsetTop - 20;
    }
  }, PanelsLeftBottom);
  const find = control('Find in PDF', () => {
    bar.hidden = false; input.focus(); input.select();
  }, Search);
  const close = () => {
    input.value = ''; bar.hidden = true; reset(); find.focus();
  };
  toolbar.prepend(toggle, find);
  bar.append(input, status, control('Previous match', () => step(-1), ChevronUp),
    control('Next match', () => step(1), ChevronDown), control('Close search', close, X));
  host.insertBefore(bar, viewport);
  host.append(thumbs, menu);
  host.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault(); e.stopPropagation(); find.click();
    } else if (e.key === 'Escape' && !menu.hidden) {
      e.stopPropagation(); menu.hidden = true; viewport.focus();
    } else if (!bar.hidden && e.key === 'Escape') {
      e.stopPropagation(); close();
    }
  }, { capture: true, signal });
  function jump(number: number, offset = 0) {
    const el = pages[Math.min(pages.length, Math.max(1, number)) - 1];
    if (el) viewport.scrollTop = el.offsetTop + offset * el.offsetHeight;
  }
  window.addEventListener('openonyx:pdf-jump', e => {
    const target = (e as CustomEvent).detail;
    if (target.key === key) {
      position = { page: target.page, offset: 0 };
      if (pages.length) jump(target.page);
    }
  }, { signal });
  function save() {
    try { localStorage.setItem(key, JSON.stringify(position)); } catch { /* Optional cache. */ }
  }
  function track(number: number) {
    const el = pages[number - 1];
    if (!el || !el.offsetHeight) return;
    consumeJump(key); position = { page: number, offset: (viewport.scrollTop - el.offsetTop) / el.offsetHeight };
    thumbs.querySelector('[aria-current]')?.removeAttribute('aria-current');
    thumbs.children[number - 1]?.setAttribute('aria-current', 'page');
    clearTimeout(saveTimer); saveTimer = window.setTimeout(save, 250);
    menu.hidden = true;
  }
  function buildThumbnails() {
    if (!pdf) return;
    const doc = pdf;
    observer?.disconnect();
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const el = entry.target as HTMLButtonElement;
        if (!entry.isIntersecting || el.querySelector('canvas')) continue;
        const canvas = document.createElement('canvas');
        el.prepend(canvas);
        void doc.getPage(Number(el.value)).then(async page => {
          if (!el.isConnected) return;
          const view = page.getViewport({scale: 156 / page.getViewport({scale: 1}).width});
          canvas.width = view.width; canvas.height = Math.min(view.height, 400);
          await page.render({ canvas, viewport: view }).promise;
        }).catch(() => canvas.remove());
      }
    }, { root: thumbs });
    thumbs.replaceChildren();
    for (let i = 1; i <= doc.numPages; i++) {
      const el = control('Go to page ' + i, () => { jump(i); thumbs.hidden = true; toggle.setAttribute('aria-expanded', 'false'); });
      el.textContent = String(i); el.value = String(i);
      if (i === position.page) el.setAttribute('aria-current', 'page');
      thumbs.append(el); observer.observe(el);
    }
  }
  function persist(next: Mark[]) {
    try {
      localStorage.setItem(markKey, JSON.stringify(next));
      marks = next;
      pages.forEach(paint);
    } catch { menu.hidden = false; menu.textContent = 'Could not save highlights on this device.'; }
  }
  function box(el: HTMLElement, rect: Box, mark?: Mark) {
    const item = mark ? control('Remove highlight', () => persist(marks.filter(m => m !== mark))) : create('pdf-hit');
    if (mark) item.className = 'pdf-mark';
    Object.assign(item.style, { left: rect.x*100+'%', top: rect.y*100+'%', width: rect.w*100+'%', height: rect.h*100+'%' });
    el.append(item);
  }
  function paint(el: HTMLElement) {
    el.querySelectorAll('.pdf-mark,.pdf-hit').forEach(item => item.remove());
    if (!el.querySelector('canvas')) return;
    marks.filter(m => m.page === Number(el.dataset.page)).forEach(m => m.boxes.forEach(b => box(el,b,m)));
    if (!query) return;
    const spans = [...el.querySelectorAll<HTMLElement>('.pdf-text span')];
    for (const span of spans) {
      const text = (span.textContent ?? '').toLowerCase();
      if (!span.firstChild || !text.includes(query)) continue;
      const range = document.createRange();
      for (let at = text.indexOf(query); at >= 0; at = text.indexOf(query, at + query.length)) {
        if (at + query.length > (span.textContent ?? "").length) break;
        range.setStart(span.firstChild, at); range.setEnd(span.firstChild, at + query.length);
        const rect = relativeBox(range.getBoundingClientRect(), el.getBoundingClientRect());
        if (rect) box(el, rect);
      }
    }
  }
  function reset() {
    clearTimeout(searchTimer); generation++; matches = []; query = ''; index = 0;
    status.textContent = ''; pages.forEach(paint);
  }
  function step(by: number) {
    if (!matches.length) return;
    index = (index + by + matches.length) % matches.length;
    status.textContent = (index + 1) + ' / ' + matches.length + ' pages';
    jump(matches[index]);
    const hit = pages[matches[index] - 1]?.querySelector<HTMLElement>('.pdf-hit');
    if (hit) viewport.scrollTop += Math.max(0, hit.offsetTop - viewport.clientHeight / 3);
  }
  input.onkeydown = e => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
  };
  input.oninput = () => {
    reset();
    const id = generation, doc = pdf;
    query = input.value.trim().toLowerCase();
    if (!query || !doc) return;
    status.textContent = 'Searching…';
    searchTimer = window.setTimeout(async () => {
      const found: number[] = [];
      for (let n = 1; n <= doc.numPages; n++) {
        if (generation !== id) return;
        try {
          const page = await doc.getPage(n);
          const content = await page.getTextContent();
          const text = content.items.map(item => 'str' in item ? item.str : '').join(' ').replace(/\s+/g, ' ');
          if (text.toLowerCase().includes(query)) found.push(n);
        } catch { /* Continue after a page without usable text. */ }
      }
      if (id !== generation) return;
      matches = found; pages.forEach(paint);
      if (found.length) step(0); else status.textContent = 'No matches';
    }, 200);
  };
  document.addEventListener('selectionchange', () => {
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed || !viewport.contains(selection.anchorNode) ||
        !viewport.contains(selection.focusNode)) { menu.hidden = true; return; }
    const range = selection.getRangeAt(0);
    const text = selection.toString().trim();
    if (!text) return;
    const selected: Mark[] = [];
    for (const el of layers.keys()) {
      const layer = el.querySelector('.pdf-text');
      if (!layer || !range.intersectsNode(layer)) continue;
      const bounds = el.getBoundingClientRect();
      const boxes = [...range.getClientRects()].map(r => relativeBox(r, bounds)).filter((b): b is Box => !!b);
      if (boxes.length) selected.push({page: Number(el.dataset.page), boxes});
    }
    if (!selected.length) return;
    const start = Math.min(...selected.map(m => m.page));
    const bounds = range.getBoundingClientRect(), parent = host.getBoundingClientRect();
    menu.hidden = false;
    menu.replaceChildren(control('Highlight', () => { selection.removeAllRanges(); persist([...marks, ...selected]); }),
      control('Send to note', () => { selection.removeAllRanges(); options.send(quotePage(options.path, start, text)); }));
    menu.style.top = Math.max(4, Math.min(bounds.top - parent.top - 48, parent.height - 52)) + 'px';
    menu.style.left = Math.max(4, Math.min(bounds.left - parent.left, parent.width - menu.offsetWidth - 6)) + 'px';
  }, {signal});
  menu.onpointerdown = e => e.preventDefault();
  function remove(el: HTMLElement) {
    layers.get(el)?.cancel(); layers.delete(el);
    el.querySelectorAll('.pdf-text,.pdf-hit,.pdf-mark').forEach(item => item.remove());
  }
  return {
    track, remove,
    ready(doc: PDFDocumentProxy, elements: HTMLElement[]) {
      if (pdf !== doc) {
        reset(); pdf = doc;
        markKey = key + ':' + doc.fingerprints[0];
        marks = readMarks(markKey);
        if (!thumbs.hidden) buildThumbnails();
      }
      pages = elements;
      jump(position.page, position.offset); consumeJump(key);
    },
    async render(el: HTMLElement, current: PDFPageProxy, scale: number) {
      const { TextLayer } = await import('pdfjs-dist/legacy/build/pdf.mjs');
      if (!el.isConnected || !el.querySelector('canvas') || signal.aborted) return;
      const container = create('pdf-text');
      container.style.setProperty('--total-scale-factor', String(scale * current.userUnit));
      el.append(container);
      const layer = new TextLayer({ container, viewport: current.getViewport({scale}), textContentSource: current.streamTextContent() });
      layers.set(el, layer);
      await layer.render();
      if (layers.get(el) === layer) paint(el);
    },
    clear() {
      pages = []; menu.hidden = true;
      for (const el of layers.keys()) remove(el);
    },
    dispose() {
      abort.abort(); observer?.disconnect(); clearTimeout(saveTimer); clearTimeout(searchTimer); generation++;
      if (pdf) save();
    },
  };
}
