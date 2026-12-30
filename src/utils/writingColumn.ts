/**
 * Difference between the free space on either side of a single note pane.
 * Measure the actual flex layout, including panel margins and temporary
 * widths during a drag. Floating panels don't consume any of this space.
 */
export function observeWritingColumn(column: HTMLElement, panels: (HTMLElement | null)[]) {
  const workspace = column.closest<HTMLElement>(".studio-app");
  if (!workspace || typeof ResizeObserver === "undefined") return;
  const update = () => {
    const bounds = workspace.getBoundingClientRect();
    if (!bounds.width) return;
    const pane = column.getBoundingClientRect();
    const balance = (bounds.right - pane.right) - (pane.left - bounds.left);
    // Body zoom scales client rectangles, but CSS lengths are unscaled.
    const value = `${balance * workspace.offsetWidth / bounds.width}px`;
    if (column.style.getPropertyValue("--note-balance") !== value) {
      column.style.setProperty("--note-balance", value);
    }
  };
  const observer = new ResizeObserver(update);
  for (const target of [workspace, column, ...panels]) {
    if (target) observer.observe(target, { box: "border-box" });
  }
  return () => {
    observer.disconnect();
    column.style.removeProperty("--note-balance");
  };
}
