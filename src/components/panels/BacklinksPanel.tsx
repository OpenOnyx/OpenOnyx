import React, { useState, useEffect } from "react";
import { MentionList } from "./MentionList";
import { getNoteName } from "../../utils/helpers";
import { getAPI } from "../../utils/api";

const api = getAPI();

interface BacklinkMatch {
  line: number;
  context: string;
}

interface BacklinkGroup {
  path: string;
  name: string;
  matches: BacklinkMatch[];
}

interface BacklinksPanelProps {
  backlinks: string[];
  currentNoteName: string;
  onBacklinkClick: (path: string, line?: number) => void;
}

export function BacklinksPanel({
  backlinks,
  currentNoteName,
  onBacklinkClick,
}: BacklinksPanelProps) {
  const [groups, setGroups] = useState<BacklinkGroup[]>([]);
  const [loading, setLoading] = useState(false);

  // Load and parse content for backlinks
  useEffect(() => {
    if (!backlinks || backlinks.length === 0 || !currentNoteName) {
      setGroups([]);
      setLoading(false);
      return;
    }

    let active = true;
    const loadContexts = async () => {
      setLoading(true);
      const newGroups: BacklinkGroup[] = [];

      for (const path of backlinks) {
        try {
          const content = await api.readFile(path);
          if (!active) return;

          const lines = content.split("\n");
          const matches: BacklinkMatch[] = [];

          // Escape note name for regex
          const escapedName = currentNoteName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const pattern = new RegExp(
            `\\[\\[${escapedName}(?:#[^\\]|]*)?(?:\\|[^\\]]*)?\\]\\]`,
            "i"
          );

          lines.forEach((lineText, index) => {
            if (pattern.test(lineText)) {
              matches.push({
                line: index + 1,
                context: lineText.trim(),
              });
            }
          });

          // Fallback if no exact link matches found (e.g. non-markdown or manual links)
          if (matches.length === 0) {
            matches.push({
              line: 1,
              context: getNoteName(path),
            });
          }

          newGroups.push({
            path,
            name: getNoteName(path),
            matches,
          });
        } catch (err) {
          if (!active) return;
          console.error("Error reading backlink content:", err);
          newGroups.push({
            path,
            name: getNoteName(path),
            matches: [{ line: 1, context: getNoteName(path) }],
          });
        }
      }

      if (active) {
        setGroups(newGroups);
        setLoading(false);
      }
    };

    void loadContexts();

    return () => {
      active = false;
    };
  }, [backlinks, currentNoteName]);

  return <MentionList groups={groups} loading={loading} navigate={onBacklinkClick}
    empty="Notes that link here will appear as backlinks." />;
}
