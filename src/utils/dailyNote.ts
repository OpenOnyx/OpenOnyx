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
