import { describe, expect, it } from "vitest";
import type { Tab } from "../src/types";
import { getTabLabels, matchesTab } from "../src/utils/tab-labels";

function tab(path: string, id = path): Tab {
  const name = path.split(/[\\/]/).pop()!.replace(/\.md$/, "");
  return { id, path, name, isModified: false };
}

describe("open tab labels", () => {
  it("formats a daily note in UTC and searches the original path and both date labels", () => {
    const file = tab("Journal\\Fieldwork\\2026-09-18.md");
    const label = getTabLabels([file]).get(file.id)!;
    expect(label).toMatchObject({
      short: "Sep 18", active: "Fri, Sep 18", day: true, path: "Journal/Fieldwork/2026-09-18.md",
    });
    for (const query of ["2026-09-18", file.path, label.path, label.short, label.active, "september Friday FIELDWORK 2026"]) {
      expect(matchesTab(label, query)).toBe(true);
    }
    expect(matchesTab(label, "september Studio")).toBe(false);
    expect(file.path).toBe("Journal\\Fieldwork\\2026-09-18.md");
  });

  it("leaves virtual views and their human-readable names intact", () => {
    const graph = { ...tab("__graph__.view"), name: "Graph" };
    const db = { ...tab("__database__.Fieldwork/2026-09-18.md"), name: "DB: 2026-09-18" };
    const labels = getTabLabels([graph, db]);
    expect(labels.get(graph.id)).toMatchObject({ short: "Graph", path: "Graph", day: false });
    expect(labels.get(db.id)).toMatchObject({ short: db.name, day: false });
  });

  it("rejects rollover dates, partial dates, other file types and non-standalone names", () => {
    for (const path of ["2026-02-29.md", "2026-13-01.md", "2026-9-01.md", "2026-09-18.canvas", "2026-09-18 notes.md"]) {
      const file = tab(path);
      expect(getTabLabels([file]).get(file.id)).toMatchObject({ short: file.name, active: file.name, day: false });
    }
    const leap = tab("2024-02-29.markdown");
    expect(getTabLabels([leap]).get(leap.id)?.active).toBe("Thu, Feb 29");
  });

  it("adds years only for matching month and day and then distinguishes equal dates by folder", () => {
    const files = ["2025-09-18", "Fieldwork/2026-09-18", "Studio/2026-09-18", "2026-09-19"].map(name => tab(name + ".md"));
    const labels = getTabLabels(files);
    expect(files.map(file => labels.get(file.id)?.short)).toEqual([
      "Sep 18, 2025", "Fieldwork / Sep 18, 2026", "Studio / Sep 18, 2026", "Sep 19",
    ]);
    expect(labels.get(files[1].id)?.active).toBe("Fieldwork / Fri, Sep 18, 2026");
  });

  it("uses the shortest distinct parent suffix for each file, including root and split views", () => {
    const files = ["Logbook", "Studio/Logbook", "North/Trip/Logbook", "South/Trip/Logbook", "Fieldwork/Tide"].map(name => tab(name + ".md"));
    const labels = getTabLabels([...files, tab("Fieldwork/Tide.md", "split")]);
    expect([...labels.values()].map(label => label.short)).toEqual([
      "/ Logbook", "Studio / Logbook", "North / Trip / Logbook", "South / Trip / Logbook", "Tide", "Tide",
    ]);
  });
});
