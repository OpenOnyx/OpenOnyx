import { folderFromTab } from "./folderTabs";
import type { Tab } from "../types";

export interface TabLabel {
  short: string;
  active: string;
  day: boolean;
  path: string;
  search: string;
}

const brief = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" });
const full = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "full" });
const VIRTUAL_TABS = new Set(["__new_tab__", "__graph__.view", "__spaces__.view"]);

function dailyNote(filename: string) {
  const iso = /^(\d{4}-\d{2}-\d{2})\.(?:md|markdown)$/i.exec(filename)?.[1];
  if (!iso) return;
  // Check the UTC round trip because Date normalizes impossible days (e.g. Feb 30).
  const date = new Date(iso + "T00:00:00Z");
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== iso) return;
  return { brief: brief.format(date), weekday: weekday.format(date), full: full.format(date), year: iso.slice(0, 4) };
}

export function getTabLabels(tabs: readonly Tab[]): Map<string, TabLabel> {
  const years = new Map<string, Set<string>>();
  const entries = tabs.map(tab => {
    const folder = folderFromTab(tab.path);
    const path = folder !== null ? (folder ? "Library/" + folder : "Library")
      : VIRTUAL_TABS.has(tab.path) ? tab.name : tab.path.replace(/\\/g, "/");
    const parents = path.split("/");
    const filename = parents.pop()!;
    const date = folder !== null || tab.path.startsWith("__database__.") ? undefined : dailyNote(filename);
    if (date) {
      if (!years.has(date.brief)) years.set(date.brief, new Set());
      years.get(date.brief)!.add(date.year);
    }
    return { tab, path, parents, date };
  });

  // A suffix belongs to one path or is ambiguous (null). Split views share the same path.
  const owner = new Map<string, string | null>();
  const candidates = entries.map(({ path, parents, tab, date }) => {
    const year = date && years.get(date.brief)!.size > 1 ? ", " + date.year : "";
    const name = date ? date.brief + year : tab.name;
    const prefixes = [""];
    for (let i = parents.length - 1; i >= 0; i--) {
      prefixes.push(parents[i] + " / " + prefixes[prefixes.length - 1]);
    }
    for (const prefix of prefixes) {
      const label = prefix + name;
      const previous = owner.get(label);
      owner.set(label, previous === undefined || previous === path ? path : null);
    }
    return { tab, path, date, name, prefixes };
  });

  const labels = new Map<string, TabLabel>();
  for (const { tab, path, date, name, prefixes } of candidates) {
    const prefix = prefixes.find(part => owner.get(part + name) === path) ?? (prefixes[prefixes.length - 1] || "/ ");
    const short = prefix + name;
    const active = date ? prefix + date.weekday + ", " + name : short;
    const search = [tab.name, path, short, active, date?.full].join(" ").toLowerCase();
    labels.set(tab.id, { short, active, day: !!date, path, search });
  }
  return labels;
}

export function matchesTab(label: TabLabel, query: string): boolean {
  return query.trim().toLowerCase().replace(/\\/g, "/").split(/\s+/).every(word => label.search.includes(word));
}
