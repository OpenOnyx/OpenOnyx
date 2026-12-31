// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { createLeaf, createSplit, SplitPaneContainer } from "../src/components/layout/SplitPaneContainer";
import { matchScroll } from "../src/components/layout/splitScroll";
import type { PaneNode } from "../src/types";

it("follows sections with different heights", () => {
  expect(matchScroll([100,300,600], [200,500,800], 200)).toBe(350);
  expect(matchScroll([0,300], [0,450], 300)).toBe(450);
});

it("resizes, swaps and restores mounted split panes", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const leaf = (id: string) => createLeaf([{id, path:"A.md", name:"A", isModified:false}]);
  const a = leaf("one"), b = leaf("two");
  const host = document.createElement("div");
  const root = createRoot(host);
  function App() {
    const [tree, update] = React.useState<PaneNode>(createSplit("horizontal",a,b));
    return React.createElement(SplitPaneContainer, {
      paneTree: tree, onPaneTreeChange: update, onNewTab: vi.fn(), onTabClose: vi.fn(),
      renderContent: node => React.createElement("textarea", {id:node.id}),
      focusedLeafId:a.id, onFocusLeaf:vi.fn(), onTabSelect:vi.fn(),
    });
  }
  const click = (name: string) => act(() => host.querySelector<HTMLButtonElement>('[aria-label="'+name+'"]')!.click());
  try {
    act(() => root.render(React.createElement(App)));
    const first = host.querySelector("textarea");
    const grip = host.querySelector('[role="separator"]')!;
    act(() => { grip.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true})); });
    expect(grip.getAttribute("aria-valuenow")).toBe("55");
    click("Equal sizes");
    expect(grip.getAttribute("aria-valuenow")).toBe("50");
    click("Swap panes");
    expect(host.querySelector("textarea")).toBe(first);
    expect(host.querySelector<HTMLElement>(".split-edge")!.parentElement!.style.flexDirection).toBe("row-reverse");
    click("Maximize active pane");
    expect(host.querySelector('[role="separator"]')).toBeNull();
    click("Restore panes");
    expect(host.querySelector("textarea")).toBe(first);
    expect(host.querySelector<HTMLElement>(".split-edge")!.parentElement!.style.flexDirection).toBe("row-reverse");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
