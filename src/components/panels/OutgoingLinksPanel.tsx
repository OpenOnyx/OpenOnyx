import React, { useMemo, useState } from "react";
import { Link as LinkIcon, ChevronRight, FilePlus2 } from "lucide-react";

interface OutgoingLinksPanelProps {
  content: string;
  allNoteNames: { name: string; path: string }[];
  activeFileName: string;
  onLinkClick: (linkName: string) => void;
  visible: boolean;
}

export function OutgoingLinksPanel({
  content,
  allNoteNames,
  activeFileName,
  onLinkClick,
  visible,
}: OutgoingLinksPanelProps) {
  const [unlinkedExpanded, setUnlinkedExpanded] = useState(false);

  // Extract wiki-links from content
  const links = useMemo(() => {
    if (!content) return [];

    const linkRegex = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
    const found = new Set<string>();
    let match;

    while ((match = linkRegex.exec(content)) !== null) {
      found.add(match[1].trim());
    }

    // Convert to array with existence check and parent folder lookup
    const existingNotesMap = new Map<string, string>();
    allNoteNames.forEach((n) => {
      const cleanName = n.name.replace(/\.md$/, "");
      existingNotesMap.set(cleanName.toLowerCase(), n.path);
      existingNotesMap.set(n.path.replace(/\.md$/i, "").toLowerCase(), n.path);
    });

    return Array.from(found)
      .map((name) => {
        const cleanName = name.replace(/\.md$/i, "").toLowerCase();
        const path = existingNotesMap.get(cleanName);
        const exists = !!path;

        let parentFolder = "";
        if (path) {
          const parts = path.split("/");
          parts.pop(); // Remove note name
          parentFolder = parts.join("/");
        }

        return {
          name,
          exists,
          parentFolder,
        };
      })
      .sort((a, b) => {
        if (a.exists !== b.exists) return a.exists ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [content, allNoteNames]);

  // Find unlinked outgoing mentions
  const unlinkedMentions = useMemo(() => {
    if (!unlinkedExpanded || !content || !allNoteNames || !activeFileName) return [];

    const found = new Map<string, { name: string; parentFolder: string }>();
    const currentCleanName = activeFileName.replace(/\.md$/, "").toLowerCase();

    allNoteNames.forEach((note) => {
      const cleanName = note.name.replace(/\.md$/, "");
      if (cleanName.toLowerCase() === currentCleanName) return; // Skip current note
      if (cleanName.length < 2) return; // Skip tiny names

      // Escape regex special chars
      const escapedName = cleanName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // Check if note name appears as a word boundary and is NOT inside [[...]]
      const pattern = new RegExp(
        `(?<!\\[\\[)\\b${escapedName}\\b(?!\\]\\])`,
        "gi"
      );

      if (pattern.test(content)) {
        const parts = note.path.split("/");
        parts.pop();
        found.set(cleanName.toLowerCase(), {
          name: cleanName,
          parentFolder: parts.join("/"),
        });
      }
    });

    return Array.from(found.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [content, allNoteNames, activeFileName, unlinkedExpanded]);

  if (!visible) return null;

  function row({ name, parentFolder, exists = true }: { name: string; parentFolder: string; exists?: boolean }) {
    const Icon = exists ? LinkIcon : FilePlus2;
    return <button key={name} type="button" className="note-tools-link" onClick={() => onLinkClick(name)}
      title={exists ? name : "Create " + name}>
      <Icon size={15} />
      <span>{name}{parentFolder && <small>{parentFolder}</small>}</span>
      {!exists && <small>Missing</small>}
    </button>;
  }

  return <>
    <details className="note-tools-group" open>
      <summary><ChevronRight size={14}/><span>Linked notes</span><span>{links.length}</span></summary>
      {links.length ? links.map(row) : <p className="note-tools-empty">Use [[note name]] to link to another note.</p>}
    </details>
    <details className="note-tools-group" onToggle={event => setUnlinkedExpanded(event.currentTarget.open)}>
      <summary><ChevronRight size={14}/><span>Names without links</span>
        {unlinkedExpanded && <span>{unlinkedMentions.length}</span>}
      </summary>
      {unlinkedExpanded && (unlinkedMentions.length ? unlinkedMentions.map(row)
        : <p className="note-tools-empty">No other note titles found in this text.</p>)}
    </details>
  </>;
}
