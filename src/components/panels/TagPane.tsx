/**
 * Tag Pane - Browse and Filter by Tags
 *
 * Shows all tags in the vault with counts,
 * allows clicking to filter/search by tag.
 */

import React, { useState, useEffect } from "react";
import { Hash, ChevronRight, FileText } from "lucide-react";
import { getAPI } from "../../utils/api";

interface TagPaneProps {
  visible: boolean;
  onTagClick: (tag: string) => void;
}

interface TagData {
  name: string;
  count: number;
  files: string[];
}

export function TagPane({ visible, onTagClick }: TagPaneProps) {
  const [tags, setTags] = useState<TagData[]>([]);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const loadTags = async () => {
      try {
        const api = getAPI();
        const tagMap = await api.getAllTags();

        const tagList: TagData[] = Object.entries(tagMap).map(
          ([name, files]) => ({
            name,
            count: files.length,
            files,
          }),
        );

        // Sort by count descending, then alphabetically
        tagList.sort((a, b) => {
          if (b.count !== a.count) return b.count - a.count;
          return a.name.localeCompare(b.name);
        });

        if (active) setTags(tagList);
      } catch (err) {
        if (active) setFailed(true);
      } finally {
        if (active) setLoading(false);
      }
    };

    if (visible) {
      loadTags();
    }
    return () => { active = false; };
  }, [visible]);

  if (!visible) return null;
  if (loading || failed || !tags.length) {
    return <p role="status" className="note-tools-empty">
      {loading ? "Loading tags…" : failed ? "Could not load tags for this vault." : "Add a #tag to a note to group related notes here."}
    </p>;
  }
  return <>
    {tags.map(tag => <details className="note-tools-group" key={tag.name}>
      <summary title={tag.name}>
        <ChevronRight size={14}/><Hash size={14}/><span>{tag.name}</span><span>{tag.count}</span>
      </summary>
      {tag.files.map(file => <button type="button" className="note-tools-link" key={file} title={file}
        onClick={() => onTagClick(file)}>
        <FileText size={15}/><span>{file.replace(/\.md$/i, "")}</span>
      </button>)}
    </details>)}
  </>;
}
