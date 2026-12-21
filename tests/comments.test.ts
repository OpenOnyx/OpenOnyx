// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  getCurrentUser,
  formatRelativeTime,
  addComment,
  loadComments,
  deleteComment,
  resolveComment,
  addReply,
  getCommentsSync,
  saveComments,
} from "../src/utils/commentsStore";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { readFileSync } from "node:fs";
import {
  commentExtension,
  setCommentsEffect,
  setPendingCommentEffect,
  setActiveCommentEffect,
  commentStateField,
} from "../src/components/editor/commentExtension";
import { resolveCommentSourceRange } from "../src/utils/comment-anchors";
import { applyCommentHighlightsToHtml } from "../src/components/editor/MarkdownPreview";

// Mock disk-store so tests don't touch real files
vi.mock("../src/utils/disk-store", () => {
  const store = new Map<string, string>();
  return {
    readData: vi.fn(async (key: string) => {
      const val = store.get(key);
      return val ? JSON.parse(val) : null;
    }),
    writeData: vi.fn(async (key: string, data: any) => {
      store.set(key, JSON.stringify(data));
    }),
  };
});

describe("Comments System", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  describe("User and Relative Time Helpers", () => {
    it("returns default Varshith Programmer when no auth or custom user", () => {
      const user = getCurrentUser();
      expect(user.name).toBe("Varshith Programmer");
      expect(user.avatar).toBe("/default-avatar.png");
    });

    it("respects custom user name in localStorage", () => {
      localStorage.setItem("openonyx:user_name", "Test User");
      const user = getCurrentUser();
      expect(user.name).toBe("Test User");
    });

    it("formats relative timestamps correctly", () => {
      const now = Date.now();
      expect(formatRelativeTime(now)).toBe("Just now");
      expect(formatRelativeTime(now - 1000 * 60 * 14)).toBe("14m");
      expect(formatRelativeTime(now - 1000 * 60 * 60 * 2)).toBe("2h");
      expect(formatRelativeTime(now - 1000 * 60 * 60 * 24 * 3)).toBe("3d");
    });
  });

  describe("Comments Store CRUD", () => {
    const notePath = "test/note.md";

    it("adds and retrieves comments", async () => {
      await saveComments(notePath, []);

      const comment = await addComment(notePath, {
        from: 0,
        to: 10,
        selectedText: "Intentions",
        content: "WAssup bitch",
      });

      expect(comment.id).toBeDefined();
      expect(comment.selectedText).toBe("Intentions");
      expect(comment.content).toBe("WAssup bitch");
      expect(comment.author.name).toBe("Varshith Programmer");

      const list = await loadComments(notePath);
      expect(list.length).toBe(1);
      expect(list[0].id).toBe(comment.id);

      const syncList = getCommentsSync(notePath);
      expect(syncList.length).toBe(1);
    });

    it("resolves and deletes comments", async () => {
      const comment = await addComment(notePath, {
        from: 12,
        to: 22,
        selectedText: "Happenings",
        content: "0",
      });

      await resolveComment(notePath, comment.id);
      let list = await loadComments(notePath);
      expect(list.find((c) => c.id === comment.id)?.resolved).toBe(true);

      await deleteComment(notePath, comment.id);
      list = await loadComments(notePath);
      expect(list.find((c) => c.id === comment.id)).toBeUndefined();
    });

    it("supports replies", async () => {
      const comment = await addComment(notePath, {
        from: 0,
        to: 10,
        selectedText: "Intentions",
        content: "Main comment",
      });

      const updated = await addReply(notePath, comment.id, "Reply text");
      expect(updated).not.toBeNull();
      expect(updated?.replies?.length).toBe(1);
      expect(updated?.replies?.[0].content).toBe("Reply text");
    });
  });

  it("saves the current comment editor text even when React input state is stale", async () => {
    const React = await import("react");
    const ReactDOM = await import("react-dom/client");
    const { CommentInputBox } = await import("../src/components/editor/CommentComponents");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = ReactDOM.createRoot(container);
    const onSubmit = vi.fn();

    await React.act(async () => {
      root.render(React.createElement(CommentInputBox, {
        onSubmit, onCancel: () => {}, autoFocus: false,
      }));
    });
    const editor = container.querySelector<HTMLElement>('[contenteditable="true"]')!;
    editor.innerHTML = "Actual comment text";
    await React.act(async () => {
      editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });

    expect(onSubmit).toHaveBeenCalledWith("Actual comment text", undefined);
    await React.act(async () => root.unmount());
    container.remove();
  });

  it("shows the selected quote when an older comment has no saved body", async () => {
    const React = await import("react");
    const ReactDOMServer = await import("react-dom/server");
    const { CommentCard } = await import("../src/components/editor/CommentComponents");
    const html = ReactDOMServer.renderToStaticMarkup(React.createElement(CommentCard, {
      comment: {
        id: "empty-body", notePath: "note.md", from: 0, to: 5,
        selectedText: "Quick Sort", content: "", author: { name: "Tester" }, createdAt: 1,
      },
    }));
    expect(html).toContain("Commented text:");
    expect(html).toContain("Quick Sort");
  });

  describe("CodeMirror Comment Extension", () => {
    it("sets decorations for comments and updates on document edits", () => {
      const doc = "Intentions\n1. List\nHappenings\n• List";
      const state = EditorState.create({
        doc,
        extensions: [commentExtension()],
      });

      // Dispatch comment effect
      const commentId = "c1";
      const tr = state.update({
        effects: setCommentsEffect.of([
          {
            id: commentId,
            notePath: "note.md",
            from: 0,
            to: 10,
            selectedText: "Intentions",
            content: "WAssup bitch",
            author: { name: "Varshith Programmer" },
            createdAt: Date.now(),
          },
        ]),
      });

      const fieldVal = tr.state.field(commentStateField);
      expect(fieldVal.comments.length).toBe(1);
      expect(fieldVal.decorations.size).toBe(1);

      // Insert 5 characters at the very beginning of the document
      const editTr = tr.state.update({
        changes: { from: 0, insert: "NOTE " },
      });

      const updatedField = editTr.state.field(commentStateField);
      // Comment range should have shifted from [0, 10] to [5, 15]
      expect(updatedField.comments[0].from).toBe(5);
      expect(updatedField.comments[0].to).toBe(15);
      expect(updatedField.decorations.size).toBe(1);
    });

    it("renders pending comment decoration", () => {
      const doc = "Intentions\n1. List";
      const state = EditorState.create({
        doc,
        extensions: [commentExtension()],
      });

      const tr = state.update({
        effects: setPendingCommentEffect.of({ from: 0, to: 10 }),
      });

      const fieldVal = tr.state.field(commentStateField);
      expect(fieldVal.pending).toEqual({ from: 0, to: 10 });
      expect(fieldVal.decorations.size).toBe(1);
    });
  });

  describe("Comment mode parity", () => {
    it("uses the same computed highlight colors in Read and Edit", () => {
      const css = readFileSync("src/tailwind.css", "utf8");
      const start = css.indexOf("/* ── Comment Highlights");
      const end = css.indexOf("@keyframes commentCardSweep", start);
      expect(start).toBeGreaterThan(-1);
      const style = document.createElement("style");
      style.textContent = css.slice(start, end);
      document.head.appendChild(style);
      const host = document.createElement("div");
      document.body.appendChild(host);
      const view = new EditorView({
        parent: host,
        state: EditorState.create({ doc: "word", extensions: [commentExtension()] }),
      });
      const comment = {
        id: "style-comment", notePath: "note.md", from: 0, to: 4,
        selectedText: "word", content: "Comment", author: { name: "Tester" }, createdAt: 1,
      };
      const readMark = document.createElement("mark");
      readMark.className = "cm-comment-highlight";
      readMark.textContent = "word";
      const readContainer = document.createElement("div");
      readContainer.className = "markdown-preview";
      readContainer.appendChild(readMark);
      document.body.appendChild(readContainer);

      try {
        const assertMatched = (editMark: HTMLElement) => {
          const edit = getComputedStyle(editMark);
          const read = getComputedStyle(readMark);
          expect(read.backgroundColor).toBe(edit.backgroundColor);
          const colorProbe = document.createElement("span");
          colorProbe.style.color = read.textDecorationColor;
          document.body.appendChild(colorProbe);
          expect(getComputedStyle(colorProbe).color).toBe(edit.borderBottomColor);
          colorProbe.remove();
          expect(read.textDecorationThickness).toBe(edit.borderBottomWidth);
          expect(read.borderBottomWidth).toBe("0px");
          expect(read.paddingBottom).toBe(edit.paddingBottom);
        };
        view.dispatch({ effects: setCommentsEffect.of([comment]) });
        assertMatched(host.querySelector<HTMLElement>(".cm-comment-highlight")!);

        view.dispatch({ effects: setActiveCommentEffect.of(comment.id) });
        readMark.classList.add("cm-comment-active");
        assertMatched(host.querySelector<HTMLElement>(".cm-comment-highlight")!);

        view.dispatch({ effects: setCommentsEffect.of([]), });
        view.dispatch({ effects: setPendingCommentEffect.of({ from: 0, to: 4 }) });
        readMark.className = "cm-comment-highlight cm-comment-pending";
        assertMatched(host.querySelector<HTMLElement>(".cm-comment-pending")!);
      } finally {
        view.destroy();
        host.remove();
        readContainer.remove();
        style.remove();
      }
    });

    it("re-anchors a reading-mode selection inside formatted Markdown", () => {
      const source = "A **distributed systems** note with context.";
      const range = resolveCommentSourceRange(source, 0, 0, "distributed systems");

      expect(source.slice(range.from, range.to)).toBe("distributed systems");
      expect(range.from).toBeGreaterThan(0);
    });

    it("highlights a reading-mode selection across Markdown elements", () => {
      const source = "Plain **bold text** ending";
      const html = "<p>Plain <strong>bold text</strong> ending</p>";
      const highlighted = applyCommentHighlightsToHtml(html, source, [{
        id: "formatted-comment",
        notePath: "note.md",
        from: 0,
        to: source.length,
        selectedText: "Plain bold text ending",
        content: "Cross-format comment",
        author: { name: "Tester" },
        createdAt: 1,
      }], null, "formatted-comment");

      expect(highlighted.match(/data-comment-id="formatted-comment"/g)).toHaveLength(3);
      expect(highlighted).toContain("cm-comment-active");
      expect(highlighted).toContain("<strong>");
    });

    it("highlights a reading-mode comment spanning a line break and formatting", () => {
      const source = "Intro\n\nA **long**\ncomment here.";
      const html = "<p>Intro</p><p>A <strong>long</strong><br>comment here.</p>";
      const highlighted = applyCommentHighlightsToHtml(html, source, [{
        id: "multiline-comment",
        notePath: "note.md",
        from: source.indexOf("long"),
        to: source.indexOf("comment") + "comment".length,
        selectedText: "long\ncomment",
        content: "A comment",
        author: { name: "Tester" },
        createdAt: 1,
      }]);

      expect(highlighted.match(/data-comment-id="multiline-comment"/g)).toHaveLength(2);
      expect(highlighted).toContain("<strong>");
    });

    it("highlights an entire commented Markdown section across a heading and nested list", async () => {
      const { marked } = await import("marked");
      const source = [
        "#### 1. Bubble Sort",
        "-   **Principle:** Compares adjacent elements and swaps them.",
        "-   **Stability:** Stable",
        "-   **Time Complexity:**",
        "    -   Worst-case: O(N^2)",
        "    -   Best-case: O(N) (if already sorted)",
      ].join("\n");
      const html = marked.parse(source, { async: false, breaks: true }) as string;
      const highlighted = applyCommentHighlightsToHtml(html, source, [{
        id: "section-comment", notePath: "note.md", from: 0, to: source.length,
        selectedText: source, content: "This section needs work",
        author: { name: "Tester" }, createdAt: 1,
      }]);
      const body = new DOMParser().parseFromString(highlighted, "text/html").body;
      const marks = Array.from(body.querySelectorAll('mark[data-comment-id="section-comment"]'));

      expect(marks.length).toBeGreaterThan(5);
      expect(marks.every((mark) => Boolean(mark.textContent?.trim()))).toBe(true);
      expect(body.querySelector("h4 mark")?.textContent).toBe("1. Bubble Sort");
      expect(marks.some((mark) => mark.textContent?.includes("Best-case"))).toBe(true);
    });

    it("does not paint whitespace beside a highlighted section with a wiki link", () => {
      const source = [
        "#### 1. Merge Sort",
        "-   **Principle:** [[Divide_and_Conquer_Overview|Divide and Conquer]]. Divides the list.",
        "-   **Time Complexity:**",
        "    -   Worst-case: O(N log N)",
        "    -   Best-case: O(N log N)",
      ].join("\n");
      const html = '<h4>1. Merge Sort</h4><ul><li><strong>Principle:</strong> <a>Divide and Conquer</a>. Divides the list.</li><li><strong>Time Complexity:</strong><ul><li>Worst-case: O(N log N)</li><li>Best-case: O(N log N)</li></ul></li></ul>';
      const highlighted = applyCommentHighlightsToHtml(html, source, [{
        id: "merge-section", notePath: "note.md", from: 0, to: source.length,
        selectedText: source, content: "Comment", author: { name: "Tester" }, createdAt: 1,
      }]);
      const body = new DOMParser().parseFromString(highlighted, "text/html").body;
      const marks = Array.from(body.querySelectorAll('mark[data-comment-id="merge-section"]'));

      expect(marks.length).toBeGreaterThan(5);
      expect(marks.every((mark) => Boolean(mark.textContent?.trim()))).toBe(true);
      expect(body.querySelector("h4 mark")?.textContent).toBe("1. Merge Sort");
    });

    it("splits highlighted code lines so line breaks cannot paint gutter dots", () => {
      const source = "## Sorting\n\n```python\n  def sort():\n    return []\n```";
      const html = '<h2>Sorting</h2><pre><code>  def sort():\n    return []\n</code></pre>';
      const highlighted = applyCommentHighlightsToHtml(html, source, [{
        id: "code-comment", notePath: "note.md", from: 0, to: source.length,
        selectedText: source, content: "Comment", author: { name: "Tester" }, createdAt: 1,
      }]);
      const body = new DOMParser().parseFromString(highlighted, "text/html").body;
      const marks = Array.from(body.querySelectorAll('pre mark[data-comment-id="code-comment"]'));
      expect(marks).toHaveLength(2);
      expect(marks.map((mark) => mark.textContent)).toEqual(["def sort():", "return []"]);
      expect(marks.every((mark) => !mark.textContent?.includes("\n"))).toBe(true);
    });

    it("uses the anchored source text when a saved comment quote is stale", () => {
      const source = "A new implementation detail.";
      const highlighted = applyCommentHighlightsToHtml("<p>A new implementation detail.</p>", source, [{
        id: "stale-quote", notePath: "note.md",
        from: source.indexOf("implementation"),
        to: source.indexOf("implementation") + "implementation".length,
        selectedText: "old wording", content: "Comment",
        author: { name: "Tester" }, createdAt: 1,
      }]);

      expect(highlighted).toContain('<mark class="cm-comment-highlight" data-comment-id="stale-quote">implementation</mark>');
    });

    it("keeps a read-mode highlight when frontmatter removes an earlier occurrence", () => {
      const source = "---\ntitle: Sorting\n---\n\n# Sorting\n\nImplementation details";
      const highlighted = applyCommentHighlightsToHtml("<h1>Sorting</h1><p>Implementation details</p>", source, [{
        id: "after-frontmatter", notePath: "note.md",
        from: source.indexOf("# Sorting") + 2,
        to: source.indexOf("# Sorting") + 2 + "Sorting".length,
        selectedText: "Sorting", content: "Comment",
        author: { name: "Tester" }, createdAt: 1,
      }]);

      expect(highlighted).toContain('<mark class="cm-comment-highlight" data-comment-id="after-frontmatter">Sorting</mark>');
    });
  });

  describe("Right Click Context Menu for Comments", () => {
    it("renders context menu with Add Comment option at high z-index", async () => {
      const { Menu } = await import("../src/lib/obsidian-api/components");
      const menu = new Menu();
      let commentClicked = false;

      menu.addItem((item) =>
        item
          .setTitle("Add Comment")
          .setIcon("message-square")
          .onClick(() => {
            commentClicked = true;
          })
      );
      menu.addSeparator();

      // Show at mouse event
      const fakeEvt = new MouseEvent("contextmenu", {
        clientX: 120,
        clientY: 240,
      });
      menu.showAtMouseEvent(fakeEvt);

      // Verify DOM
      const menuDom = document.querySelector(".oo-plugin-menu") as HTMLElement;
      expect(menuDom).not.toBeNull();
      expect(menuDom.style.zIndex).toBe("99999");
      expect(menuDom.style.position).toBe("fixed");

      const titleEl = menuDom.querySelector(".menu-item-title");
      expect(titleEl?.textContent).toBe("Add Comment");

      const iconEl = menuDom.querySelector(".menu-item-icon");
      expect(iconEl).not.toBeNull();

      // Trigger click on the Add Comment item
      const itemEl = menuDom.querySelector(".menu-item") as HTMLElement;
      itemEl.click();
      expect(commentClicked).toBe(true);

      // Menu should be dismissed
      expect(document.querySelector(".oo-plugin-menu")).toBeNull();
    });

    it("maps comment icon alias properly in obsidian API utils", async () => {
      const { setIcon } = await import("../src/lib/obsidian-api/utils");
      const container = document.createElement("div");
      setIcon(container, "comment");

      expect(container.getAttribute("data-icon")).toBe("comment");
      const svg = container.querySelector("svg");
      expect(svg?.getAttribute("data-icon-name")).toBe("comment");
      expect(svg?.innerHTML).toContain("path");
    });
  });

  describe("Comment UI Components", () => {
    it("renders CommentBadge with count and icon for compact mode", async () => {
      const React = await import("react");
      const ReactDOMServer = await import("react-dom/server");
      const { CommentBadge } = await import("../src/components/editor/CommentComponents");

      const html = ReactDOMServer.renderToStaticMarkup(
        React.createElement(CommentBadge, {
          count: 3,
          onClick: () => {},
        })
      );

      expect(html).toContain("3");
      expect(html).toContain("cm-comment-badge");
      expect(html).toContain("svg");
    });

    it("renders CommentCard with ONLY delete action and NO check/resolve tick mark", async () => {
      const React = await import("react");
      const ReactDOMServer = await import("react-dom/server");
      const { CommentCard } = await import("../src/components/editor/CommentComponents");

      const html = ReactDOMServer.renderToStaticMarkup(
        React.createElement(CommentCard, {
          comment: {
            id: "c-test",
            notePath: "note.md",
            from: 10,
            to: 20,
            selectedText: "power.",
            content: "Test comment text",
            author: { name: "Varshith Programmer" },
            createdAt: Date.now(),
          },
          onDelete: () => {},
        })
      );

      expect(html).toContain("Test comment text");
      expect(html).toContain("Varshith Programmer");
      expect(html).toContain('title="Delete comment"');
      // Must NOT contain resolve or check mark
      expect(html).not.toContain('title="Resolve comment"');
      // Must NOT contain ml-[32px]
      expect(html).not.toContain("ml-[32px]");
    });

    it("renders CommentCard with pasted image and reply with image", async () => {
      const React = await import("react");
      const ReactDOMServer = await import("react-dom/server");
      const { CommentCard, getCommentImage, getReplyImage } = await import(
        "../src/components/editor/CommentComponents"
      );

      const testImage = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
      const testReplyImage = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

      const parsed = getCommentImage({
        id: "c-img",
        notePath: "note.md",
        from: 0,
        to: 3,
        selectedText: "img",
        content: "Check this diagram",
        image: testImage,
        author: { name: "Varshith Programmer" },
        createdAt: Date.now(),
      });
      expect(parsed.image).toBe(testImage);
      expect(parsed.text).toBe("Check this diagram");

      const parsedReply = getReplyImage({
        id: "r-img",
        author: { name: "Varshith Programmer" },
        content: "Here is the chromosome",
        image: testReplyImage,
        createdAt: Date.now(),
      });
      expect(parsedReply.image).toBe(testReplyImage);

      const html = ReactDOMServer.renderToStaticMarkup(
        React.createElement(CommentCard, {
          comment: {
            id: "c-img-card",
            notePath: "note.md",
            from: 0,
            to: 3,
            selectedText: "img",
            content: "Check this diagram",
            image: testImage,
            author: { name: "Varshith Programmer" },
            createdAt: Date.now(),
            replies: [
              {
                id: "rep-1",
                author: { name: "Varshith Programmer" },
                content: "Chromosome detail",
                image: testReplyImage,
                createdAt: Date.now(),
              },
            ],
          },
          onDelete: () => {},
        })
      );

      expect(html).toContain('alt="Comment attachment"');
      expect(html).toContain(testImage);
      expect(html).toContain('alt="Reply attachment"');
      expect(html).toContain(testReplyImage);
    });

    it("saves and loads comments with images in store", async () => {
      const testImage = "data:image/png;base64,test-image-data";
      const testNote = "test/image-note.md";
      await saveComments(testNote, []);

      const comment = await addComment(testNote, {
        from: 5,
        to: 8,
        selectedText: "img",
        content: "Diagram note",
        image: testImage,
      });

      expect(comment.image).toBe(testImage);

      const list = await loadComments(testNote);
      expect(list.length).toBe(1);
      expect(list[0].image).toBe(testImage);

      const updated = await addReply(testNote, comment.id, "Reply with image", testImage);
      expect(updated?.replies?.[0].image).toBe(testImage);
    });
  });

  describe("Table Comments Alignment", () => {
    it("does not extend the read-mode note or position comments using inflated scroll height", async () => {
      const React = await import("react");
      const ReactDOM = await import("react-dom/client");
      const { EditorCommentsLayer } = await import("../src/components/editor/EditorCommentsLayer");
      const container = document.createElement("div");
      document.body.appendChild(container);
      const scrollEl = document.createElement("div");
      Object.defineProperty(scrollEl, "scrollHeight", { get: () => 9000 });
      Object.defineProperty(scrollEl, "clientHeight", { get: () => 500 });
      Object.defineProperty(scrollEl, "scrollTop", { value: 300, writable: true });
      scrollEl.getBoundingClientRect = () => new DOMRect(0, 0, 800, 500);
      const preview = document.createElement("div");
      preview.className = "markdown-preview";
      Object.defineProperty(preview, "offsetHeight", { get: () => 1000 });
      preview.getBoundingClientRect = () => new DOMRect(0, 0, 700, 1000);
      const firstBlock = document.createElement("p");
      firstBlock.getBoundingClientRect = () => new DOMRect(0, 100, 700, 20);
      const lastBlock = document.createElement("p");
      lastBlock.getBoundingClientRect = () => new DOMRect(0, 380, 700, 20);
      preview.append(firstBlock, lastBlock);
      scrollEl.appendChild(preview);
      container.appendChild(scrollEl);
      const root = ReactDOM.createRoot(container);

      await React.act(async () => {
        root.render(React.createElement(EditorCommentsLayer, {
          containerEl: scrollEl,
          isReadMode: true,
          sourceText: "x".repeat(100),
          comments: [{
            id: "read-comment", notePath: "note.md", from: 50, to: 54,
            selectedText: "word", content: "Comment", author: { name: "Tester" }, createdAt: 1,
          }],
          pendingComment: null,
          activeCommentId: null,
          onSaveComment: () => {}, onCancelPending: () => {}, onSelectComment: () => {},
          onDeleteComment: () => {}, onEditComment: () => {}, onReplyComment: () => {},
        }));
      });

      const layer = scrollEl.querySelector<HTMLElement>(".cm-comments-layer");
      expect(layer?.style.height).toBe("100%");
      expect(layer?.querySelector<HTMLElement>("div[style*=\"top:\"]")?.style.top).toBe("550px");

      const mark = document.createElement("mark");
      mark.className = "cm-comment-highlight";
      mark.dataset.commentId = "read-comment";
      mark.textContent = "word";
      mark.getBoundingClientRect = () => new DOMRect(0, 180, 80, 20);
      await React.act(async () => {
        preview.appendChild(mark);
        await Promise.resolve();
        await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      });
      expect(layer?.querySelector<HTMLElement>("div[style*=\"top:\"]")?.style.top).toBe("480px");
      await React.act(async () => root.unmount());
      container.remove();
    });

    it("keeps dense read-mode comments at their anchor as a badge", async () => {
      const React = await import("react");
      const ReactDOM = await import("react-dom/client");
      const { EditorCommentsLayer } = await import("../src/components/editor/EditorCommentsLayer");
      const container = document.createElement("div");
      document.body.appendChild(container);
      const scrollEl = document.createElement("div");
      scrollEl.getBoundingClientRect = () => new DOMRect(0, 0, 1400, 500);
      Object.defineProperty(scrollEl, "clientHeight", { get: () => 500 });
      const preview = document.createElement("div");
      preview.className = "markdown-preview";
      preview.getBoundingClientRect = () => new DOMRect(0, 0, 700, 500);
      Object.defineProperty(preview, "offsetHeight", { get: () => 500 });
      scrollEl.appendChild(preview);
      container.appendChild(scrollEl);
      const root = ReactDOM.createRoot(container);
      const makeComment = (id: string) => ({
        id, notePath: "note.md", from: 10, to: 14,
        selectedText: "word", content: "Comment", author: { name: "Tester" }, createdAt: 1,
      });

      await React.act(async () => {
        root.render(React.createElement(EditorCommentsLayer, {
          containerEl: scrollEl, isReadMode: true,
          comments: [makeComment("one"), makeComment("two")],
          pendingComment: null, activeCommentId: null,
          onSaveComment: () => {}, onCancelPending: () => {}, onSelectComment: () => {},
          onDeleteComment: () => {}, onEditComment: () => {}, onReplyComment: () => {},
        }));
      });

      expect(scrollEl.querySelectorAll(".cm-comment-badge")).toHaveLength(1);
      expect(scrollEl.querySelector(".cm-wide-comment-card")).toBeNull();
      await React.act(async () => root.unmount());
      container.remove();
    });

    it("EditorCommentsLayer positions pending comment using targetTop", async () => {
      const React = await import("react");
      const ReactDOM = await import("react-dom/client");
      const { EditorCommentsLayer } = await import("../src/components/editor/EditorCommentsLayer");

      const container = document.createElement("div");
      document.body.appendChild(container);

      const scrollEl = document.createElement("div");
      scrollEl.style.height = "500px";
      container.appendChild(scrollEl);

      const pendingComment = {
        id: "pending",
        from: 45,
        to: 55,
        selectedText: "TableCellWord",
        targetTop: 185,
      };

      const root = ReactDOM.createRoot(container);
      await React.act(async () => {
        root.render(
          React.createElement(EditorCommentsLayer, {
            containerEl: scrollEl,
            comments: [],
            pendingComment,
            onSaveComment: () => {},
            onCancelPending: () => {},
            onSelectComment: () => {},
            onDeleteComment: () => {},
            onResolveComment: () => {},
            onReplyComment: () => {},
          })
        );
      });

      const layer = scrollEl.querySelector(".cm-comments-layer");
      expect(layer).not.toBeNull();
      const inputWrapper = scrollEl.querySelector(".cm-comment-input-box")?.parentElement;
      expect(inputWrapper).not.toBeNull();
      expect(inputWrapper?.getAttribute("style")).toContain("top: 185px");

      root.unmount();
      container.remove();
    });

    it("EditorCommentsLayer aligns comment to DOM highlight mark inside a table cell", async () => {
      const React = await import("react");
      const ReactDOM = await import("react-dom/client");
      const { EditorCommentsLayer } = await import("../src/components/editor/EditorCommentsLayer");

      const container = document.createElement("div");
      document.body.appendChild(container);

      const scrollEl = document.createElement("div");
      scrollEl.style.height = "500px";
      scrollEl.getBoundingClientRect = () => ({
        top: 100,
        bottom: 600,
        left: 0,
        right: 800,
        width: 800,
        height: 500,
        x: 0,
        y: 100,
        toJSON: () => {},
      });
      container.appendChild(scrollEl);

      // Add table inside scrollEl
      const table = document.createElement("table");
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      const mark = document.createElement("mark");
      mark.className = "cm-comment-highlight";
      mark.setAttribute("data-comment-id", "tbl-comment-1");
      mark.textContent = "WordInCell";
      mark.getBoundingClientRect = () => ({
        top: 240, // 240 - 100 = 140px relative to scroller
        bottom: 260,
        left: 50,
        right: 150,
        width: 100,
        height: 20,
        x: 50,
        y: 240,
        toJSON: () => {},
      });
      td.appendChild(mark);
      tr.appendChild(td);
      table.appendChild(tr);
      scrollEl.appendChild(table);

      const comment = {
        id: "tbl-comment-1",
        notePath: "note.md",
        from: 30,
        to: 40,
        selectedText: "WordInCell",
        content: "Comment on table cell",
        author: { name: "Varshith Programmer" },
        createdAt: Date.now(),
      };

      const root = ReactDOM.createRoot(container);
      await React.act(async () => {
        root.render(
          React.createElement(EditorCommentsLayer, {
            containerEl: scrollEl,
            comments: [comment],
            onSaveComment: () => {},
            onCancelPending: () => {},
            onSelectComment: () => {},
            onDeleteComment: () => {},
            onResolveComment: () => {},
            onReplyComment: () => {},
          })
        );
      });

      const layer = scrollEl.querySelector(".cm-comments-layer");
      expect(layer).not.toBeNull();
      const cardWrapper = layer?.querySelector("div[style*=\"top:\"]") as HTMLElement;
      expect(cardWrapper).not.toBeNull();
      // Should align to 140px (240 - 100)
      expect(cardWrapper?.getAttribute("style")).toContain("top: 140px");

      root.unmount();
      container.remove();
    });
  });
});

