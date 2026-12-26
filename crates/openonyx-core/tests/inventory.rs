//! The later caller can observe a change even when no watch callback is delivered.
use openonyx_core::vault::Vault;
use std::fs;
use std::path::PathBuf;

struct Synthetic(PathBuf);
impl Synthetic {
    fn new(suffix: &str) -> Self {
        let path = std::env::temp_dir().join(format!("oo-tree-{}-{suffix}", std::process::id()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
}

impl Drop for Synthetic {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

#[test]
fn later_membership_must_observe_nested_changes_without_watcher_help() {
    let root = Synthetic::new("moves");
    let vault = Vault::open(&root.0).unwrap();
    let folder = root.0.join("dir/子");
    fs::create_dir_all(&folder).unwrap();
    for hidden in [".hidden", "node_modules"] {
        let excluded = root.0.join(hidden);
        fs::create_dir(&excluded).unwrap();
        fs::write(excluded.join("omit.md"), []).unwrap();
    }
    assert!(vault.find_by_name("omit.md").unwrap().is_none());
    let earlier = vault.tree().unwrap();
    assert!(vault.find_by_name("a.md").unwrap().is_none());
    #[cfg(unix)]
    let before = folder.metadata().unwrap().modified().unwrap();
    fs::write(folder.join("a.MD"), b"\xef\xbb\xbf[[target]]\r\n").unwrap();
    #[cfg(unix)]
    fs::File::open(&folder)
        .unwrap()
        .set_modified(before)
        .unwrap();
    assert_eq!(
        vault.find_by_name("a.md").unwrap().as_deref(),
        Some("dir/子/a.MD")
    );
    fs::rename(root.0.join("dir"), root.0.join("other")).unwrap();
    assert_eq!(
        vault.find_by_name("a.md").unwrap().as_deref(),
        Some("other/子/a.MD")
    );
    let moved = root.0.join("other/子");
    fs::rename(moved.join("a.MD"), moved.join("next.md")).unwrap();
    assert!(vault.find_by_name("a.md").unwrap().is_none());
    fs::write(moved.join("attachment.bin"), [0, 255]).unwrap();
    assert!(vault.find_by_name("attachment.bin").unwrap().is_some());
    fs::remove_dir_all(root.0.join("other")).unwrap();
    assert!(vault.find_by_name("next.md").unwrap().is_none());
    assert!(vault.tree().unwrap().is_empty());
    assert_eq!(earlier.len(), 1);
}

#[cfg(unix)]
#[test]
fn a_saved_tree_cannot_prove_current_access_or_enumerability() {
    use std::ffi::OsStr;
    use std::os::unix::{
        ffi::OsStrExt,
        fs::{PermissionsExt, symlink},
    };
    let root = Synthetic::new("permission");
    let vault = Vault::open(&root.0).unwrap();
    let dir = root.0.join("nested");
    fs::create_dir(&dir).unwrap();
    fs::write(dir.join("one.md"), b"one").unwrap();
    let outside = Synthetic::new("symlink-target");
    fs::write(outside.0.join("target.md"), b"private synthetic").unwrap();
    symlink(outside.0.join("target.md"), root.0.join("link.md")).unwrap();
    assert!(vault.find_by_name("link.md").unwrap().is_none());
    let saved = vault.tree().unwrap();
    fs::set_permissions(&dir, fs::Permissions::from_mode(0)).unwrap();
    let denied = fs::read_dir(&dir).is_err();
    let result = vault.tree();
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
    if denied {
        assert_eq!(
            result.err().unwrap().kind(),
            std::io::ErrorKind::PermissionDenied
        );
    }
    fs::write(dir.join(OsStr::from_bytes(b"invalid-\xff.md")), []).unwrap();
    assert_eq!(
        vault.tree().err().unwrap().kind(),
        std::io::ErrorKind::InvalidData
    );
    assert_eq!(saved.len(), 1);
}
