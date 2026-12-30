// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { injectPluginBaseCss } from "../src/lib/pluginStyles";
import { createBodyThemeMirror } from "../src/styles/bodyThemeMirror";

function fixture() {
  const root = document.createElement("div");
  const body = document.createElement("div");
  const mirror = createBodyThemeMirror(body);
  const apply = (css: string) => {
    root.style.cssText = css;
    mirror(root.style);
  };
  return { apply, style: body.style };
}

it("stops mirroring Light-only surfaces in Dark+ and restores them on return", () => {
  const { apply, style } = fixture();
  const light = "--studio-panel-surface: #fff; --studio-strip: #f2f5f3; --bg-primary: white;";
  apply(light);
  expect(style.getPropertyValue("--studio-strip")).toBe("#f2f5f3");
  apply("--bg-primary: #070707;");
  expect(style.getPropertyValue("--studio-panel-surface")).toBe("");
  expect(style.getPropertyValue("--studio-strip")).toBe("");
  expect(style.getPropertyValue("--bg-primary")).toBe("#070707");
  apply(light);
  expect(style.getPropertyValue("--studio-panel-surface")).toBe("#fff");
  expect(style.getPropertyValue("--studio-strip")).toBe("#f2f5f3");
});

it("keeps body-only styles and existing overrides while refreshing Excalidraw tokens", () => {
  const { apply, style } = fixture();
  style.cssText = "color: red; --studio-user-accent: coral; --plugin: 1; --text-normal: gold;";
  apply("color: green; --text-normal: black; --background-primary: white;");
  apply("--text-normal: silver; --background-primary: black;");
  expect(style.getPropertyValue("--background-primary")).toBe("black");
  expect(style.getPropertyValue("--text-normal")).toBe("gold");
  expect(style.getPropertyValue("--studio-user-accent")).toBe("coral");
  expect(style.getPropertyValue("--plugin")).toBe("1");
  expect(style.color).toBe("red");
});

it("leaves externally replaced values and priorities alone on update and removal", () => {
  const { apply, style } = fixture();
  apply("--studio-strip: navy; --studio-paper: red; --studio-lift: none;");
  style.setProperty("--studio-strip", "orange");
  // jsdom drops priority on custom properties. Model a plugin promoting
  // the existing value to !important without changing the value itself.
  vi.spyOn(style, "getPropertyPriority").mockImplementation(key =>
    key === "--studio-paper" ? "important" : "",
  );
  style.setProperty("--studio-lift", "0 2px 3px");
  apply("--studio-strip: black; --studio-paper: black;");
  apply("");
  expect(style.getPropertyValue("--studio-strip")).toBe("orange");
  expect(style.getPropertyValue("--studio-paper")).toBe("red");
  expect(style.getPropertyValue("--studio-lift")).toBe("0 2px 3px");
});

it("refreshes the mirror once after installing the application’s plugin defaults", () => {
  const sync = vi.fn(() => document.querySelector("style[data-plugin-base]")?.textContent);
  vi.stubGlobal("__oo_sync_theme_variables_to_body", sync);
  try {
    injectPluginBaseCss();
    injectPluginBaseCss();
    expect(sync).toHaveBeenCalledOnce();
    expect(sync.mock.results[0].value).toContain("--link-color:");
  } finally {
    document.querySelector("style[data-plugin-base]")?.remove();
    vi.unstubAllGlobals();
  }
});
