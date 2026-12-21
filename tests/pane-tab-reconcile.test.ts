import { expect, it } from 'vitest';
import { createLeaf, findLeafWithTab } from '../src/components/layout/SplitPaneContainer';
import { reconcilePaneTabs } from '../src/utils/reconcilePaneTabs';

it('opens a new note in the editor when it replaces the last new-tab pane', () => {
  const newTab = { id: 'empty', path: '__new_tab__', name: 'New tab', isModified: false };
  const note = { id: 'note', path: 'note.md', name: 'note', isModified: false };
  const leaf = createLeaf([newTab]);
  const { tree, newFocusedLeafId } = reconcilePaneTabs(leaf, ['empty'], [note], leaf.id);
  const target = findLeafWithTab(tree, note.id);
  expect(target?.id).toBe(newFocusedLeafId);
  expect(target?.activeTabId).toBe(note.id);
  expect(findLeafWithTab(tree, newTab.id)).toBeNull();
});
