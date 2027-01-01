import type { DesktopAPI } from "../types/desktop";
import type { AppSettings } from "../types/settings";

type DailySettings = Pick<AppSettings, "dailyNoteDateFormat" | "dailyNoteLocation" | "dailyNoteTemplate">;

// Both Daily Note and Quick Capture use the local calendar, including at midnight.
export function dailyNoteDetails(settings: DailySettings, date = new Date()) {
  const name = (settings.dailyNoteDateFormat || "YYYY-MM-DD")
    .replace(/YYYY/g, String(date.getFullYear()))
    .replace(/MM/g, String(date.getMonth() + 1).padStart(2, "0"))
    .replace(/DD/g, String(date.getDate()).padStart(2, "0"));
  const folder = settings.dailyNoteLocation.trim().replace(/^\/+|\/+$/g, "");
  const template = settings.dailyNoteTemplate.trim();
  const markdown = (s: string) => s.endsWith(".md") ? s : s + ".md";
  return {
    path: (folder ? folder + "/" : "") + markdown(name),
    templatePath: template && markdown(template),
    initial: "# " + name + "\n\n",
  };
}

// A calendar date is local, including the day on either side of a DST change.
export function changeMonth(day: Date, delta: number) {
  const last = new Date(day.getFullYear(), day.getMonth() + delta + 1, 0, 12);
  last.setDate(Math.min(day.getDate(), last.getDate()));
  return last;
}

function checkPath(path: string) {
  if (path.startsWith("__") || /[\\:*?"<>|\u0000-\u001f]/.test(path) ||
      path.split("/").some(part => !part.trim() || part.trim().startsWith("."))) {
    throw new Error("Choose a daily note path inside this vault.");
  }
}

// Only an explicit Create action can write. A stale Open never recreates a
// deleted note, and a file that appeared since the last tree wins the race.
export async function prepareDailyNote(
  api: Pick<DesktopAPI, "fileExists" | "readFile" | "createFile">,
  settings: DailySettings & Pick<AppSettings, "coreDailyNotes">,
  date: Date, create: boolean, current: () => boolean,
): Promise<{ path: string; created?: string; templateMissing?: boolean }> {
  function check() {
    if (!current() || settings.coreDailyNotes === false) throw new Error("Reopen Daily notes in this vault.");
  }
  check();
  const { path, templatePath, initial } = dailyNoteDetails(settings, date);
  checkPath(path);
  const exists = await api.fileExists(path);
  check();
  if (exists) return { path };
  if (!create) throw new Error("This daily note is no longer available. Refresh the Library and try again.");
  let content = initial;
  let templateMissing = false;
  if (templatePath) {
    checkPath(templatePath);
    try { content = (await api.readFile(templatePath)) || initial; }
    catch { templateMissing = true; }
    check();
    if (await api.fileExists(path)) return { path };
    check();
  }
  await api.createFile(path, content);
  check();
  return { path, created: content, templateMissing };
}
