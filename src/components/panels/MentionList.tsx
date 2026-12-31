import { ChevronRight } from "lucide-react";
import { getNoteName } from "../../utils/helpers";

type Match = { line: number; context: string; matchStart?: number; matchEnd?: number };

interface Props {
  groups: { path: string; matches: Match[] }[];
  navigate: (path: string, line?: number) => void;
  empty: string;
  loading: boolean;
}

export function MentionList({ groups, navigate, empty, loading }: Props) {
  if (loading || !groups.length) {
    return <p className="note-tools-empty" role="status">{loading ? "Finding mentions…" : empty}</p>;
  }
  return <>
    {groups.map(({ path, matches }) => {
      const folder = path.split("/").slice(0, -1).join(" / ");
      return <details key={path} className="note-tools-group" open>
        <summary title={path}>
          <ChevronRight size={14} />
          <span>{getNoteName(path)}{folder && <small>{folder}</small>}</span>
          <span>{matches.length}</span>
        </summary>
        {matches.map(({ context, line, matchStart, matchEnd }, i) =>
          <button className="note-tools-snippet" type="button" key={i} onClick={() => navigate(path, line)}
            title={"Line " + line + " · " + context}>
            <span>{line}</span>
            <span>{matchStart === undefined ? context : <>
              {context.slice(0, matchStart)}<mark>{context.slice(matchStart, matchEnd)}</mark>{context.slice(matchEnd)}
            </>}</span>
          </button>)}
      </details>;
    })}
  </>;
}
