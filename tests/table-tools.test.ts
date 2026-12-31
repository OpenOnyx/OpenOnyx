// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { installTableTools, removeTableTools } from "../src/components/editor/tableTools";

it.each([720, 1080])("keeps the last header actions inside a %i-wide table and clear of one another", width => {
  const root = document.createElement("div");
  root.innerHTML = "<table><thead><tr><th>First</th><th>Last</th></tr></thead></table>";
  const table = root.querySelector("table")!;
  const last = table.rows[0].cells[1];
  Object.defineProperty(root, "clientWidth", { value: 720 });
  root.scrollLeft = width - 720;
  Object.defineProperties(table, { offsetWidth: { value: width }, offsetHeight: { value: 42 } });
  Object.defineProperty(table.rows[0], "offsetHeight", { value: 42 });
  Object.defineProperties(last, {
    offsetWidth: { value: width / 2 }, offsetLeft: { value: width / 2 }, offsetHeight: { value: 42 },
  });
  const act = vi.fn();
  installTableTools(root, table, act);
  const control = (name: string) => root.querySelector<HTMLButtonElement>(name)!;
  const left = (name: string) => parseFloat(control(name).style.left);
  try {
    last.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(left(".table-grip") + 8).toBeLessThanOrEqual(width);
    expect(left(".edge-right") + 22).toBeLessThanOrEqual(left(".table-grip"));
    expect(left(".table-more") + 22).toBeLessThanOrEqual(left(".edge-right"));
    expect(root.hasAttribute("data-table-overflow")).toBe(width > 720);
    control(".table-more").click();
    document.querySelector<HTMLButtonElement>('[data-command="column-delete"]')!.click();
    expect(act).toHaveBeenCalledWith("column-delete", 0, 1);
    control(".edge-right").click();
    expect(act).toHaveBeenCalledWith("column-after", 0, 1);
  } finally {
    removeTableTools(root);
  }
});
