use regex::Regex;
use serde::Serialize;
use std::{collections::HashSet, sync::LazyLock};

static LINKS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[\[([^\]]+)\]\]").unwrap());
static TAGS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?:^|[\s\u{feff}])#([a-zA-Z][a-zA-Z0-9_-]*)").unwrap());

#[derive(Serialize)]
pub struct NoteMetadata {
    path: String,
    name: String,
    links: Vec<String>,
    tags: Vec<String>,
}

pub fn extract(path: String, bytes: &[u8]) -> Result<NoteMetadata, String> {
    let text = std::str::from_utf8(bytes).map_err(|e| e.to_string())?;
    let collect = |pattern: &Regex| {
        let mut seen = HashSet::new();
        pattern
            .captures_iter(text)
            .map(|m| {
                m.get(1)
                    .unwrap()
                    .as_str()
                    .trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
            })
            .filter(|value| seen.insert(*value))
            .map(str::to_owned)
            .collect()
    };
    Ok(NoteMetadata {
        name: path
            .rsplit_once('.')
            .map_or(path.as_str(), |(name, _)| name)
            .to_owned(),
        path,
        links: collect(&LINKS),
        tags: collect(&TAGS),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_order_and_returns_only_metadata() {
        let note = extract(
            "dir/A.MD".into(),
            "\u{feff}#tag [[ B ]] [[B]] [[文]] x#skip #two-2 #tag private".as_bytes(),
        )
        .unwrap();
        assert_eq!(note.name, "dir/A");
        assert_eq!(note.links, ["B", "文"]);
        assert_eq!(note.tags, ["tag", "two-2"]);
        assert!(!serde_json::to_string(&note).unwrap().contains("private"));
        assert!(extract("invalid.md".into(), &[255]).is_err());
    }
}
