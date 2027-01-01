export const noteToolNames = {
  outline: "Outline",
  backlinks: "Backlinks",
  outgoing: "Outgoing links",
  unlinked: "Unlinked mentions",
  properties: "Properties",
  tasks: "Tasks",
  tags: "Tags",
  ai: "Ask Onyx",
};

export type NoteTool = keyof typeof noteToolNames;

export function isNoteTool(value: unknown): value is NoteTool {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(noteToolNames, value);
}
