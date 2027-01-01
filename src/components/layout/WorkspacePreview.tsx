import React from "react";
import { folderFromTab, folderTabName } from "../../utils/folderTabs";
import { type SavedWorkspace } from "../../utils/savedWorkspaces";
import { isNoteTool, noteToolNames } from "../../utils/noteTools";

type Layout = SavedWorkspace["layout"];
export function workspaceLabel(layout: Layout): string {
  if ("notes" in layout) {
    const path = layout.notes[layout.active];
    const folder = folderFromTab(path);
    if (folder !== null) return folderTabName(folder);
    return path.split("/").pop()!.replace(/\.md$/i,"");
  }
  return layout.children.map(workspaceLabel).join(layout.direction === "horizontal" ? " · " : " / ");
}

function Pane({ layout }: { layout: Layout }) {
  if ("notes" in layout) return <span className="nt-mini-page" data-focused={layout.focused}>
    <span>{layout.notes.slice(0,5).map((_,i) => <i key={i} data-active={i === layout.active}/>)}</span>
    <i/><i/><i/>
  </span>;
  return <span className="nt-mini-split" style={{flexDirection:layout.direction === "horizontal" ? "row" : "column"}}>
    {layout.children.map((child,i) => <span key={i} style={{ flex:i === 0 ? layout.ratio : 1-layout.ratio }}>
      <Pane layout={child}/>
    </span>)}
  </span>;
}

export function WorkspacePreview({ item }: {item:SavedWorkspace}) {
  const panels = item.panels;
  const tools = panels?.showRightSidebar && isNoteTool(panels.rightSidebarTab) ? noteToolNames[panels.rightSidebarTab] : "";
  return <>
    <span className="nt-layout-picture" aria-hidden="true">
      {panels?.showSidebar && <i/>}
      <Pane layout={item.layout}/>
      {tools && <i/>}
    </span>
    <span className="nt-layout-copy">{item.name}
      <small>{[workspaceLabel(item.layout), panels?.showSidebar && "Library", tools].filter(Boolean).join(" · ")}</small>
    </span>
  </>;
}
