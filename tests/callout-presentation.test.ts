// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { defaultCalloutTitle, presentCallout } from "../src/components/editor/calloutPresentation";

it("keeps custom callout titles and inline markup, starts collapsed, and avoids double toggles", () => {
  const block = document.createElement("div");
  block.dataset.callout = "warning";
  block.dataset.collapsed = "true";
  block.innerHTML = '<strong class="callout-title">Check first</strong><div class="callout-content">Keep <strong>this</strong></div>';
  presentCallout(block);
  presentCallout(block);
  const button = block.querySelector("button")!;
  const body = block.querySelector<HTMLElement>(".callout-content")!;
  expect(block.querySelectorAll("button")).toHaveLength(1);
  expect(block.querySelectorAll(".callout-symbol")).toHaveLength(1);
  expect(button.getAttribute("aria-label")).toBe("Expand Check first");
  expect(body.hidden).toBe(true);
  button.click();
  expect(button.getAttribute("aria-expanded")).toBe("true");
  expect(body.hidden).toBe(false);
  block.querySelector<HTMLElement>(".callout-title")!.click();
  expect(body.hidden).toBe(true);
  expect(body.innerHTML).toBe("Keep <strong>this</strong>");
});

it("reserves title clicks for editing, remeasures on fold and handles custom types and empty callouts", () => {
  const resize = vi.fn();
  const block = document.createElement("div");
  block.innerHTML = '<strong class="callout-title">Plan</strong><div class="callout-content">Items</div>';
  presentCallout(block, resize);
  block.querySelector<HTMLElement>(".callout-title")!.click();
  expect(resize).not.toHaveBeenCalled();
  block.querySelector("button")!.click();
  expect(resize).toHaveBeenCalledOnce();
  expect(block.dataset.collapsed).toBe("true");
  block.innerHTML = '<strong class="callout-title">Plan</strong>';
  presentCallout(block);
  expect(block.querySelector("button")).toBeNull();
  expect(defaultCalloutTitle("tip")).toBe("Tip");
  expect(defaultCalloutTitle("faq")).toBe("FAQ");
});
