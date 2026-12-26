//! Capability-scoped vault filesystem operations.
use cap_std::{
    ambient_authority,
    fs::{Dir, OpenOptions},
};
use serde::Serialize;
use std::{
    io::{self, Write},
    path::{Component, Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::UNIX_EPOCH,
};

static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);

pub struct Vault {
    dir: Dir,
    root: PathBuf,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    name: String,
    path: String,
    absolute_path: String,
    is_directory: bool,
    extension: String,
    modified_at: u128,
    size: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    children: Option<Vec<FileEntry>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileMetadata {
    modified_at: u128,
    size: u64,
}

fn relative(path: &str) -> io::Result<&Path> {
    let path = Path::new(path);
    if path.as_os_str().is_empty()
        || path
            .components()
            .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "expected a nonempty vault-relative path",
        ));
    }
    Ok(path)
}

impl Vault {
    /// The caller must obtain `root` from an authorized directory selection.
    pub fn open(root: &Path) -> io::Result<Self> {
        Ok(Self {
            dir: Dir::open_ambient_dir(root, ambient_authority())?,
            root: root.to_path_buf(),
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn clone_handle(&self) -> io::Result<Self> {
        Ok(Self {
            dir: self.dir.try_clone()?,
            root: self.root.clone(),
        })
    }

    pub fn resolve_existing_inside(&self, path: &str) -> io::Result<PathBuf> {
        let rel = relative(path)?;
        // Verify through the capability-scoped directory handle first so symlinks
        // escaping the vault cannot be followed.
        self.dir.metadata(rel)?;
        let canonical_root = self.root.canonicalize()?;
        let canonical_target = self.root.join(rel).canonicalize()?;
        if !canonical_target.starts_with(&canonical_root) {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "path resolves outside the vault",
            ));
        }
        Ok(canonical_target)
    }

    pub fn read(&self, path: &str) -> io::Result<Vec<u8>> {
        self.dir.read(relative(path)?)
    }

    pub fn file_etag(&self, path: &str) -> io::Result<String> {
        let meta = self.dir.metadata(relative(path)?)?;
        if !meta.is_file() {
            return Err(io::Error::new(io::ErrorKind::NotFound, "not a file"));
        }
        let modified = meta
            .modified()
            .ok()
            .and_then(|time| time.into_std().duration_since(UNIX_EPOCH).ok())
            .map(|time| time.as_nanos())
            .unwrap_or(0);
        Ok(format!("\"{:x}-{:x}\"", meta.len(), modified))
    }

    pub fn metadata(&self, path: &str) -> io::Result<Option<FileMetadata>> {
        // The renderer probes the vault root to verify metadata capability;
        // directories are not note files and must return null.
        if path == "." {
            return Ok(None);
        }
        match self.dir.metadata(relative(path)?) {
            Ok(metadata) if metadata.is_file() => Ok(Some(FileMetadata {
                modified_at: metadata
                    .modified()
                    .ok()
                    .and_then(|time| time.into_std().duration_since(UNIX_EPOCH).ok())
                    .map(|time| time.as_millis())
                    .unwrap_or(0),
                size: metadata.len(),
            })),
            Ok(_) => Ok(None),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error),
        }
    }

    pub fn exists(&self, path: &str) -> io::Result<bool> {
        match self.dir.metadata(relative(path)?) {
            Ok(_) => Ok(true),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
            Err(error) => Err(error),
        }
    }

    pub fn mkdir(&self, path: &str) -> io::Result<()> {
        self.dir.create_dir_all(relative(path)?)
    }

    pub fn remove_file(&self, path: &str) -> io::Result<()> {
        self.dir.remove_file(relative(path)?)
    }

    pub fn remove_directory(&self, path: &str) -> io::Result<()> {
        self.dir.remove_dir_all(relative(path)?)
    }

    #[cfg(target_os = "linux")]
    pub fn rename(&self, from: &str, to: &str) -> io::Result<()> {
        let from = relative(from)?;
        let to = relative(to)?;
        let source_parent = from
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or(Path::new("."));
        let target_parent = to
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or(Path::new("."));
        self.dir.create_dir_all(target_parent)?;
        let source_dir = self.dir.open_dir(source_parent)?;
        let target_dir = self.dir.open_dir(target_parent)?;
        rustix::fs::renameat_with(
            &source_dir,
            from.file_name()
                .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "missing source"))?,
            &target_dir,
            to.file_name().ok_or_else(|| {
                io::Error::new(io::ErrorKind::InvalidInput, "missing destination")
            })?,
            rustix::fs::RenameFlags::NOREPLACE,
        )
        .map_err(Into::into)
    }

    #[cfg(not(target_os = "linux"))]
    pub fn rename(&self, from: &str, to: &str) -> io::Result<()> {
        let from = relative(from)?;
        let to = relative(to)?;
        if self.dir.exists(to) {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                "destination already exists",
            ));
        }
        if let Some(parent) = to.parent().filter(|p| !p.as_os_str().is_empty()) {
            self.dir.create_dir_all(parent)?;
        }
        self.dir.rename(from, &self.dir, to)
    }

    pub fn list_names(&self, path: &str) -> io::Result<Vec<String>> {
        let mut names = Vec::new();
        match self.dir.read_dir(relative(path)?) {
            Ok(entries) => {
                for entry in entries {
                    names.push(entry?.file_name().into_string().map_err(|_| {
                        io::Error::new(io::ErrorKind::InvalidData, "non-Unicode filename")
                    })?);
                }
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(names),
            Err(error) => return Err(error),
        }
        names.sort();
        Ok(names)
    }

    /// Create a note without ever overwriting an existing file.
    pub fn create(&self, path: &str, content: &[u8]) -> io::Result<()> {
        let path = relative(path)?;
        if let Some(parent) = path
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
        {
            self.dir.create_dir_all(parent)?;
        }
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        let mut file = self.dir.open_with(path, &options)?;
        file.write_all(content)?;
        file.sync_all()
    }

    pub fn tree(&self) -> io::Result<Vec<FileEntry>> {
        self.tree_at(Path::new(""))
    }

    /// Fresh backlink membership in tree order, including mixed-case suffixes.
    /// Complete the entire walk first so unrelated entry errors still propagate.
    pub fn markdown_paths(&self) -> io::Result<Vec<String>> {
        fn collect(entries: Vec<FileEntry>, paths: &mut Vec<String>) {
            for entry in entries {
                if entry.is_directory {
                    collect(entry.children.unwrap_or_default(), paths);
                } else if entry.path.to_lowercase().ends_with(".md") {
                    paths.push(entry.path);
                }
            }
        }
        let mut paths = Vec::new();
        collect(self.tree()?, &mut paths);
        Ok(paths)
    }

    pub fn find_by_name(&self, name: &str) -> io::Result<Option<String>> {
        fn find(entries: &[FileEntry], name: &str) -> Option<String> {
            for entry in entries {
                if entry.is_directory {
                    if let Some(found) = find(entry.children.as_deref().unwrap_or(&[]), name) {
                        return Some(found);
                    }
                } else if entry.name.eq_ignore_ascii_case(name) {
                    return Some(entry.path.clone());
                }
            }
            None
        }
        Ok(find(&self.tree()?, name))
    }

    fn tree_at(&self, parent: &Path) -> io::Result<Vec<FileEntry>> {
        let mut result = Vec::new();
        let directory = if parent.as_os_str().is_empty() {
            Path::new(".")
        } else {
            parent
        };
        for entry in self.dir.read_dir(directory)? {
            let entry = entry?;
            let name = entry.file_name().into_string().map_err(|_| {
                io::Error::new(
                    io::ErrorKind::InvalidData,
                    "vault contains a non-Unicode filename",
                )
            })?;
            if name.starts_with('.') || name == "node_modules" {
                continue;
            }
            let kind = entry.file_type()?;
            if kind.is_symlink() {
                continue;
            }
            let path = parent.join(&name);
            let metadata = entry.metadata()?;
            let is_directory = kind.is_dir();
            let modified_at = metadata
                .modified()
                .ok()
                .and_then(|time| time.into_std().duration_since(UNIX_EPOCH).ok())
                .map(|time| time.as_millis())
                .unwrap_or(0);
            result.push(FileEntry {
                name,
                path: path.to_string_lossy().replace('\\', "/"),
                absolute_path: self.root.join(&path).to_string_lossy().into_owned(),
                is_directory,
                extension: path
                    .extension()
                    .map(|ext| format!(".{}", ext.to_string_lossy()))
                    .unwrap_or_default(),
                modified_at,
                size: metadata.len(),
                children: if is_directory {
                    Some(self.tree_at(&path)?)
                } else {
                    None
                },
            });
        }
        result.sort_by(|a, b| {
            b.is_directory
                .cmp(&a.is_directory)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(result)
    }

    /// Atomically replace a file using a temporary sibling. Callers must
    /// serialize operations and keep the same vault selected for the duration.
    pub fn write(&self, path: &str, content: &[u8]) -> io::Result<()> {
        let destination = relative(path)?;
        let parent = destination.parent().unwrap_or(Path::new(""));
        if !parent.as_os_str().is_empty() {
            self.dir.create_dir_all(parent)?;
        }
        let existing_permissions = match self.dir.metadata(destination) {
            Ok(metadata) if metadata.is_file() => Some(metadata.permissions()),
            Ok(_) => {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "destination is not a file",
                ));
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => None,
            Err(error) => return Err(error),
        };
        let file_name = destination
            .file_name()
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "missing filename"))?;
        let mut temporary_name = std::ffi::OsString::from(".");
        temporary_name.push(file_name);
        temporary_name.push(format!(
            ".openonyx-{}-{}.tmp",
            std::process::id(),
            NEXT_TEMP.fetch_add(1, Ordering::Relaxed)
        ));
        let temporary: PathBuf = parent.join(temporary_name);
        let result = (|| {
            let mut options = OpenOptions::new();
            options.write(true).create_new(true);
            let mut file = self.dir.open_with(&temporary, &options)?;
            file.write_all(content)?;
            if let Some(permissions) = existing_permissions {
                file.set_permissions(permissions)?;
            }
            file.sync_all()?;
            self.dir.rename(&temporary, &self.dir, destination)
        })();
        if result.is_err() {
            let _ = self.dir.remove_file(&temporary);
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT_DIR: AtomicU64 = AtomicU64::new(0);
    fn root() -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "openonyx-cap-test-{}-{}",
            std::process::id(),
            NEXT_DIR.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&root).unwrap();
        root
    }
    #[test]
    fn writes_and_reopens_nested_unicode_notes() {
        let root = root();
        let vault = Vault::open(&root).unwrap();
        vault
            .write("folder/note.md", "first 📝".as_bytes())
            .unwrap();
        vault
            .write("folder/note.md", "second 📝".as_bytes())
            .unwrap();
        drop(vault);
        assert_eq!(
            Vault::open(&root).unwrap().read("folder/note.md").unwrap(),
            "second 📝".as_bytes()
        );
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn rejects_parent_and_absolute_paths() {
        let root = root();
        let vault = Vault::open(&root).unwrap();
        assert!(vault.write("../escape.md", b"x").is_err());
        assert!(vault.read(root.join("note.md").to_str().unwrap()).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
    #[cfg(unix)]
    #[test]
    fn rejects_symlink_escape() {
        let outside = root();
        let root = root();
        std::os::unix::fs::symlink(&outside, root.join("escape")).unwrap();
        let vault = Vault::open(&root).unwrap();
        assert!(vault.write("escape/note.md", b"x").is_err());
        assert!(!outside.join("note.md").exists());
        std::fs::remove_dir_all(root).unwrap();
        std::fs::remove_dir_all(outside).unwrap();
    }

    #[test]
    fn tree_contains_notes_and_excludes_private_metadata() {
        let root = root();
        let vault = Vault::open(&root).unwrap();
        vault.write("folder/note.md", b"note").unwrap();
        vault.write(".openonyx/settings.json", b"{}").unwrap();
        let tree = vault.tree().unwrap();
        assert_eq!(tree.len(), 1);
        assert_eq!(tree[0].path, "folder");
        assert_eq!(tree[0].children.as_ref().unwrap()[0].path, "folder/note.md");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn create_never_overwrites_existing_note() {
        let root = root();
        let vault = Vault::open(&root).unwrap();
        vault.create("note.md", b"original").unwrap();
        assert!(vault.create("note.md", b"replacement").is_err());
        assert_eq!(vault.read("note.md").unwrap(), b"original");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn saving_preserves_existing_file_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let root = root();
        let vault = Vault::open(&root).unwrap();
        vault.create("note.md", b"original").unwrap();
        std::fs::set_permissions(root.join("note.md"), std::fs::Permissions::from_mode(0o640))
            .unwrap();
        vault.write("note.md", b"updated").unwrap();
        assert_eq!(
            std::fs::metadata(root.join("note.md"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o640
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn metadata_and_directory_operations_stay_in_vault() {
        let root = root();
        let vault = Vault::open(&root).unwrap();
        assert!(vault.metadata(".").unwrap().is_none());
        vault.mkdir("folder").unwrap();
        vault.write("folder/note.md", b"hello").unwrap();
        assert!(vault.exists("folder/note.md").unwrap());
        assert_eq!(vault.metadata("folder/note.md").unwrap().unwrap().size, 5);
        assert_eq!(vault.list_names("folder").unwrap(), ["note.md"]);
        vault.remove_file("folder/note.md").unwrap();
        assert!(vault.metadata("folder/note.md").unwrap().is_none());
        vault.remove_directory("folder").unwrap();
        assert!(!vault.exists("folder").unwrap());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn rename_never_overwrites_an_existing_file() {
        let root = root();
        let vault = Vault::open(&root).unwrap();
        vault.write("a.md", b"first").unwrap();
        vault.write("b.md", b"second").unwrap();
        assert_eq!(
            vault.rename("a.md", "b.md").unwrap_err().kind(),
            io::ErrorKind::AlreadyExists
        );
        assert_eq!(vault.read("a.md").unwrap(), b"first");
        assert_eq!(vault.read("b.md").unwrap(), b"second");
        vault.rename("a.md", "nested/c.md").unwrap();
        assert_eq!(vault.read("nested/c.md").unwrap(), b"first");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn rename_rejects_symlinked_parent_outside_vault() {
        let outside = root();
        let root = root();
        std::os::unix::fs::symlink(&outside, root.join("escape")).unwrap();
        let vault = Vault::open(&root).unwrap();
        vault.write("note.md", b"safe").unwrap();
        assert!(vault.rename("note.md", "escape/note.md").is_err());
        assert!(!outside.join("note.md").exists());
        assert_eq!(vault.read("note.md").unwrap(), b"safe");
        std::fs::remove_dir_all(root).unwrap();
        std::fs::remove_dir_all(outside).unwrap();
    }
}
