//! Tauri commands for the capability-scoped vault. This bridge remains disabled
//! in the renderer until the rest of its required contract is implemented.
use crate::vault::Vault;
use notify::{EventKind, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    path::PathBuf,
    sync::Mutex,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;

pub struct VaultState {
    inner: Mutex<Inner>,
    history_file: PathBuf,
    preview_vault: Option<PathBuf>,
}

#[derive(Default)]
struct Inner {
    approved: HashSet<PathBuf>,
    current: Option<(PathBuf, Vault)>,
    selection: std::sync::Arc<()>,
    history: History,
    watcher: Option<notify::RecommendedWatcher>,
    approved_imports: HashMap<PathBuf, std::fs::File>,
    image_index: Option<HashMap<String, String>>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct History {
    current_vault_path: Option<PathBuf>,
    previous_vault_paths: Vec<PathBuf>,
}

impl VaultState {
    pub fn load(app: &AppHandle) -> Result<Self, String> {
        let history_file = app
            .path()
            .app_data_dir()
            .map_err(|e| e.to_string())?
            .join("vault-history.json");
        #[allow(unused_mut)]
        let mut state = Self::from_history(history_file);
        #[cfg(debug_assertions)]
        if let Some(path) = std::env::var_os("OPENONYX_PREVIEW_VAULT_ROOT") {
            let allowed = PathBuf::from(path)
                .canonicalize()
                .map_err(|e| e.to_string())?;
            let mut inner = state.inner.lock().map_err(|e| e.to_string())?;
            if inner
                .current
                .as_ref()
                .is_some_and(|(root, _)| root != &allowed)
            {
                inner.selection = Default::default();
                inner.current = None;
            }
            inner.approved.retain(|root| root == &allowed);
            state.preview_vault = Some(allowed);
        }
        Ok(state)
    }

    fn from_history(history_file: PathBuf) -> Self {
        let history: History = std::fs::read(&history_file)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        let mut inner = Inner {
            history,
            ..Inner::default()
        };
        for path in &inner.history.previous_vault_paths {
            if let Ok(canonical) = path.canonicalize() {
                if canonical == *path && canonical.is_dir() {
                    inner.approved.insert(canonical);
                }
            }
        }
        if let Some(path) = inner.history.current_vault_path.clone() {
            if let Ok(canonical) = path.canonicalize() {
                if inner.approved.contains(&canonical) {
                    if let Ok(vault) = Vault::open(&canonical) {
                        inner.selection = Default::default();
                        inner.current = Some((canonical, vault));
                    }
                }
            }
        }
        Self {
            inner: Mutex::new(inner),
            history_file,
            preview_vault: None,
        }
    }

    fn persist(&self, history: &History) -> Result<(), String> {
        let parent = self.history_file.parent().ok_or("Invalid history path")?;
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        let temporary = self.history_file.with_extension("json.tmp");
        let bytes = serde_json::to_vec(history).map_err(|e| e.to_string())?;
        std::fs::write(&temporary, bytes).map_err(|e| e.to_string())?;
        std::fs::rename(temporary, &self.history_file).map_err(|e| e.to_string())
    }

    fn switch(&self, path: &str) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        let next = if path.is_empty() {
            None
        } else {
            let root = PathBuf::from(path)
                .canonicalize()
                .map_err(|e| e.to_string())?;
            if self
                .preview_vault
                .as_ref()
                .is_some_and(|allowed| allowed != &root)
            {
                return Err("Preview is restricted to its test vault".into());
            }
            if !inner.approved.contains(&root) {
                return Err("Vault must be selected in the native folder dialog".into());
            }
            let vault = Vault::open(&root).map_err(|e| e.to_string())?;
            Some((root, vault))
        };
        let mut history = inner.history.clone();
        history.current_vault_path = next.as_ref().map(|(root, _)| root.clone());
        if let Some((root, _)) = &next {
            history.previous_vault_paths.retain(|entry| entry != root);
            history.previous_vault_paths.insert(0, root.clone());
            history.previous_vault_paths.truncate(20);
        }
        self.persist(&history)?;
        inner.history = history;
        inner.selection = Default::default();
        inner.current = next;
        inner.approved_imports.clear();
        inner.image_index = None;
        let old_watcher = inner.watcher.take();
        drop(inner);
        drop(old_watcher);
        Ok(())
    }
}

impl Inner {
    #[cfg(test)]
    fn activate(&mut self, path: &str) -> Result<(), String> {
        self.image_index = None;
        if path.is_empty() {
            self.current = None;
            self.selection = Default::default();
            return Ok(());
        }
        let path = PathBuf::from(path)
            .canonicalize()
            .map_err(|e| e.to_string())?;
        if !self.approved.contains(&path) {
            return Err("Vault must be selected in the native folder dialog".into());
        }
        let vault = Vault::open(&path).map_err(|e| e.to_string())?;
        self.current = Some((path, vault));
        self.selection = Default::default();
        Ok(())
    }

    fn save(&self, path: &str, content: &[u8], expected_vault: &str) -> Result<(), String> {
        let (root, vault) = self.current.as_ref().ok_or("No vault selected")?;
        if PathBuf::from(expected_vault) != *root {
            return Err("Vault changed before save".into());
        }
        vault.write(path, content).map_err(|e| e.to_string())
    }

    fn selected_imports(&mut self, paths: Vec<String>) -> Result<Vec<(String, Vec<u8>)>, String> {
        use std::io::{Read, Seek, SeekFrom};
        let mut imports = Vec::new();
        for path in paths {
            let path = PathBuf::from(path);
            let name = path
                .file_name()
                .and_then(|value| value.to_str())
                .ok_or("Invalid filename")?
                .to_owned();
            let file = self
                .approved_imports
                .get_mut(&path)
                .ok_or("File must be selected in the native dialog")?;
            file.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
            let mut bytes = Vec::new();
            file.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
            imports.push((name, bytes));
        }
        Ok(imports)
    }
}

#[tauri::command]
pub async fn select_vault(
    app: AppHandle,
    state: State<'_, VaultState>,
) -> Result<Option<String>, String> {
    let selected =
        tauri::async_runtime::spawn_blocking(move || app.dialog().file().blocking_pick_folder())
            .await
            .map_err(|e| e.to_string())?;
    let Some(selected) = selected else {
        return Ok(None);
    };
    let path = selected
        .into_path()
        .map_err(|e| e.to_string())?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if !path.is_dir() {
        return Err("Selected vault is not a directory".into());
    }
    if state
        .preview_vault
        .as_ref()
        .is_some_and(|allowed| allowed != &path)
    {
        return Err("Preview is restricted to its test vault".into());
    }
    let name = path
        .to_str()
        .ok_or("Vault path is not valid Unicode")?
        .to_owned();
    state
        .inner
        .lock()
        .map_err(|e| e.to_string())?
        .approved
        .insert(path);
    Ok(Some(name))
}

#[tauri::command]
pub async fn select_import_files(
    app: AppHandle,
    state: State<'_, VaultState>,
) -> Result<Vec<String>, String> {
    let selected = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("Documents", &["md", "canvas", "pdf"])
            .blocking_pick_files()
    })
    .await
    .map_err(|e| e.to_string())?;
    let Some(selected) = selected else {
        return Ok(Vec::new());
    };
    let mut opened = Vec::new();
    for entry in selected {
        let path = entry
            .into_path()
            .map_err(|e| e.to_string())?
            .canonicalize()
            .map_err(|e| e.to_string())?;
        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or("Invalid filename")?;
        validate_import_name(name)?;
        let file = std::fs::File::open(&path).map_err(|e| e.to_string())?;
        if !file.metadata().map_err(|e| e.to_string())?.is_file() {
            return Err("Selected import is not a file".into());
        }
        opened.push((path, file));
    }
    let mut state = state.inner.lock().map_err(|e| e.to_string())?;
    let mut paths = Vec::new();
    for (path, file) in opened {
        paths.push(path.to_str().ok_or("Invalid filename")?.to_owned());
        state.approved_imports.insert(path, file);
    }
    Ok(paths)
}

fn validate_import_name(name: &str) -> Result<(&str, &str), String> {
    let path = std::path::Path::new(name);
    if path.file_name().and_then(|value| value.to_str()) != Some(name)
        || name == "."
        || name == ".."
        || name.contains(['/', '\\'])
    {
        return Err("Invalid import filename".into());
    }
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .ok_or("Unsupported import type")?;
    if !["md", "canvas", "pdf"]
        .iter()
        .any(|allowed| extension.eq_ignore_ascii_case(allowed))
    {
        return Err("Unsupported import type".into());
    }
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty())
        .ok_or("Invalid import filename")?;
    Ok((stem, extension))
}

fn import_bytes(
    vault: &Vault,
    name: &str,
    target_dir: &str,
    bytes: &[u8],
) -> Result<String, String> {
    let (stem, extension) = validate_import_name(name)?;
    if !target_dir.is_empty()
        && std::path::Path::new(target_dir)
            .components()
            .any(|part| !matches!(part, std::path::Component::Normal(_)))
    {
        return Err("Invalid destination directory".into());
    }
    for number in 0..10000 {
        let filename = if number == 0 {
            name.to_string()
        } else {
            format!("{stem} ({number}).{extension}")
        };
        let path = if target_dir.is_empty() {
            filename
        } else {
            format!("{}/{filename}", target_dir.trim_end_matches('/'))
        };
        match vault.create(&path, bytes) {
            Ok(()) => return Ok(path),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.to_string()),
        }
    }
    Err("Too many files with this name".into())
}

#[tauri::command]
pub async fn import_file_bytes(
    name: String,
    target_dir: String,
    bytes: Vec<u8>,
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<String, String> {
    let state = state.inner.lock().map_err(|e| e.to_string())?;
    let (root, vault) = state.current.as_ref().ok_or("No vault selected")?;
    if PathBuf::from(expected_vault) != *root {
        return Err("Vault changed before import".into());
    }
    import_bytes(vault, &name, &target_dir, &bytes)
}

#[tauri::command]
pub async fn import_selected_files(
    paths: Vec<String>,
    target_dir: String,
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<Vec<String>, String> {
    let mut state = state.inner.lock().map_err(|e| e.to_string())?;
    if state.current.as_ref().ok_or("No vault selected")?.0 != PathBuf::from(expected_vault) {
        return Err("Vault changed before import".into());
    }
    let imports = state.selected_imports(paths)?;
    let (_, vault) = state.current.as_ref().ok_or("No vault selected")?;
    imports
        .into_iter()
        .map(|(name, bytes)| import_bytes(vault, &name, &target_dir, &bytes))
        .collect()
}

#[tauri::command]
pub async fn set_vault(path: String, state: State<'_, VaultState>) -> Result<(), String> {
    state.switch(&path)
}

#[tauri::command]
pub async fn current_vault(state: State<'_, VaultState>) -> Result<Option<String>, String> {
    let state = state.inner.lock().map_err(|e| e.to_string())?;
    Ok(state
        .current
        .as_ref()
        .map(|(path, _)| path.to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn vault_history(state: State<'_, VaultState>) -> Result<Vec<String>, String> {
    let state = state.inner.lock().map_err(|e| e.to_string())?;
    Ok(state
        .history
        .previous_vault_paths
        .iter()
        .map(|path| path.to_string_lossy().into_owned())
        .collect())
}

#[tauri::command]
pub async fn forget_vault(
    path: String,
    state: State<'_, VaultState>,
) -> Result<Vec<String>, String> {
    let mut inner = state.inner.lock().map_err(|e| e.to_string())?;
    let path = PathBuf::from(path);
    let mut history = inner.history.clone();
    history.previous_vault_paths.retain(|entry| entry != &path);
    if history.current_vault_path.as_ref() == Some(&path) {
        history.current_vault_path = None;
    }
    state.persist(&history)?;
    inner.history = history;
    inner.approved.remove(&path);
    Ok(inner
        .history
        .previous_vault_paths
        .iter()
        .map(|path| path.to_string_lossy().into_owned())
        .collect())
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FileChange {
    r#type: &'static str,
    path: String,
    is_directory: bool,
    timestamp: u128,
}

fn convert_changes(root: &std::path::Path, event: notify::Event) -> Vec<FileChange> {
    use notify::event::{ModifyKind, RemoveKind, RenameMode};
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let renamed_directory = matches!(
        event.kind,
        EventKind::Modify(ModifyKind::Name(RenameMode::Both))
    ) && event.paths.get(1).is_some_and(|path| path.is_dir());
    event
        .paths
        .into_iter()
        .enumerate()
        .filter_map(|(index, path)| {
            let kind = match event.kind {
                EventKind::Create(_) => "create",
                EventKind::Remove(_) => "delete",
                EventKind::Modify(ModifyKind::Name(RenameMode::From)) => "delete",
                EventKind::Modify(ModifyKind::Name(RenameMode::To)) => "create",
                EventKind::Modify(ModifyKind::Name(RenameMode::Both)) if index == 0 => "delete",
                EventKind::Modify(ModifyKind::Name(RenameMode::Both)) => "create",
                EventKind::Modify(_) => "modify",
                _ => return None,
            };
            let relative = path.strip_prefix(root).ok()?;
            if relative.as_os_str().is_empty()
                || relative.components().any(|part| {
                    part.as_os_str().to_string_lossy().starts_with('.')
                        || part.as_os_str() == "node_modules"
                })
            {
                return None;
            }
            let is_directory = path.is_dir()
                || renamed_directory
                || matches!(event.kind, EventKind::Remove(RemoveKind::Folder));
            Some(FileChange {
                r#type: kind,
                path: relative.to_str()?.replace('\\', "/"),
                is_directory,
                timestamp,
            })
        })
        .collect()
}

fn start_watcher(app: AppHandle, root: PathBuf) -> Result<notify::RecommendedWatcher, String> {
    let callback_root = root.clone();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        let Ok(event) = event else { return };
        let Some(state) = app.try_state::<VaultState>() else {
            return;
        };
        let Ok(mut state) = state.inner.lock() else {
            return;
        };
        if state.current.as_ref().map(|(path, _)| path) != Some(&callback_root) {
            return;
        }
        let changes = convert_changes(&callback_root, event);
        if !changes.is_empty() {
            state.image_index = None;
        }
        drop(state);
        if !changes.is_empty() {
            let _ = app.emit("vault-file-changes", changes);
        }
    })
    .map_err(|e| e.to_string())?;
    watcher
        .watch(&root, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;
    Ok(watcher)
}

#[tauri::command]
pub async fn watch_vault(app: AppHandle, state: State<'_, VaultState>) -> Result<(), String> {
    let mut state = state.inner.lock().map_err(|e| e.to_string())?;
    let root = state.current.as_ref().ok_or("No vault selected")?.0.clone();
    let watcher = start_watcher(app, root)?;
    let old = state.watcher.replace(watcher);
    drop(state);
    drop(old);
    Ok(())
}

// Hold the selection lock only while capturing the scoped directory handle.
fn read_handle(state: &VaultState, expected_vault: &str) -> Result<Vault, String> {
    let inner = state.inner.lock().map_err(|e| e.to_string())?;
    selected_handle(&inner, expected_vault)
}

fn selected_handle(inner: &Inner, expected_vault: &str) -> Result<Vault, String> {
    let (root, vault) = inner.current.as_ref().ok_or("No vault selected")?;
    if std::path::Path::new(expected_vault) != root {
        return Err("Vault changed before read".into());
    }
    vault.clone_handle().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn note_metadata_batch(
    paths: Vec<String>,
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<Vec<crate::note_metadata::NoteMetadata>, String> {
    if paths.len() > 128 || paths.iter().any(|p| !p.to_ascii_lowercase().ends_with(".md")) {
        return Err("Invalid metadata batch".into());
    }
    let vault = read_handle(&state, &expected_vault)?;
    tauri::async_runtime::spawn_blocking(move || {
        paths.into_iter().map(|path| {
            let bytes = vault.read(&path).map_err(|e| e.to_string())?;
            crate::note_metadata::extract(path, &bytes)
        }).collect()
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn read_note(
    path: String,
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<tauri::ipc::Response, String> {
    let vault = read_handle(&state, &expected_vault)?;
    tauri::async_runtime::spawn_blocking(move || vault.read(&path))
        .await.map_err(|e| e.to_string())?
        .map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

fn check_selection(state: &VaultState, selection: &std::sync::Arc<()>) -> Result<(), String> {
    let inner = state.inner.lock().map_err(|e| e.to_string())?;
    if !std::sync::Arc::ptr_eq(selection, &inner.selection) {
        return Err("Vault changed during membership scan".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn vault_markdown_paths(
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<Vec<String>, String> {
    let (vault, selection) = {
        let inner = state.inner.lock().map_err(|e| e.to_string())?;
        (
            selected_handle(&inner, &expected_vault)?,
            inner.selection.clone(),
        )
    };
    let result = tauri::async_runtime::spawn_blocking(move || vault.markdown_paths())
        .await
        .map_err(|e| e.to_string())?;
    check_selection(&state, &selection)?;
    result.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn vault_tree(
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<Vec<crate::vault::FileEntry>, String> {
    let vault = read_handle(&state, &expected_vault)?;
    tauri::async_runtime::spawn_blocking(move || vault.tree())
        .await.map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn vault_metadata(
    path: String,
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<Option<crate::vault::FileMetadata>, String> {
    let state = state.inner.lock().map_err(|e| e.to_string())?;
    let (root, vault) = state.current.as_ref().ok_or("No vault selected")?;
    if PathBuf::from(expected_vault) != *root {
        return Err("Vault changed before metadata request".into());
    }
    vault.metadata(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn vault_exists(
    path: String,
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<bool, String> {
    let state = state.inner.lock().map_err(|e| e.to_string())?;
    let (root, vault) = state.current.as_ref().ok_or("No vault selected")?;
    if PathBuf::from(expected_vault) != *root {
        return Err("Vault changed before existence check".into());
    }
    vault.exists(&path).map_err(|e| e.to_string())
}

fn is_image_extension(extension: &str) -> bool {
    matches!(
        extension,
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg"
    )
}

/// Builds a breadth-first lowercase-basename -> vault-relative path map without stat calls.
fn build_image_index(root: &std::path::Path) -> Result<HashMap<String, String>, String> {
    let mut index = HashMap::new();
    let mut queue = VecDeque::new();
    queue.push_back((root.to_path_buf(), String::new()));
    while let Some((dir, rel_dir)) = queue.pop_front() {
        let mut entries: Vec<_> = match std::fs::read_dir(&dir) {
            Ok(iter) => iter.filter_map(Result::ok).collect(),
            Err(_) => continue,
        };
        entries.sort_by_key(|entry| entry.file_name());
        for entry in entries {
            let name_os = entry.file_name();
            let Some(name) = name_os.to_str() else {
                continue;
            };
            if name.starts_with('.') || name == "node_modules" {
                continue;
            }
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            let rel_path = if rel_dir.is_empty() {
                name.to_owned()
            } else {
                format!("{rel_dir}/{name}")
            };
            let is_dir = if file_type.is_symlink() {
                entry.path().is_dir()
            } else {
                file_type.is_dir()
            };
            if is_dir {
                queue.push_back((entry.path(), rel_path));
                continue;
            }
            let is_file = if file_type.is_symlink() {
                entry.path().is_file()
            } else {
                file_type.is_file()
            };
            if !is_file {
                continue;
            }
            let ext = std::path::Path::new(name)
                .extension()
                .and_then(|value| value.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if is_image_extension(&ext) {
                index.entry(name.to_ascii_lowercase()).or_insert(rel_path);
            }
        }
    }
    Ok(index)
}

pub enum ImageAssetResult {
    Found {
        bytes: Vec<u8>,
        mime: &'static str,
        etag: String,
    },
    NotModified {
        mime: &'static str,
        etag: String,
    },
}

fn read_image_with_etag(
    vault: &Vault,
    path: &str,
    mime: &'static str,
    if_none_match: Option<&str>,
) -> std::io::Result<ImageAssetResult> {
    let etag = vault.file_etag(path)?;
    if let Some(tag) = if_none_match {
        if tag.split(',').any(|candidate| candidate.trim() == etag) {
            return Ok(ImageAssetResult::NotModified { mime, etag });
        }
    }
    let bytes = vault.read(path)?;
    Ok(ImageAssetResult::Found { bytes, mime, etag })
}

pub fn read_image_asset_with_cache(
    state: &VaultState,
    encoded_path: &str,
    if_none_match: Option<&str>,
) -> Result<ImageAssetResult, String> {
    let decoded = percent_encoding::percent_decode_str(encoded_path.trim_start_matches('/'))
        .decode_utf8()
        .map_err(|e| e.to_string())?;
    let path = decoded.trim_start_matches('/').replace('\\', "/");
    let extension = std::path::Path::new(&path)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let mime = match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        _ => return Err("Unsupported image type".into()),
    };
    if std::path::Path::new(&path).components().any(|part| !matches!(part, std::path::Component::Normal(name) if !name.to_string_lossy().starts_with('.'))) {
        return Err("Invalid image path".into());
    }
    let (root, vault, cached_target, had_index) = {
        let inner = state.inner.lock().map_err(|e| e.to_string())?;
        let current = inner.current.as_ref().ok_or("No vault selected")?;
        let vault = current.1.clone_handle().map_err(|e| e.to_string())?;
        let name = std::path::Path::new(&path)
            .file_name()
            .and_then(|value| value.to_str())
            .map(|value| value.to_ascii_lowercase());
        let cached_target = name
            .as_deref()
            .and_then(|key| inner.image_index.as_ref().and_then(|idx| idx.get(key).cloned()));
        (current.0.clone(), vault, cached_target, inner.image_index.is_some())
    };

    match read_image_with_etag(&vault, &path, mime, if_none_match) {
        Ok(result) => return Ok(result),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.to_string()),
    }

    let name = std::path::Path::new(&path)
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or("Invalid image name")?
        .to_ascii_lowercase();

    if let Some(ref found) = cached_target {
        match read_image_with_etag(&vault, found, mime, if_none_match) {
            Ok(result) => return Ok(result),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(err.to_string()),
        }
    }

    if !had_index || cached_target.is_some() {
        let rebuilt = build_image_index(&root)?;
        let target = rebuilt.get(&name).cloned();
        if let Ok(mut inner) = state.inner.lock() {
            if inner.current.as_ref().is_some_and(|(cur, _)| *cur == root) {
                inner.image_index = Some(rebuilt);
            }
        }
        let target = target.ok_or("Image not found")?;
        return read_image_with_etag(&vault, &target, mime, if_none_match).map_err(|e| e.to_string());
    }

    Err("Image not found".into())
}

#[cfg(test)]
pub fn read_image_asset(
    state: &VaultState,
    encoded_path: &str,
) -> Result<(Vec<u8>, &'static str), String> {
    match read_image_asset_with_cache(state, encoded_path, None)? {
        ImageAssetResult::Found { bytes, mime, .. } => Ok((bytes, mime)),
        ImageAssetResult::NotModified { .. } => Err("Unexpected 304 without condition".into()),
    }
}

#[tauri::command]
pub async fn vault_mutation(
    action: String,
    path: String,
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<(), String> {
    let mut state = state.inner.lock().map_err(|e| e.to_string())?;
    let (root, vault) = state.current.as_ref().ok_or("No vault selected")?;
    if PathBuf::from(expected_vault) != *root {
        return Err("Vault changed before operation".into());
    }
    match action.as_str() {
        "mkdir" => vault.mkdir(&path),
        "remove_file" => vault.remove_file(&path),
        "remove_directory" => vault.remove_directory(&path),
        _ => return Err("Unsupported vault operation".into()),
    }
    .map_err(|e| e.to_string())?;
    state.image_index = None;
    Ok(())
}

#[tauri::command]
pub async fn rename_vault_entry(
    from: String,
    to: String,
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<(), String> {
    let mut state = state.inner.lock().map_err(|e| e.to_string())?;
    let (root, vault) = state.current.as_ref().ok_or("No vault selected")?;
    if PathBuf::from(expected_vault) != *root {
        return Err("Vault changed before rename".into());
    }
    vault.rename(&from, &to).map_err(|e| e.to_string())?;
    state.image_index = None;
    Ok(())
}

fn data_path(path: &str) -> Result<String, String> {
    use std::path::{Component, Path};
    if Path::new(path)
        .components()
        .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err("Invalid vault data path".into());
    }
    Ok(if path.is_empty() {
        ".openonyx".into()
    } else {
        format!(".openonyx/{path}")
    })
}

fn model_cache_path(subpath: &str) -> Result<String, String> {
    if subpath.is_empty()
        || subpath.contains("..")
        || !(subpath.ends_with(".json") || subpath.ends_with(".onnx"))
        || !subpath
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.' | b'/'))
    {
        return Err("Invalid model cache path".into());
    }
    data_path(&format!("models/Xenova/all-MiniLM-L6-v2/{subpath}"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedAttachment {
    relative_path: String,
    is_duplicate: bool,
}

fn save_attachment_in_vault(
    vault: &Vault,
    name: &str,
    data: &str,
) -> Result<SavedAttachment, String> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    use sha2::{Digest, Sha256};
    let extension = std::path::Path::new(name)
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("png")
        .to_ascii_lowercase();
    if !["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"].contains(&extension.as_str()) {
        return Err("Unsupported attachment type".into());
    }
    let encoded = if data.starts_with("data:image/") {
        data.split_once(',').ok_or("Invalid image data")?.1
    } else {
        data
    };
    let bytes = STANDARD.decode(encoded).map_err(|e| e.to_string())?;
    let hash = format!("{:x}", Sha256::digest(&bytes));
    let hash = &hash[..16];
    let map_path = ".openonyx/attachment-map.json";
    let mut mapping: std::collections::HashMap<String, String> = vault
        .read(map_path)
        .ok()
        .and_then(|raw| serde_json::from_slice(&raw).ok())
        .unwrap_or_default();
    if let Some(existing) = mapping.get(hash) {
        if existing.starts_with("attachments/") {
            if let Ok(content) = vault.read(existing) {
                if content == bytes {
                    return Ok(SavedAttachment {
                        relative_path: existing.clone(),
                        is_duplicate: true,
                    });
                }
                return Err("Attachment hash collision".into());
            }
        }
    }
    let path = format!("attachments/{hash}.{extension}");
    match vault.create(&path, &bytes) {
        Ok(()) => {}
        Err(error)
            if error.kind() == std::io::ErrorKind::AlreadyExists
                && vault.read(&path).is_ok_and(|content| content == bytes) => {}
        Err(error) => return Err(error.to_string()),
    }
    mapping.insert(hash.to_string(), path.clone());
    vault
        .write(
            map_path,
            &serde_json::to_vec_pretty(&mapping).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
    Ok(SavedAttachment {
        relative_path: path,
        is_duplicate: false,
    })
}

#[tauri::command]
pub async fn save_attachment(
    name: String,
    data: String,
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<SavedAttachment, String> {
    let mut state = state.inner.lock().map_err(|e| e.to_string())?;
    let (root, vault) = state.current.as_ref().ok_or("No vault selected")?;
    if PathBuf::from(expected_vault) != *root {
        return Err("Vault changed before attachment save".into());
    }
    let saved = save_attachment_in_vault(vault, &name, &data)?;
    state.image_index = None;
    Ok(saved)
}

#[tauri::command]
pub async fn model_cache_read(
    path: String,
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<tauri::ipc::Response, String> {
    let state = state.inner.lock().map_err(|e| e.to_string())?;
    let (root, vault) = state.current.as_ref().ok_or("No vault selected")?;
    if PathBuf::from(expected_vault) != *root {
        return Err("Vault changed before cache read".into());
    }
    match vault.read(&model_cache_path(&path)?) {
        Ok(bytes) => Ok(tauri::ipc::Response::new(bytes)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Err("OPENONYX_CACHE_NOT_FOUND".into())
        }
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
pub async fn model_cache_write(
    request: tauri::ipc::Request<'_>,
    state: State<'_, VaultState>,
) -> Result<(), String> {
    let header = |name: &str| -> Result<String, String> {
        let encoded = request
            .headers()
            .get(name)
            .ok_or("Missing cache metadata")?
            .to_str()
            .map_err(|e| e.to_string())?;
        Ok(percent_encoding::percent_decode_str(encoded)
            .decode_utf8()
            .map_err(|e| e.to_string())?
            .into_owned())
    };
    let expected_vault = header("x-openonyx-vault")?;
    let path = model_cache_path(&header("x-openonyx-path")?)?;
    let content = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes,
        _ => return Err("Expected binary cache data".into()),
    };
    let state = state.inner.lock().map_err(|e| e.to_string())?;
    state.save(&path, content, &expected_vault)
}

#[tauri::command]
pub async fn vault_data_read(
    path: String,
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<Option<Vec<u8>>, String> {
    let state = state.inner.lock().map_err(|e| e.to_string())?;
    let (root, vault) = state.current.as_ref().ok_or("No vault selected")?;
    if PathBuf::from(expected_vault) != *root {
        return Err("Vault changed before read".into());
    }
    match vault.read(&data_path(&path)?) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
pub async fn vault_data_write(
    path: String,
    content: Vec<u8>,
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<(), String> {
    let state = state.inner.lock().map_err(|e| e.to_string())?;
    state.save(&data_path(&path)?, &content, &expected_vault)
}

#[tauri::command]
pub async fn vault_data_list(
    path: String,
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<Vec<String>, String> {
    let state = state.inner.lock().map_err(|e| e.to_string())?;
    let (root, vault) = state.current.as_ref().ok_or("No vault selected")?;
    if PathBuf::from(expected_vault) != *root {
        return Err("Vault changed before listing data".into());
    }
    Ok(vault
        .list_names(&data_path(&path)?)
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|name| !name.starts_with('.') && !name.ends_with(".tmp"))
        .collect())
}

#[tauri::command]
pub async fn vault_data_delete(
    path: String,
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<(), String> {
    let state = state.inner.lock().map_err(|e| e.to_string())?;
    let (root, vault) = state.current.as_ref().ok_or("No vault selected")?;
    if PathBuf::from(expected_vault) != *root {
        return Err("Vault changed before deletion".into());
    }
    match vault.remove_file(&data_path(&path)?) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
pub async fn create_note(
    path: String,
    content: Vec<u8>,
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<(), String> {
    let state = state.inner.lock().map_err(|e| e.to_string())?;
    let (root, vault) = state.current.as_ref().ok_or("No vault selected")?;
    if PathBuf::from(expected_vault) != *root {
        return Err("Vault changed before creation".into());
    }
    match vault.create(&path, &content) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
pub async fn save_note(
    path: String,
    content: Vec<u8>,
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<(), String> {
    let state = state.inner.lock().map_err(|e| e.to_string())?;
    state.save(&path, &content, &expected_vault)
}

// Borrow the raw payload rather than allocating/deserializing one JSON number
// per byte. Keep the same expected-vault guard and atomic write as save_note.
fn save_note_payload(
    state: &Inner,
    headers: &tauri::http::HeaderMap,
    body: &tauri::ipc::InvokeBody,
) -> Result<(), String> {
    let header = |name: &str| -> Result<String, String> {
        let encoded = headers.get(name).ok_or("Missing note metadata")?
            .to_str().map_err(|e| e.to_string())?;
        percent_encoding::percent_decode_str(encoded).decode_utf8()
            .map(|value| value.into_owned()).map_err(|e| e.to_string())
    };
    let expected_vault = header("x-openonyx-vault")?;
    let path = header("x-openonyx-path")?;
    let content = match body {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes,
        _ => return Err("Expected binary note data".into()),
    };
    state.save(&path, content, &expected_vault)
}

#[tauri::command]
pub async fn save_note_bytes(
    request: tauri::ipc::Request<'_>,
    state: State<'_, VaultState>,
) -> Result<(), String> {
    let state = state.inner.lock().map_err(|e| e.to_string())?;
    save_note_payload(&state, request.headers(), request.body())
}

pub fn resolve_inside_current_vault(
    state: &VaultState,
    target_path: &str,
) -> Result<PathBuf, String> {
    let inner = state.inner.lock().map_err(|e| e.to_string())?;
    let (root, vault) = inner.current.as_ref().ok_or("No vault selected")?;
    let candidate = std::path::Path::new(target_path);
    if candidate.is_absolute() {
        let canonical_root = root.canonicalize().map_err(|e| e.to_string())?;
        let canonical_target = candidate.canonicalize().map_err(|e| e.to_string())?;
        if !canonical_target.starts_with(&canonical_root) {
            return Err("Path is outside the active vault".into());
        }
        Ok(canonical_target)
    } else {
        vault
            .resolve_existing_inside(target_path)
            .map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub async fn trash_file(
    path: String,
    expected_vault: String,
    state: State<'_, VaultState>,
) -> Result<(), String> {
    let target = {
        let inner = state.inner.lock().map_err(|e| e.to_string())?;
        let (root, vault) = inner.current.as_ref().ok_or("No vault selected")?;
        if PathBuf::from(expected_vault) != *root {
            return Err("Vault changed before trash operation".into());
        }
        vault
            .resolve_existing_inside(&path)
            .map_err(|e| e.to_string())?
    };
    tauri::async_runtime::spawn_blocking(move || trash::delete(&target).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())??;
    if let Ok(mut inner) = state.inner.lock() {
        inner.image_index = None;
    }
    Ok(())
}

fn copy_dir_recursive(src: &std::path::Path, dst: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_recursive(&from, &to)?;
        } else if file_type.is_symlink() {
            let link_target = std::fs::read_link(&from)?;
            #[cfg(unix)]
            std::os::unix::fs::symlink(link_target, &to)?;
            #[cfg(windows)]
            {
                if from.is_dir() {
                    std::os::windows::fs::symlink_dir(link_target, &to)?;
                } else {
                    std::os::windows::fs::symlink_file(link_target, &to)?;
                }
            }
        } else {
            std::fs::copy(&from, &to)?;
        }
    }
    Ok(())
}

fn remap_vault_entry(entry: &std::path::Path, old_root: &std::path::Path, new_root: &std::path::Path) -> PathBuf {
    if let Ok(rel) = entry.strip_prefix(old_root) {
        if rel.as_os_str().is_empty() {
            new_root.to_path_buf()
        } else {
            new_root.join(rel)
        }
    } else {
        entry.to_path_buf()
    }
}

#[derive(Serialize)]
pub struct RenamePathResult {
    pub success: bool,
}

#[tauri::command]
pub async fn rename_vault_path(
    old_path: String,
    new_path: String,
    app: AppHandle,
    state: State<'_, VaultState>,
) -> Result<RenamePathResult, String> {
    if old_path.is_empty() || new_path.is_empty() {
        return Err("Missing path".into());
    }
    let resolved_old = PathBuf::from(&old_path)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let new_buf = PathBuf::from(&new_path);
    let new_parent = new_buf.parent().ok_or("Invalid destination path")?;
    let resolved_dest_parent = new_parent.canonicalize().map_err(|e| e.to_string())?;
    let new_name = new_buf.file_name().ok_or("Invalid destination name")?;
    let resolved_new = resolved_dest_parent.join(new_name);

    let (moving_active, had_watcher) = {
        let mut inner = state.inner.lock().map_err(|e| e.to_string())?;
        if !inner.approved.contains(&resolved_old) {
            return Err("Source path is not an approved vault".into());
        }
        let source_parent = resolved_old.parent().ok_or("Invalid source path")?;
        if resolved_dest_parent != source_parent && !inner.approved.contains(&resolved_dest_parent)
        {
            return Err("Destination is not approved".into());
        }
        if state
            .preview_vault
            .as_ref()
            .is_some_and(|allowed| allowed == &resolved_old || allowed != &resolved_new)
        {
            return Err("Preview is restricted to its test vault".into());
        }
        let moving_active = inner
            .current
            .as_ref()
            .is_some_and(|(root, _)| root == &resolved_old);
        let had_watcher = if moving_active {
            inner.watcher.take().is_some()
        } else {
            false
        };
        (moving_active, had_watcher)
    };

    if resolved_new.exists() {
        if moving_active && had_watcher {
            if let Ok(watcher) = start_watcher(app.clone(), resolved_old.clone()) {
                if let Ok(mut inner) = state.inner.lock() {
                    inner.watcher = Some(watcher);
                }
            }
        }
        return Err("Destination already exists".into());
    }

    let rename_result = match std::fs::rename(&resolved_old, &resolved_new) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::CrossesDevices => {
            if let Err(copy_err) = copy_dir_recursive(&resolved_old, &resolved_new) {
                let _ = std::fs::remove_dir_all(&resolved_new);
                Err(copy_err)
            } else {
                std::fs::remove_dir_all(&resolved_old)
            }
        }
        Err(err) => Err(err),
    };

    if let Err(err) = rename_result {
        if moving_active && had_watcher && resolved_old.exists() {
            if let Ok(watcher) = start_watcher(app, resolved_old) {
                if let Ok(mut inner) = state.inner.lock() {
                    inner.watcher = Some(watcher);
                }
            }
        }
        return Err(err.to_string());
    }

    let canonical_new = resolved_new
        .canonicalize()
        .unwrap_or_else(|_| resolved_new.clone());

    let mut inner = state.inner.lock().map_err(|e| e.to_string())?;
    inner.approved.remove(&resolved_old);
    inner.approved.insert(canonical_new.clone());

    let mut history = inner.history.clone();
    history.current_vault_path = history
        .current_vault_path
        .as_ref()
        .map(|entry| remap_vault_entry(entry, &resolved_old, &canonical_new));
    history.previous_vault_paths = history
        .previous_vault_paths
        .iter()
        .map(|entry| remap_vault_entry(entry, &resolved_old, &canonical_new))
        .collect();
    state.persist(&history)?;
    inner.history = history;

    if moving_active {
        let vault = Vault::open(&canonical_new).map_err(|e| e.to_string())?;
        inner.selection = Default::default();
        inner.current = Some((canonical_new.clone(), vault));
        inner.image_index = None;
        drop(inner);
        if had_watcher {
            if let Ok(watcher) = start_watcher(app, canonical_new) {
                if let Ok(mut inner) = state.inner.lock() {
                    inner.watcher = Some(watcher);
                }
            }
        }
    }

    Ok(RenamePathResult { success: true })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn raw_note_saves_preserve_bytes_and_vault_scope() {
        use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
        let base = std::env::temp_dir().join(format!("openonyx-raw-save-{}-{}",
            std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir_all(&base).unwrap();
        let root = base.canonicalize().unwrap();
        let mut state = Inner::default();
        state.approved.insert(root.clone());
        state.activate(root.to_str().unwrap()).unwrap();
        let mut headers = tauri::http::HeaderMap::new();
        headers.insert("x-openonyx-vault", utf8_percent_encode(root.to_str().unwrap(), NON_ALPHANUMERIC).to_string().parse().unwrap());
        headers.insert("x-openonyx-path", utf8_percent_encode("notes/hello 📝.md", NON_ALPHANUMERIC).to_string().parse().unwrap());
        let body = tauri::ipc::InvokeBody::Raw("# Saved 📝\n\0binary byte".as_bytes().to_vec());
        save_note_payload(&state, &headers, &body).unwrap();
        assert_eq!(state.current.as_ref().unwrap().1.read("notes/hello 📝.md").unwrap(), "# Saved 📝\n\0binary byte".as_bytes());
        assert!(save_note_payload(&state, &headers, &tauri::ipc::InvokeBody::Json(serde_json::json!([1, 2]))).is_err());
        headers.insert("x-openonyx-path", "%2E%2E%2Fescape.md".parse().unwrap());
        assert!(save_note_payload(&state, &headers, &body).is_err());
        headers.insert("x-openonyx-path", "note.md".parse().unwrap());
        headers.insert("x-openonyx-vault", "%2Fwrong-vault".parse().unwrap());
        assert!(save_note_payload(&state, &headers, &body).is_err());
        headers.remove("x-openonyx-vault");
        assert!(save_note_payload(&state, &headers, &body).is_err());
        drop(state);
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn selected_vault_history_reopens_after_restart() {
        let base =
            std::env::temp_dir().join(format!("openonyx-vault-history-{}", std::process::id()));
        let vault = base.join("vault");
        std::fs::create_dir_all(&vault).unwrap();
        let vault = vault.canonicalize().unwrap();
        let history = base.join("profile/history.json");
        let state = VaultState::from_history(history.clone());
        state.inner.lock().unwrap().approved.insert(vault.clone());
        state.switch(vault.to_str().unwrap()).unwrap();
        state
            .inner
            .lock()
            .unwrap()
            .save("note.md", b"saved", vault.to_str().unwrap())
            .unwrap();
        drop(state);
        let reopened = VaultState::from_history(history);
        let inner = reopened.inner.lock().unwrap();
        assert_eq!(inner.current.as_ref().unwrap().0, vault);
        assert_eq!(
            inner.current.as_ref().unwrap().1.read("note.md").unwrap(),
            b"saved"
        );
        drop(inner);
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn membership_identity_expires_after_return_or_close() {
        let base = std::env::temp_dir().join(format!("oo-membership-{}", std::process::id()));
        let state = VaultState::from_history(base.join("history.json"));
        let mut roots = Vec::new();
        for name in ["a", "b"] {
            let root = base.join(name);
            std::fs::create_dir_all(&root).unwrap();
            std::fs::write(root.join("same.md"), name).unwrap();
            let root = root.canonicalize().unwrap();
            state.inner.lock().unwrap().approved.insert(root.clone());
            roots.push(root.to_str().unwrap().to_owned());
        }
        state.switch(&roots[0]).unwrap();
        assert!(read_handle(&state, &roots[1]).is_err());
        assert!(read_handle(&state, "../").is_err());
        let old = state.inner.lock().unwrap().selection.clone();
        let handle = read_handle(&state, &roots[0]).unwrap();
        check_selection(&state, &old).unwrap();
        state.switch(&roots[1]).unwrap();
        state.switch(&roots[0]).unwrap();
        assert_eq!(handle.markdown_paths().unwrap(), ["same.md"]);
        assert!(check_selection(&state, &old).is_err());
        let new = state.inner.lock().unwrap().selection.clone();
        assert!(state.switch(base.to_str().unwrap()).is_err());
        check_selection(&state, &new).unwrap();
        state.switch(&roots[0]).unwrap();
        assert!(check_selection(&state, &new).is_err());
        let new = state.inner.lock().unwrap().selection.clone();
        state.switch("").unwrap();
        assert!(check_selection(&state, &new).is_err());
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn failed_history_write_does_not_switch_active_vault() {
        let base =
            std::env::temp_dir().join(format!("openonyx-history-failure-{}", std::process::id()));
        let a = base.join("a");
        let b = base.join("b");
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        let a = a.canonicalize().unwrap();
        let b = b.canonicalize().unwrap();
        std::fs::write(base.join("not-a-directory"), b"x").unwrap();
        let state = VaultState::from_history(base.join("not-a-directory/history.json"));
        {
            let mut inner = state.inner.lock().unwrap();
            inner.approved.insert(a.clone());
            inner.approved.insert(b.clone());
            inner.activate(a.to_str().unwrap()).unwrap();
        }
        assert!(state.switch(b.to_str().unwrap()).is_err());
        assert_eq!(state.inner.lock().unwrap().current.as_ref().unwrap().0, a);
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn restricted_preview_cannot_switch_to_another_approved_vault() {
        let base =
            std::env::temp_dir().join(format!("openonyx-preview-scope-{}", std::process::id()));
        let a = base.join("test");
        let b = base.join("other");
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        let a = a.canonicalize().unwrap();
        let b = b.canonicalize().unwrap();
        let mut state = VaultState::from_history(base.join("profile/history.json"));
        state.preview_vault = Some(a.clone());
        state
            .inner
            .lock()
            .unwrap()
            .approved
            .extend([a.clone(), b.clone()]);
        state.switch(a.to_str().unwrap()).unwrap();
        assert!(state.switch(b.to_str().unwrap()).is_err());
        assert_eq!(state.inner.lock().unwrap().current.as_ref().unwrap().0, a);
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn invalid_data_paths_cannot_escape_metadata_directory() {
        assert!(data_path("../outside").is_err());
        assert!(data_path("/absolute").is_err());
        assert_eq!(
            data_path("settings.json").unwrap(),
            ".openonyx/settings.json"
        );
    }

    #[test]
    fn model_cache_path_restricts_model_files_to_cache() {
        assert!(model_cache_path("../../escape.onnx").is_err());
        assert!(model_cache_path("secret.txt").is_err());
        assert_eq!(
            model_cache_path("onnx/model.onnx").unwrap(),
            ".openonyx/models/Xenova/all-MiniLM-L6-v2/onnx/model.onnx"
        );
    }

    #[test]
    fn attachments_are_saved_and_deduplicated_without_overwriting_other_files() {
        let base = std::env::temp_dir().join(format!("openonyx-attachment-{}", std::process::id()));
        std::fs::create_dir_all(&base).unwrap();
        let vault = Vault::open(&base).unwrap();
        let first = save_attachment_in_vault(&vault, "photo.png", "data:image/png;base64,aGVsbG8=")
            .unwrap();
        assert!(!first.is_duplicate);
        assert_eq!(vault.read(&first.relative_path).unwrap(), b"hello");
        let second = save_attachment_in_vault(&vault, "different.png", "aGVsbG8=").unwrap();
        assert!(second.is_duplicate);
        assert_eq!(first.relative_path, second.relative_path);
        assert!(save_attachment_in_vault(&vault, "file.exe", "aGVsbG8=").is_err());
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn imports_never_overwrite_and_reject_unsafe_names() {
        let base = std::env::temp_dir().join(format!("openonyx-import-{}", std::process::id()));
        std::fs::create_dir_all(&base).unwrap();
        let vault = Vault::open(&base).unwrap();
        assert_eq!(
            import_bytes(&vault, "paper.pdf", "folder", b"one").unwrap(),
            "folder/paper.pdf"
        );
        assert_eq!(
            import_bytes(&vault, "paper.pdf", "folder", b"two").unwrap(),
            "folder/paper (1).pdf"
        );
        assert_eq!(vault.read("folder/paper.pdf").unwrap(), b"one");
        assert!(import_bytes(&vault, "../escape.md", "folder", b"x").is_err());
        assert!(import_bytes(&vault, "note.md", "../outside", b"x").is_err());
        assert!(import_bytes(&vault, "program.exe", "folder", b"x").is_err());
        std::fs::remove_dir_all(base).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn imports_require_a_selected_open_file_and_keep_its_original_handle() {
        let base =
            std::env::temp_dir().join(format!("openonyx-import-handle-{}", std::process::id()));
        std::fs::create_dir_all(&base).unwrap();
        let path = base.join("source.md");
        std::fs::write(&path, b"selected content").unwrap();
        let mut inner = Inner::default();
        assert!(
            inner
                .selected_imports(vec![path.to_string_lossy().into_owned()])
                .is_err()
        );
        inner
            .approved_imports
            .insert(path.clone(), std::fs::File::open(&path).unwrap());
        std::fs::rename(&path, base.join("original.md")).unwrap();
        std::fs::write(&path, b"replacement content").unwrap();
        let imports = inner
            .selected_imports(vec![path.to_string_lossy().into_owned()])
            .unwrap();
        assert_eq!(imports[0].1, b"selected content");
        drop(inner);
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn asset_protocol_is_scoped_to_images_in_the_selected_vault() {
        let base = std::env::temp_dir().join(format!("openonyx-asset-{}", std::process::id()));
        std::fs::create_dir_all(&base).unwrap();
        let root = base.canonicalize().unwrap();
        let state = VaultState::from_history(root.join("profile.json"));
        {
            let mut inner = state.inner.lock().unwrap();
            inner.approved.insert(root.clone());
            inner.activate(root.to_str().unwrap()).unwrap();
            inner
                .current
                .as_ref()
                .unwrap()
                .1
                .write("photos/a b.png", b"image")
                .unwrap();
            inner
                .current
                .as_ref()
                .unwrap()
                .1
                .write("secret.md", b"secret")
                .unwrap();
        }
        let (bytes, mime) = read_image_asset(&state, "/photos/a%20b.png").unwrap();
        assert_eq!(bytes, b"image");
        assert_eq!(mime, "image/png");
        assert!(read_image_asset(&state, "/secret.md").is_err());
        assert!(read_image_asset(&state, "/%2e%2e/outside.png").is_err());
        assert!(read_image_asset(&state, "/.openonyx/private.png").is_err());
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn image_index_resolves_basenames_and_refreshes_on_rename() {
        let base = std::env::temp_dir().join(format!("openonyx-img-idx-{}", std::process::id()));
        std::fs::create_dir_all(&base).unwrap();
        let root = base.canonicalize().unwrap();
        let state = VaultState::from_history(root.join("profile.json"));
        {
            let mut inner = state.inner.lock().unwrap();
            inner.approved.insert(root.clone());
            inner.activate(root.to_str().unwrap()).unwrap();
            inner
                .current
                .as_ref()
                .unwrap()
                .1
                .write("attachments/nested-shot.png", b"nested-png")
                .unwrap();
        }
        let (bytes, mime) = read_image_asset(&state, "/nested-shot.png").unwrap();
        assert_eq!(bytes, b"nested-png");
        assert_eq!(mime, "image/png");
        assert!(state.inner.lock().unwrap().image_index.is_some());

        // Simulate vault rename + index invalidation, then verify stale target rebuild too.
        {
            let mut inner = state.inner.lock().unwrap();
            inner
                .current
                .as_ref()
                .unwrap()
                .1
                .rename("attachments/nested-shot.png", "attachments/moved-shot.png")
                .unwrap();
            inner.image_index = None;
        }
        let (moved, _) = read_image_asset(&state, "/moved-shot.png").unwrap();
        assert_eq!(moved, b"nested-png");
        assert!(read_image_asset(&state, "/nested-shot.png").is_err());

        // Even if the cached index points to a removed path without explicit invalidation, recovery rebuilds it cleanly.
        {
            let inner = state.inner.lock().unwrap();
            inner
                .current
                .as_ref()
                .unwrap()
                .1
                .remove_file("attachments/moved-shot.png")
                .unwrap();
        }
        assert!(read_image_asset(&state, "/moved-shot.png").is_err());
        assert!(
            !state
                .inner
                .lock()
                .unwrap()
                .image_index
                .as_ref()
                .unwrap()
                .contains_key("moved-shot.png")
        );
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn asset_protocol_supports_etag_not_modified() {
        let base = std::env::temp_dir().join(format!("openonyx-asset-etag-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let root = base.canonicalize().unwrap();
        let state = VaultState::from_history(root.join("profile.json"));
        {
            let mut inner = state.inner.lock().unwrap();
            inner.approved.insert(root.clone());
            inner.activate(root.to_str().unwrap()).unwrap();
            inner
                .current
                .as_ref()
                .unwrap()
                .1
                .write("attachments/photo.png", b"png-bytes")
                .unwrap();
        }
        let first = read_image_asset_with_cache(&state, "/attachments/photo.png", None).unwrap();
        let etag = match first {
            ImageAssetResult::Found { bytes, mime, etag } => {
                assert_eq!(bytes, b"png-bytes");
                assert_eq!(mime, "image/png");
                etag
            }
            ImageAssetResult::NotModified { .. } => panic!("expected 200 on initial read"),
        };
        let second =
            read_image_asset_with_cache(&state, "/attachments/photo.png", Some(&etag)).unwrap();
        assert!(matches!(second, ImageAssetResult::NotModified { .. }));
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn watcher_translates_renames_and_ignores_hidden_paths() {
        use notify::event::{ModifyKind, RenameMode};
        let root = std::env::temp_dir().join("watch-root");
        let event = notify::Event::new(EventKind::Modify(ModifyKind::Name(RenameMode::Both)))
            .add_path(root.join("old.md"))
            .add_path(root.join("new.md"));
        let changes = convert_changes(&root, event);
        assert_eq!(changes.len(), 2);
        assert_eq!(
            (changes[0].r#type, changes[0].path.as_str()),
            ("delete", "old.md")
        );
        assert_eq!(
            (changes[1].r#type, changes[1].path.as_str()),
            ("create", "new.md")
        );
        let hidden = notify::Event::new(EventKind::Create(notify::event::CreateKind::File))
            .add_path(root.join(".openonyx/cache"));
        assert!(convert_changes(&root, hidden).is_empty());
    }

    #[test]
    fn native_watcher_reports_external_note_creation() {
        let root = std::env::temp_dir().join(format!("openonyx-watch-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let root = root.canonicalize().unwrap();
        let (sender, receiver) = std::sync::mpsc::channel();
        let mut watcher = notify::recommended_watcher(move |event| {
            let _ = sender.send(event);
        })
        .unwrap();
        watcher.watch(&root, RecursiveMode::Recursive).unwrap();
        std::fs::write(root.join("external.md"), b"note").unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        let mut found = false;
        while let Ok(event) =
            receiver.recv_timeout(deadline.saturating_duration_since(std::time::Instant::now()))
        {
            if convert_changes(&root, event.unwrap())
                .iter()
                .any(|change| change.path == "external.md")
            {
                found = true;
                break;
            }
        }
        drop(watcher);
        std::fs::remove_dir_all(root).unwrap();
        assert!(found, "watcher did not report the external file");
    }

    #[test]
    fn selection_is_required_and_stale_saves_cannot_cross_vaults() {
        let base =
            std::env::temp_dir().join(format!("openonyx-vault-switch-{}", std::process::id()));
        let a = base.join("a");
        let b = base.join("b");
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        let a = a.canonicalize().unwrap();
        let b = b.canonicalize().unwrap();
        let mut state = Inner::default();
        assert!(state.activate(a.to_str().unwrap()).is_err());
        state.approved.insert(a.clone());
        state.approved.insert(b.clone());
        state.activate(a.to_str().unwrap()).unwrap();
        state
            .save("note.md", b"first", a.to_str().unwrap())
            .unwrap();
        state.activate(b.to_str().unwrap()).unwrap();
        assert!(
            state
                .save("note.md", b"stale", a.to_str().unwrap())
                .is_err()
        );
        assert!(!b.join("note.md").exists());
        assert_eq!(std::fs::read(a.join("note.md")).unwrap(), b"first");
        std::fs::remove_dir_all(base).unwrap();
    }
}
