import React, { useState, useEffect, useMemo } from "react";
import { MentionList } from "./MentionList";
import { getAPI } from "../../utils/api";
import { getNoteName } from "../../utils/helpers";

const api = getAPI();

interface UnlinkedMention {
  path: string;
  name: string;
  line: number;
  context: string;
  matchStart: number;
  matchEnd: number;
}

interface UnlinkedMentionsPanelProps {
  currentNotePath: string | null;
  currentNoteName: string;
  visible: boolean;
  onNavigate: (path: string, line?: number) => void;
}

export function UnlinkedMentionsPanel({
  currentNotePath,
  currentNoteName,
  visible,
  onNavigate,
}: UnlinkedMentionsPanelProps) {
  const [mentions, setMentions] = useState<UnlinkedMention[]>([]);
  const [loading, setLoading] = useState(false);

  // Search for unlinked mentions when note changes
  useEffect(() => {
    if (!visible || !currentNoteName || currentNoteName.length < 2) {
      setMentions([]);
      setLoading(false);
      return;
    }

    let active = true;
    const searchMentions = async () => {
      setLoading(true);
      try {
        const results = await api.search(currentNoteName);
        if (!active) return;

        const foundMentions: UnlinkedMention[] = [];

        for (const result of results) {
          if (result.path === currentNotePath) continue;

          const content = await api.readFile(result.path);
          if (!active) return;

          const lines = content.split("\n");
          const escapedName = currentNoteName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const namePattern = new RegExp(
            `(?<!\\[\\[)\\b${escapedName}\\b(?!\\]\\])`,
            "gi"
          );

          lines.forEach((line, lineIndex) => {
            let match;
            while ((match = namePattern.exec(line)) !== null) {
              const beforeMatch = line.substring(0, match.index);
              const afterMatch = line.substring(match.index + match[0].length);

              if (beforeMatch.includes("[[") && !beforeMatch.includes("]]"))
                continue;
              if (afterMatch.includes("]]") && !afterMatch.includes("[["))
                continue;

              const contextStart = Math.max(0, match.index - 30);
              const contextEnd = Math.min(
                line.length,
                match.index + match[0].length + 30
              );
              const contextText = line.substring(contextStart, contextEnd);

              foundMentions.push({
                path: result.path,
                name: getNoteName(result.path),
                line: lineIndex + 1,
                context:
                  (contextStart > 0 ? "..." : "") +
                  contextText +
                  (contextEnd < line.length ? "..." : ""),
                matchStart:
                  match.index - contextStart + (contextStart > 0 ? 3 : 0),
                matchEnd:
                  match.index -
                  contextStart +
                  match[0].length +
                  (contextStart > 0 ? 3 : 0),
              });
            }
          });
        }

        if (active) {
          setMentions(foundMentions);
        }
      } catch (err) {
        console.error("Error searching for unlinked mentions:", err);
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    void searchMentions();

    return () => {
      active = false;
    };
  }, [currentNotePath, currentNoteName, visible]);

  // Group by file
  const groupedMentions = useMemo(() => {
    const groups = new Map<string, UnlinkedMention[]>();
    mentions.forEach((m) => {
      if (!groups.has(m.path)) groups.set(m.path, []);
      groups.get(m.path)!.push(m);
    });
    return groups;
  }, [mentions]);

  if (!visible) return null;

  return <MentionList groups={Array.from(groupedMentions, ([path, matches]) => ({ path, matches }))}
    loading={loading} navigate={onNavigate} empty="No other notes mention this title without linking to it." />;
}
