import { AlertTriangle, Bug, CheckCircle2, ChevronDown, CircleAlert, CircleHelp, Code2, Info, Lightbulb, ListChecks, Quote, Sparkles, createElement } from "lucide";
import "./calloutPresentation.css";

const icons = new Map([
  ...["tip", "hint"].map(type => [type, Lightbulb] as const),
  ...["question", "help", "faq"].map(type => [type, CircleHelp] as const),
  ...["danger", "error", "missing", "fail", "failure"].map(type => [type, CircleAlert] as const),
  ...["warning", "attention", "caution"].map(type => [type, AlertTriangle] as const),
  ...["success", "check", "done"].map(type => [type, CheckCircle2] as const),
  ...["abstract", "summary", "tldr", "todo"].map(type => [type, ListChecks] as const),
  ["quote", Quote], ["cite", Quote], ["bug", Bug], ["important", Sparkles], ["example", Code2],
]);

export function defaultCalloutTitle(type: string) {
  return type === "faq" || type === "tldr" ? type.toUpperCase() : type.charAt(0).toUpperCase() + type.slice(1);
}

// Native disclosure buttons are attached after sanitization. In Edit the
// title remains independently clickable to place the caret in the source.
export function presentCallout(block: HTMLElement, onResize?: () => void) {
  const title = block.querySelector<HTMLElement>(":scope > .callout-title");
  if (!title || title.querySelector(".callout-symbol")) return;
  const symbol = createElement(icons.get(block.dataset.callout ?? "") ?? Info, { width: 17, height: 17, "aria-hidden": "true" });
  symbol.classList.add("callout-symbol");
  title.prepend(symbol);

  const body = block.querySelector<HTMLElement>(":scope > .callout-content");
  if (!body || (!body.children.length && !body.textContent?.trim())) {
    block.removeAttribute("data-collapsed");
    block.removeAttribute("data-foldable");
    return;
  }
  const button = document.createElement("button");
  const label = title.textContent?.trim() || "callout";
  button.type = "button";
  button.className = "callout-fold";
  button.append(createElement(ChevronDown, { width: 15, height: 15, "aria-hidden": "true" }));
  const update = (collapsed: boolean) => {
    block.dataset.collapsed = String(collapsed);
    body.hidden = collapsed;
    button.setAttribute("aria-expanded", String(!collapsed));
    button.setAttribute("aria-label", (collapsed ? "Expand " : "Collapse ") + label);
    button.title = collapsed ? "Expand callout" : "Collapse callout";
  };
  update(block.dataset.collapsed === "true");
  button.onclick = event => {
    event.stopPropagation();
    update(block.dataset.collapsed !== "true");
    onResize?.();
  };
  title.append(button);
  if (!onResize) {
    block.dataset.foldable = "true";
    title.addEventListener("click", event => {
      if (!(event.target as Element).closest("a,button,.cm-comment-highlight")) button.click();
    });
  }
}
