import { expect, it, vi } from "vitest";
import { noteTasks, taskEdit, toggleTask, type TaskContext } from "../src/utils/vaultTasks";
import { DraftStatus } from "../src/context/DraftStatus";

it("indexes Markdown tasks outside metadata, code and examples", () => {
  const src = "---\n- [ ] meta\n---\n\n- [ ] one\n  - [X] two\n\n~~~txt\n- [ ] three\n~~~\n\n1. [x] four\n";
  expect(noteTasks(src).map(t => [t.label,t.line,t.done])).toEqual([["one",5,false],["two",6,true],["four",12,true]]);
});
it("changes only the chosen marker and rejects a stale row", () => {
  const text = "\uFEFF- [ ] one\r\n- [ ] one\n";
  const t = noteTasks(text)[1];
  expect(taskEdit(text,t).content).toBe("\uFEFF- [ ] one\r\n- [x] one\n");
  expect(() => taskEdit(text.replaceAll("one","new"), t)).toThrow();
});
it("never overwrites a conflicting change or a dirty tab", async () => {
  const text = "- [ ] one";
  const api = { readFile: vi.fn().mockResolvedValueOnce(text).mockResolvedValue(text+"!"), writeFile: vi.fn() };
  const ctx = {api,drafts:new DraftStatus(),tabs:()=>[],ownsVault:()=>true} as unknown as TaskContext;
  await expect(toggleTask("a.md",noteTasks(text)[0],ctx)).rejects.toThrow();
  api.readFile.mockResolvedValue(text);
  ctx.tabs=()=>[{id:"1",path:"a.md",isModified:true}];
  await expect(toggleTask("a.md",noteTasks(text)[0],ctx)).rejects.toThrow();
  expect(api.writeFile).not.toHaveBeenCalled();
});
