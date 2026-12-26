use openonyx_core::vault::Vault;
use std::fs;
use std::io::ErrorKind;
use std::time::{Duration, SystemTime};

#[test]
fn observes_current_bytes_without_reusing_metadata_or_previous_roots() {
    let tmp = std::env::temp_dir().join(format!("onyx-parity-{}", std::process::id()));
    fs::create_dir(&tmp).unwrap();
    let a = tmp.join("A");
    let b = tmp.join("B");
    fs::create_dir(&a).unwrap();
    fs::create_dir(&b).unwrap();
    let path = "笔记👩🏽‍💻.md";
    let file = a.join(path);
    let first = Vault::open(&a).unwrap();
    let other = Vault::open(&b).unwrap();
    other.write(path, b"").unwrap();
    assert_eq!(first.read(path).unwrap_err().kind(), ErrorKind::NotFound);
    let handle = first.clone_handle().unwrap();
    let stamp = SystemTime::now() - Duration::from_secs(60);
    for bytes in [b"a\nb\r".as_slice(), b"a\rb\n", b"x\ry\n"] {
        fs::write(&file, bytes).unwrap();
        fs::File::options()
            .write(true)
            .open(&file)
            .unwrap()
            .set_modified(stamp)
            .unwrap();
        assert_eq!(handle.read(path).unwrap(), bytes);
        assert!(other.read(path).unwrap().is_empty());
    }
    fs::remove_file(&file).unwrap();
    assert!(!handle.exists(path).unwrap());
    fs::write(a.join("temp"), b"\xef\xbb\xbf\r\n").unwrap();
    fs::rename(a.join("temp"), &file).unwrap();
    assert_eq!(handle.read(path).unwrap(), b"\xef\xbb\xbf\r\n");
    assert!(handle.read("").is_err());
    assert!(handle.read("../B/test").is_err());
    fs::create_dir(a.join("folder")).unwrap();
    assert!(handle.read("folder").is_err());
    for bytes in [
        "",
        "no newline",
        "\r",
        "\n",
        "\r\n",
        "\u{feff}👩🏽‍💻\r\n字\nΩ\r",
    ] {
        first.write(path, bytes.as_bytes()).unwrap();
        assert_eq!(
            Vault::open(&a).unwrap().read(path).unwrap(),
            bytes.as_bytes()
        );
        assert!(other.read(path).unwrap().is_empty());
    }
    drop((first, other, handle));
    fs::remove_dir_all(tmp).unwrap();
}

#[cfg(target_os = "linux")]
#[test]
fn reads_respect_permissions_case_and_replacement() {
    use std::os::unix::fs::PermissionsExt;
    let tmp = std::env::temp_dir().join(format!("onyx-read-permissions-{}", std::process::id()));
    fs::create_dir(&tmp).unwrap();
    let vault = Vault::open(&tmp).unwrap();
    let file = tmp.join("Note.md");
    fs::write(&file, b"first").unwrap();
    fs::set_permissions(&file, fs::Permissions::from_mode(0o400)).unwrap();
    assert_eq!(vault.read("Note.md").unwrap(), b"first");
    assert!(!vault.exists("note.md").unwrap());
    fs::write(tmp.join("new"), [0, 255, 10]).unwrap();
    fs::rename(tmp.join("new"), &file).unwrap();
    assert_eq!(vault.read("Note.md").unwrap(), [0, 255, 10]);
    fs::set_permissions(&file, fs::Permissions::from_mode(0)).unwrap();
    // A privileged test runner can bypass mode bits.
    if let Err(e) = fs::read(&file) {
        assert_eq!(e.kind(), ErrorKind::PermissionDenied);
        assert_eq!(vault.read("Note.md").unwrap_err().kind(), e.kind());
    }
    drop(vault);
    fs::remove_dir_all(tmp).unwrap();
}
