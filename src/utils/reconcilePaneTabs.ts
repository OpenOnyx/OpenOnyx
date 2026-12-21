import type { PaneNode, Tab } from '../types';
import { createLeaf, findFirstLeaf, findLeafById, findLeafWithTab, insertTabIntoLeaf, removeTabFromTree } from '../components/layout/SplitPaneContainer';

/** Apply both removals and additions, including replacement of the last tab. */
export function reconcilePaneTabs(previous: PaneNode, removed: string[], added: Tab[], focusedLeafId: string): { tree: PaneNode; newFocusedLeafId?: string } {
  let tree = previous;
  let newFocusedLeafId: string | undefined;
  for (const id of removed) {
    const result = removeTabFromTree(tree, id);
    if (result) tree = result;
    else {
      tree = createLeaf([]);
      newFocusedLeafId = tree.id;
    }
  }
  for (const tab of added) {
    if (!findLeafWithTab(tree, tab.id)) {
      const target = findLeafById(tree, newFocusedLeafId ?? focusedLeafId) || findFirstLeaf(tree);
      tree = insertTabIntoLeaf(tree, target.id, tab);
    }
  }
  return { tree, newFocusedLeafId };
}
