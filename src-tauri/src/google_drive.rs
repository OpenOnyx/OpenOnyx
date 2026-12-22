use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, Payload},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rand::RngCore;
use reqwest::{Client, redirect::Policy};
use rsa::{BoxedUint, PublicKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};
use tauri_plugin_opener::OpenerExt;
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
    sync::{Mutex, Notify},
};
use url::Url;

pub const DRIVE_SCOPE: &str = "https://www.googleapis.com/auth/drive.readonly";
pub const MAX_DRIVE_PDF_BYTES: usize = 20 * 1024 * 1024;
pub const MAX_DRIVE_PREVIEW_BYTES: usize = 25 * 1024 * 1024;
pub const MAX_DRIVE_PREVIEW_CACHE_BYTES: usize = 250 * 1024 * 1024;

const REQUEST_AAD: &[u8] = b"OpenOnyx Google Drive broker v1 request";
const RESPONSE_AAD: &[u8] = b"OpenOnyx Google Drive broker v1 response";
const FILE_FIELDS: &str =
    "id,name,mimeType,modifiedTime,size,owners(displayName),description,trashed";
const KEYRING_SERVICE: &str = "com.openonyx.app";
const KEYRING_USER: &str = "google-drive-credentials";

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleOAuthConfig {
    pub client_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub token_broker_url: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveAccount {
    pub id: String,
    pub email: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub needs_reconnect: Option<bool>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveStatus {
    pub configured: bool,
    pub secure_storage: bool,
    pub accounts: Vec<DriveAccount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub connection_state: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveFile {
    pub id: String,
    pub account_id: String,
    pub name: String,
    pub kind: String,
    pub mime_type: String,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modified_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<String>,
    pub cached_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedDrivePreview {
    pub bytes: Vec<u8>,
    pub mime_type: String,
    pub cached_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveCredential {
    pub id: String,
    pub email: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub needs_reconnect: Option<bool>,
    pub refresh_token: String,
    pub client_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub broker_ticket: Option<String>,
}

#[derive(Clone, Debug)]
struct OAuthTokens {
    access_token: String,
    refresh_token: String,
    expires_at_ms: u64,
    broker_ticket: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BrokerEnvelope {
    pub version: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    pub iv: String,
    pub ciphertext: String,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn iso_now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

pub fn valid_client_id(value: &str) -> bool {
    let Some(prefix) = value.strip_suffix(".apps.googleusercontent.com") else {
        return false;
    };
    !prefix.is_empty()
        && prefix
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
}

pub fn valid_google_token_broker_url(value: &str) -> bool {
    let Ok(url) = Url::parse(value) else {
        return false;
    };
    if url.scheme() != "https"
        || url.path() != "/functions/v1/google-drive-auth"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let Some(sub) = host.strip_suffix(".supabase.co") else {
        return false;
    };
    !sub.is_empty()
        && sub
            .bytes()
            .all(|b| b.is_ascii_ascii_lowercase_or_digit_or_hyphen())
}

trait AsciiSubdomainByte {
    fn is_ascii_ascii_lowercase_or_digit_or_hyphen(self) -> bool;
}

impl AsciiSubdomainByte for u8 {
    fn is_ascii_ascii_lowercase_or_digit_or_hyphen(self) -> bool {
        self.is_ascii_lowercase() || self.is_ascii_digit() || self == b'-'
    }
}

pub fn valid_file_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 200
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

pub fn valid_account_id(id: &str) -> bool {
    let Some(hex) = id.strip_prefix("drive-") else {
        return false;
    };
    hex.len() == 24
        && hex
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn valid_broker_ticket(ticket: &str) -> bool {
    if ticket.len() > 2048 {
        return false;
    }
    let Some((left, right)) = ticket.split_once('.') else {
        return false;
    };
    !left.is_empty()
        && !right.is_empty()
        && left
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        && right
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

pub fn read_apps_auth_config(
    file: Option<&Path>,
    packaged: bool,
    env_vars: &HashMap<String, String>,
) -> GoogleOAuthConfig {
    let mut file_client_id: Option<String> = None;
    let mut file_broker_url: Option<String> = None;
    if let Some(path) = file {
        if let Ok(raw) = std::fs::read_to_string(path) {
            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) {
                if parsed.get("version").and_then(|v| v.as_u64()) == Some(1) {
                    if let Some(google) = parsed.get("googleDrive").and_then(|v| v.as_object()) {
                        let client_type = google.get("clientType").and_then(|v| v.as_str());
                        if client_type.is_none() || client_type == Some("desktop") {
                            file_client_id = google
                                .get("clientId")
                                .and_then(|v| v.as_str())
                                .map(str::to_string);
                            file_broker_url = google
                                .get("tokenBrokerUrl")
                                .and_then(|v| v.as_str())
                                .map(str::to_string);
                        }
                    }
                }
            }
        }
    }

    let raw_client_id = if !packaged {
        env_vars
            .get("OPENONYX_GOOGLE_CLIENT_ID")
            .cloned()
            .or(file_client_id)
    } else {
        file_client_id
    };

    let raw_broker = if !packaged {
        env_vars
            .get("OPENONYX_GOOGLE_TOKEN_BROKER_URL")
            .cloned()
            .or(file_broker_url)
    } else {
        file_broker_url
    };

    let client_id = raw_client_id
        .filter(|id| valid_client_id(id))
        .unwrap_or_default();
    let token_broker_url = raw_broker.map(|url| {
        if valid_google_token_broker_url(&url) {
            url
        } else {
            String::new()
        }
    });

    GoogleOAuthConfig {
        client_id,
        token_broker_url,
    }
}

fn decode_b64url_bounded(text: &str, max_bytes: usize) -> Result<Vec<u8>, String> {
    if text.is_empty()
        || text.len() > max_bytes * 2
        || !text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err("Invalid encrypted payload".into());
    }
    let bytes = URL_SAFE_NO_PAD
        .decode(text)
        .map_err(|_| "Invalid encrypted payload".to_string())?;
    if bytes.len() > max_bytes || URL_SAFE_NO_PAD.encode(&bytes) != text {
        return Err("Invalid encrypted payload".into());
    }
    Ok(bytes)
}

pub fn parse_broker_public_key(value: &serde_json::Value) -> Result<PublicKey, String> {
    let obj = value
        .as_object()
        .ok_or_else(|| "Invalid encrypted payload".to_string())?;
    if !obj.keys().all(|k| matches!(k.as_str(), "kty" | "n" | "e")) {
        return Err("Invalid encrypted payload".into());
    }
    if obj.get("kty").and_then(|v| v.as_str()) != Some("RSA") {
        return Err("Invalid encrypted payload".into());
    }
    let n_str = obj
        .get("n")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Invalid encrypted payload".to_string())?;
    let e_str = obj
        .get("e")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Invalid encrypted payload".to_string())?;
    let n_bytes = decode_b64url_bounded(n_str, 512)?;
    let e_bytes = decode_b64url_bounded(e_str, 8)?;
    if n_bytes.len() < 384 || e_bytes.is_empty() {
        return Err("Invalid encrypted payload".into());
    }
    PublicKey::new(
        BoxedUint::from_be_slice_vartime(&n_bytes),
        BoxedUint::from_be_slice_vartime(&e_bytes),
    )
    .map_err(|_| "Invalid encrypted payload".to_string())
}

pub fn encrypt_broker_request(
    public_key: &PublicKey,
    plaintext: &str,
) -> Result<(BrokerEnvelope, [u8; 32]), String> {
    if plaintext.len() > 32768 {
        return Err("Invalid encrypted payload".into());
    }
    let mut aes_bytes = [0u8; 32];
    let mut iv_bytes = [0u8; 12];
    let mut rng = rand::thread_rng();
    rng.fill_bytes(&mut aes_bytes);
    rng.fill_bytes(&mut iv_bytes);

    let wrapped_key = public_key
        .oaep_encrypt::<rsa::sha2::Sha256>(&aes_bytes)
        .map_err(|_| "Invalid encrypted payload".to_string())?;

    let inner_json = serde_json::json!({
        "issuedAt": now_ms(),
        "payload": plaintext,
    })
    .to_string();

    let cipher = Aes256Gcm::new_from_slice(&aes_bytes)
        .map_err(|_| "Invalid encrypted payload".to_string())?;
    let ciphertext = cipher
        .encrypt(
            Nonce::from_slice(&iv_bytes),
            Payload {
                msg: inner_json.as_bytes(),
                aad: REQUEST_AAD,
            },
        )
        .map_err(|_| "Invalid encrypted payload".to_string())?;

    Ok((
        BrokerEnvelope {
            version: 1,
            key: Some(URL_SAFE_NO_PAD.encode(wrapped_key)),
            iv: URL_SAFE_NO_PAD.encode(iv_bytes),
            ciphertext: URL_SAFE_NO_PAD.encode(ciphertext),
        },
        aes_bytes,
    ))
}

pub fn decrypt_broker_response(
    aes_bytes: &[u8; 32],
    value: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    let envelope: BrokerEnvelope =
        serde_json::from_value(value.clone()).map_err(|_| "Invalid encrypted payload".to_string())?;
    if envelope.version != 1 {
        return Err("Invalid encrypted payload".into());
    }
    let iv = decode_b64url_bounded(&envelope.iv, 12)?;
    if iv.len() != 12 {
        return Err("Invalid encrypted payload".into());
    }
    let ciphertext = decode_b64url_bounded(&envelope.ciphertext, 65536)?;
    let cipher = Aes256Gcm::new_from_slice(aes_bytes)
        .map_err(|_| "Invalid encrypted payload".to_string())?;
    let plaintext = cipher
        .decrypt(
            Nonce::from_slice(&iv),
            Payload {
                msg: &ciphertext,
                aad: RESPONSE_AAD,
            },
        )
        .map_err(|_| "Invalid encrypted payload".to_string())?;
    let text = String::from_utf8(plaintext).map_err(|_| "Invalid encrypted payload".to_string())?;
    serde_json::from_str(&text).map_err(|_| "Invalid encrypted payload".to_string())
}

fn drive_kind_for_mime(mime: &str) -> &'static str {
    match mime {
        "application/vnd.google-apps.document"
        | "application/vnd.openxmlformats-officedocument.wordprocessingml.document" => "document",
        "application/vnd.google-apps.spreadsheet"
        | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" => "spreadsheet",
        "application/vnd.google-apps.presentation"
        | "application/vnd.openxmlformats-officedocument.presentationml.presentation" => {
            "presentation"
        }
        "application/vnd.google-apps.folder" => "folder",
        "application/pdf" => "pdf",
        _ => "file",
    }
}

fn mimes_for_kind(kind: &str) -> &'static [&'static str] {
    match kind {
        "document" => &[
            "application/vnd.google-apps.document",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ],
        "spreadsheet" => &[
            "application/vnd.google-apps.spreadsheet",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ],
        "presentation" => &[
            "application/vnd.google-apps.presentation",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        ],
        "pdf" => &["application/pdf"],
        "folder" => &["application/vnd.google-apps.folder"],
        _ => &[],
    }
}

pub fn drive_search_query(query: &str, kind: &str) -> String {
    let literal = query.replace('\\', "\\\\").replace('\'', "\\'");
    let mimes = mimes_for_kind(kind);
    let mut parts = vec!["trashed = false".to_string()];
    if !literal.is_empty() {
        parts.push(format!("name contains '{literal}'"));
    }
    if mimes.len() > 1 {
        let joined = mimes
            .iter()
            .map(|m| format!("mimeType = '{m}'"))
            .collect::<Vec<_>>()
            .join(" or ");
        parts.push(format!("({joined})"));
    } else if let Some(single) = mimes.first() {
        parts.push(format!("mimeType = '{single}'"));
    }
    parts.join(" and ")
}

pub fn normalize_drive_file(value: &serde_json::Value, account_id: &str) -> Option<DriveFile> {
    let obj = value.as_object()?;
    let id = obj.get("id")?.as_str()?;
    if !valid_file_id(id) {
        return None;
    }
    let name = obj.get("name")?.as_str()?;
    if name.is_empty() {
        return None;
    }
    let mime_type = obj.get("mimeType")?.as_str()?;
    if obj.get("trashed").and_then(|v| v.as_bool()) == Some(true) {
        return None;
    }
    let kind = drive_kind_for_mime(mime_type);
    let native_kind = if mime_type.starts_with("application/vnd.google-apps.") {
        kind
    } else {
        "file"
    };
    let (host, suffix) = match native_kind {
        "document" => ("https://docs.google.com/document/d/", "/edit"),
        "spreadsheet" => ("https://docs.google.com/spreadsheets/d/", "/edit"),
        "presentation" => ("https://docs.google.com/presentation/d/", "/edit"),
        "folder" => ("https://drive.google.com/drive/folders/", ""),
        _ => ("https://drive.google.com/file/d/", "/view"),
    };
    let size = obj.get("size").and_then(|v| {
        v.as_u64()
            .or_else(|| v.as_str().and_then(|s| s.parse::<u64>().ok()))
    });
    let owner = obj.get("owners").and_then(|v| v.as_array()).and_then(|arr| {
        let names: Vec<String> = arr
            .iter()
            .filter_map(|item| {
                item.get("displayName")
                    .and_then(|n| n.as_str())
                    .map(str::to_string)
            })
            .take(3)
            .collect();
        if names.is_empty() {
            None
        } else {
            Some(names.join(", ").chars().take(240).collect())
        }
    });
    let modified_at = obj
        .get("modifiedTime")
        .and_then(|v| v.as_str())
        .filter(|s| chrono::DateTime::parse_from_rfc3339(s).is_ok())
        .map(str::to_string);
    let preview = obj
        .get("description")
        .and_then(|v| v.as_str())
        .map(|s| s.chars().take(1200).collect());

    Some(DriveFile {
        id: id.to_string(),
        account_id: account_id.to_string(),
        name: name.chars().take(500).collect(),
        kind: kind.to_string(),
        mime_type: mime_type.chars().take(200).collect(),
        url: format!("{host}{id}{suffix}"),
        modified_at,
        size,
        owner,
        preview,
        cached_at: iso_now(),
    })
}

pub fn valid_pdf(bytes: &[u8]) -> bool {
    bytes.len() > 5 && bytes.len() <= MAX_DRIVE_PDF_BYTES && &bytes[..5] == b"%PDF-"
}

pub struct GoogleDrivePdfCache {
    directory: PathBuf,
}

impl GoogleDrivePdfCache {
    pub fn new(directory: PathBuf) -> Self {
        Self { directory }
    }

    fn filename(&self, account_id: &str, file_id: &str) -> Result<PathBuf, String> {
        if !valid_account_id(account_id) || !valid_file_id(file_id) {
            return Err("Invalid Google Drive request.".into());
        }
        let digest = format!(
            "{:x}",
            Sha256::digest(format!("{account_id}:{file_id}").as_bytes())
        );
        Ok(self.directory.join(format!("{digest}.pdf")))
    }

    pub fn read(&self, account_id: &str, file_id: &str) -> Result<Option<Vec<u8>>, String> {
        let file = self.filename(account_id, file_id)?;
        match std::fs::metadata(&file) {
            Ok(meta) if meta.len() > MAX_DRIVE_PDF_BYTES as u64 => return Ok(None),
            Ok(_) => {}
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("Google Drive PDF cache is unavailable.".into()),
        }
        let bytes = std::fs::read(&file).map_err(|_| "Google Drive PDF cache is unavailable.")?;
        Ok(if valid_pdf(&bytes) {
            Some(bytes)
        } else {
            None
        })
    }

    pub fn write(&self, account_id: &str, file_id: &str, bytes: &[u8]) -> Result<(), String> {
        let file = self.filename(account_id, file_id)?;
        if !valid_pdf(bytes) {
            return Err("Google Drive did not return a valid PDF.".into());
        }
        std::fs::create_dir_all(&self.directory)
            .map_err(|_| "Google Drive PDF cache is unavailable.".to_string())?;
        let temp = self.directory.join(format!(
            "{}.{}.{}.tmp",
            file.file_name().and_then(|s| s.to_str()).unwrap_or("pdf"),
            std::process::id(),
            now_ms()
        ));
        let write_res = (|| {
            std::fs::write(&temp, bytes)?;
            std::fs::rename(&temp, &file)
        })();
        if write_res.is_err() {
            let _ = std::fs::remove_file(&temp);
            return Err("Google Drive PDF cache is unavailable.".into());
        }
        Ok(())
    }
}

pub struct GoogleDriveFileCache {
    directory: PathBuf,
}

impl GoogleDriveFileCache {
    pub fn new(directory: PathBuf) -> Self {
        Self { directory }
    }

    fn base(&self, account_id: &str, file_id: &str) -> Result<PathBuf, String> {
        if !valid_account_id(account_id) || !valid_file_id(file_id) {
            return Err("Invalid Google Drive request.".into());
        }
        let digest = format!(
            "{:x}",
            Sha256::digest(format!("{account_id}:{file_id}").as_bytes())
        );
        Ok(self.directory.join(digest))
    }

    pub fn read(
        &self,
        account_id: &str,
        file_id: &str,
    ) -> Result<Option<CachedDrivePreview>, String> {
        let base = self.base(account_id, file_id)?;
        let meta_path = base.with_extension("json");
        let bin_path = base.with_extension("bin");
        let meta_raw = match std::fs::read_to_string(&meta_path) {
            Ok(s) => s,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("Google Drive preview cache is unavailable.".into()),
        };
        let meta: serde_json::Value = match serde_json::from_str(&meta_raw) {
            Ok(v) => v,
            Err(_) => return Ok(None),
        };
        let Some(mime_type) = meta.get("mimeType").and_then(|v| v.as_str()) else {
            return Ok(None);
        };
        let Some(cached_at) = meta.get("cachedAt").and_then(|v| v.as_str()) else {
            return Ok(None);
        };
        let stat = match std::fs::metadata(&bin_path) {
            Ok(m) => m,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("Google Drive preview cache is unavailable.".into()),
        };
        if stat.len() > MAX_DRIVE_PREVIEW_BYTES as u64 {
            return Ok(None);
        }
        let bytes =
            std::fs::read(&bin_path).map_err(|_| "Google Drive preview cache is unavailable.")?;
        Ok(Some(CachedDrivePreview {
            bytes,
            mime_type: mime_type.chars().take(200).collect(),
            cached_at: cached_at.chars().take(40).collect(),
        }))
    }

    pub fn write(
        &self,
        account_id: &str,
        file_id: &str,
        value: &CachedDrivePreview,
    ) -> Result<(), String> {
        if value.bytes.len() > MAX_DRIVE_PREVIEW_BYTES || value.mime_type.is_empty() {
            return Err("Google Drive file is too large for an inline preview (25 MB maximum).".into());
        }
        let base = self.base(account_id, file_id)?;
        let bin_path = base.with_extension("bin");
        let json_path = base.with_extension("json");
        std::fs::create_dir_all(&self.directory)
            .map_err(|_| "Google Drive preview cache is unavailable.".to_string())?;

        let mut cached = Vec::new();
        if let Ok(entries) = std::fs::read_dir(&self.directory) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.extension().and_then(|e| e.to_str()) == Some("bin") {
                    if let Ok(meta) = entry.metadata() {
                        if meta.is_file() {
                            let accessed = meta
                                .accessed()
                                .or_else(|_| meta.modified())
                                .ok()
                                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                                .map(|d| d.as_nanos())
                                .unwrap_or(0);
                            cached.push((p, meta.len() as usize, accessed));
                        }
                    }
                }
            }
        }
        let existing_bytes: usize = cached
            .iter()
            .filter(|(p, _, _)| p == &bin_path)
            .map(|(_, b, _)| *b)
            .sum();
        let mut total: usize = cached.iter().map(|(_, b, _)| *b).sum::<usize>() - existing_bytes;
        cached.sort_by_key(|(_, _, accessed)| *accessed);
        for (p, size, _) in cached {
            if p == bin_path {
                continue;
            }
            if total + value.bytes.len() <= MAX_DRIVE_PREVIEW_CACHE_BYTES {
                break;
            }
            let _ = std::fs::remove_file(&p);
            let _ = std::fs::remove_file(p.with_extension("json"));
            total = total.saturating_sub(size);
        }

        let suffix = format!("{}.{}", std::process::id(), now_ms());
        let tmp_bin = base.with_extension(format!("{suffix}.bin.tmp"));
        let tmp_json = base.with_extension(format!("{suffix}.json.tmp"));
        let meta_json = serde_json::json!({
            "mimeType": value.mime_type.chars().take(200).collect::<String>(),
            "cachedAt": value.cached_at,
        })
        .to_string();

        let res = (|| {
            std::fs::write(&tmp_bin, &value.bytes)?;
            std::fs::write(&tmp_json, meta_json.as_bytes())?;
            std::fs::rename(&tmp_bin, &bin_path)?;
            std::fs::rename(&tmp_json, &json_path)
        })();
        if res.is_err() {
            let _ = std::fs::remove_file(&tmp_bin);
            let _ = std::fs::remove_file(&tmp_json);
            return Err("Google Drive preview cache is unavailable.".into());
        }
        Ok(())
    }
}

pub trait CredentialStoreBackend: Send + Sync {
    fn available(&self) -> bool;
    fn load(&self) -> Result<Vec<DriveCredential>, String>;
    fn save(&self, credentials: &[DriveCredential]) -> Result<(), String>;
}

pub struct KeyringCredentialStore {
    service: String,
    user: String,
}

impl KeyringCredentialStore {
    pub fn new() -> Self {
        Self {
            service: KEYRING_SERVICE.to_string(),
            user: KEYRING_USER.to_string(),
        }
    }

    fn validate_credentials(values: serde_json::Value) -> Result<Vec<DriveCredential>, String> {
        let arr = values
            .as_array()
            .ok_or_else(|| "Google Drive credentials could not be unlocked. Reconnect your account.".to_string())?;
        let mut out = Vec::with_capacity(arr.len());
        for item in arr {
            let cred: DriveCredential = serde_json::from_value(item.clone()).map_err(|_| {
                "Google Drive credentials could not be unlocked. Reconnect your account.".to_string()
            })?;
            if !valid_account_id(&cred.id)
                || !valid_client_id(&cred.client_id)
                || (cred.refresh_token.is_empty() && cred.needs_reconnect != Some(true))
                || cred
                    .broker_ticket
                    .as_deref()
                    .is_some_and(|t| !valid_broker_ticket(t))
            {
                return Err(
                    "Google Drive credentials could not be unlocked. Reconnect your account.".into(),
                );
            }
            out.push(cred);
        }
        Ok(out)
    }
}

impl CredentialStoreBackend for KeyringCredentialStore {
    fn available(&self) -> bool {
        let Ok(entry) = keyring::Entry::new(&self.service, &self.user) else {
            return false;
        };
        match entry.get_password() {
            Ok(_) | Err(keyring::Error::NoEntry) => true,
            Err(_) => false,
        }
    }

    fn load(&self) -> Result<Vec<DriveCredential>, String> {
        let entry = keyring::Entry::new(&self.service, &self.user)
            .map_err(|_| "Secure system credential storage is unavailable.".to_string())?;
        match entry.get_password() {
            Ok(raw) => {
                let parsed: serde_json::Value = serde_json::from_str(&raw).map_err(|_| {
                    "Google Drive credentials could not be unlocked. Reconnect your account.".to_string()
                })?;
                Self::validate_credentials(parsed)
            }
            Err(keyring::Error::NoEntry) => Ok(Vec::new()),
            Err(_) => Err("Google Drive credentials could not be unlocked. Reconnect your account.".into()),
        }
    }

    fn save(&self, credentials: &[DriveCredential]) -> Result<(), String> {
        let entry = keyring::Entry::new(&self.service, &self.user)
            .map_err(|_| "Secure system credential storage is unavailable.".to_string())?;
        if credentials.is_empty() {
            match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => return Ok(()),
                Err(_) => return Err("Secure system credential storage is unavailable.".into()),
            }
        }
        let serialized = serde_json::to_string(credentials).map_err(|e| e.to_string())?;
        entry
            .set_password(&serialized)
            .map_err(|_| "Secure system credential storage is unavailable.".to_string())
    }
}

struct ConnectHandle {
    cancelled: Arc<AtomicBool>,
    notify: Arc<Notify>,
}

struct DriveInner {
    accounts: Vec<DriveCredential>,
    tokens: HashMap<String, OAuthTokens>,
    account_epochs: HashMap<String, u64>,
    load_failed: bool,
    connection_failed: bool,
    generation: u64,
    connecting: Option<ConnectHandle>,
    active_revocations: usize,
}

pub struct GoogleDriveState {
    config: GoogleOAuthConfig,
    store: Arc<dyn CredentialStoreBackend>,
    inner: Arc<Mutex<DriveInner>>,
    mutation_lock: Arc<Mutex<()>>,
    refresh_locks: Arc<Mutex<HashMap<String, Arc<Mutex<()>>>>>,
    pdf_cache: GoogleDrivePdfCache,
    file_cache: GoogleDriveFileCache,
    http: Client,
    next_epoch: AtomicU64,
}

impl GoogleDriveState {
    pub fn load(app: &AppHandle) -> Result<Self, String> {
        let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let resource_auth = app
            .path()
            .resource_dir()
            .ok()
            .map(|dir| dir.join("apps-auth.json"))
            .filter(|p| p.exists());
        let dev_auth = [
            PathBuf::from("src-tauri/apps-auth.json"),
            PathBuf::from("apps-auth.json"),
        ]
        .into_iter()
        .find(|p| p.exists());
        let packaged = !cfg!(debug_assertions);
        let env_vars: HashMap<String, String> = std::env::vars().collect();
        let config = read_apps_auth_config(
            resource_auth.as_deref().or(dev_auth.as_deref()),
            packaged,
            &env_vars,
        );
        let store: Arc<dyn CredentialStoreBackend> = Arc::new(KeyringCredentialStore::new());
        let mut load_failed = false;
        let accounts = if store.available() {
            match store.load() {
                Ok(list) => list
                    .into_iter()
                    .filter(|account| account.client_id == config.client_id)
                    .collect(),
                Err(_) => {
                    load_failed = true;
                    Vec::new()
                }
            }
        } else {
            Vec::new()
        };

        let http = Client::builder()
            .redirect(Policy::none())
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|e| e.to_string())?;

        Ok(Self {
            config,
            store,
            inner: Arc::new(Mutex::new(DriveInner {
                accounts,
                tokens: HashMap::new(),
                account_epochs: HashMap::new(),
                load_failed,
                connection_failed: false,
                generation: 0,
                connecting: None,
                active_revocations: 0,
            })),
            mutation_lock: Arc::new(Mutex::new(())),
            refresh_locks: Arc::new(Mutex::new(HashMap::new())),
            pdf_cache: GoogleDrivePdfCache::new(data_dir.join("drive-pdf-cache")),
            file_cache: GoogleDriveFileCache::new(data_dir.join("drive-preview-cache")),
            http,
            next_epoch: AtomicU64::new(1),
        })
    }

    async fn status_snapshot(&self) -> DriveStatus {
        let inner = self.inner.lock().await;
        self.build_status(&inner)
    }

    fn build_status(&self, inner: &DriveInner) -> DriveStatus {
        let accounts: Vec<DriveAccount> = inner
            .accounts
            .iter()
            .map(|a| DriveAccount {
                id: a.id.clone(),
                email: a.email.clone(),
                name: a.name.clone(),
                needs_reconnect: a.needs_reconnect,
            })
            .collect();
        let configured = valid_client_id(&self.config.client_id)
            && self
                .config
                .token_broker_url
                .as_deref()
                .is_none_or(valid_google_token_broker_url);
        let needs_reconnect = accounts.iter().any(|a| a.needs_reconnect == Some(true));
        let connection_state = if inner.connecting.is_some() {
            "connecting"
        } else if inner.load_failed || needs_reconnect {
            "needs-reconnection"
        } else if !accounts.is_empty() {
            "connected"
        } else if inner.connection_failed {
            "connection-failed"
        } else {
            "disconnected"
        };
        DriveStatus {
            configured,
            secure_storage: self.store.available(),
            accounts,
            connection_state: Some(connection_state.to_string()),
        }
    }

    async fn emit_status(&self, app: &AppHandle) {
        let status = self.status_snapshot().await;
        let _ = app.emit("drive:statusChanged", status);
    }

    async fn token_request(&self, params: &[(&str, &str)]) -> Result<OAuthTokens, String> {
        if !valid_client_id(&self.config.client_id) {
            return Err("Google Drive authorization is not configured for this build.".into());
        }
        if let Some(ref broker) = self.config.token_broker_url {
            if !valid_google_token_broker_url(broker) {
                return Err("Google authorization client configuration was rejected. Ask the app maintainer to check it.".into());
            }
        }
        let is_refresh = params.iter().any(|(k, v)| *k == "grant_type" && *v == "refresh_token");
        let has_ticket = params.iter().any(|(k, _)| *k == "broker_ticket");
        if self.config.token_broker_url.is_some() && is_refresh && !has_ticket {
            return Err("Reconnect Google Drive to renew authorization.".into());
        }

        let mut form: Vec<(&str, &str)> = vec![("client_id", self.config.client_id.as_str())];
        for (k, v) in params {
            if matches!(
                *k,
                "grant_type" | "code" | "code_verifier" | "redirect_uri" | "refresh_token"
            ) || (self.config.token_broker_url.is_some() && *k == "broker_ticket")
            {
                form.push((*k, *v));
            }
        }

        let (res, aes_key) = if let Some(ref broker_url) = self.config.token_broker_url {
            let key_res = self
                .http
                .get(broker_url)
                .timeout(Duration::from_secs(10))
                .send()
                .await
                .map_err(|_| "Google Drive is unavailable. Your saved snapshots remain readable.".to_string())?;
            let key_ok = key_res.status().is_success();
            let key_payload: serde_json::Value = key_res.json().await.unwrap_or(serde_json::Value::Null);
            if !key_ok || key_payload.get("version").and_then(|v| v.as_u64()) != Some(1) {
                return Err("Google Drive is unavailable. Your saved snapshots remain readable.".into());
            }
            let pub_key = parse_broker_public_key(
                key_payload
                    .get("publicKey")
                    .unwrap_or(&serde_json::Value::Null),
            )
            .map_err(|_| "Google Drive is unavailable. Your saved snapshots remain readable.".to_string())?;
            let body_encoded = url::form_urlencoded::Serializer::new(String::new())
                .extend_pairs(form.iter().copied())
                .finish();
            let (envelope, aes) = encrypt_broker_request(&pub_key, &body_encoded)?;
            let res = self
                .http
                .post(broker_url)
                .json(&envelope)
                .timeout(Duration::from_secs(20))
                .send()
                .await
                .map_err(|_| "Google Drive is unavailable. Your saved snapshots remain readable.".to_string())?;
            (res, Some(aes))
        } else {
            let res = self
                .http
                .post("https://oauth2.googleapis.com/token")
                .form(&form)
                .timeout(Duration::from_secs(20))
                .send()
                .await
                .map_err(|_| "Google Drive is unavailable. Your saved snapshots remain readable.".to_string())?;
            (res, None)
        };

        let status = res.status();
        let mut payload: serde_json::Value = res.json().await.unwrap_or(serde_json::Value::Null);
        if let Some(aes) = aes_key {
            if status.is_success() || payload.get("version").and_then(|v| v.as_u64()) == Some(1) {
                payload = decrypt_broker_response(&aes, &payload).map_err(|_| {
                    "Google Drive authorization service is unavailable. Your saved snapshots remain readable.".to_string()
                })?;
            }
        }
        let data = payload
            .as_object()
            .ok_or_else(|| "Google authorization could not complete the token exchange. Try again.".to_string())?;

        if !status.is_success() {
            if self.config.token_broker_url.is_some()
                && (status.as_u16() >= 500 || status.as_u16() == 429)
            {
                return Err("Google Drive authorization service is unavailable. Try again. Your saved snapshots remain readable.".into());
            }
            let error_code = data.get("error").and_then(|v| v.as_str()).unwrap_or("");
            let desc = data
                .get("error_description")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if error_code == "invalid_request"
                && desc.to_ascii_lowercase().contains("client_secret")
            {
                return Err("Google authorization configuration is incomplete for this build. Ask the app maintainer to check the Desktop client.".into());
            }
            if matches!(error_code, "invalid_client" | "unauthorized_client") {
                return Err("Google authorization client configuration was rejected. Ask the app maintainer to check it.".into());
            }
            if error_code == "invalid_grant" {
                return Err("Google authorization expired or was revoked. Start a new connection.".into());
            }
            return Err("Google authorization could not complete the token exchange. Try again.".into());
        }

        let access_token = data
            .get("access_token")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty() && s.len() <= 16384 && !s.contains(['\r', '\n']))
            .ok_or_else(|| "Google did not grant valid access. Try connecting again.".to_string())?;
        if data.get("token_type").and_then(|v| v.as_str()) != Some("Bearer") {
            return Err("Google did not grant valid access. Try connecting again.".into());
        }
        let refresh_token = match data.get("refresh_token") {
            None => String::new(),
            Some(v) => v
                .as_str()
                .filter(|s| !s.is_empty() && s.len() <= 16384)
                .ok_or_else(|| "Google did not grant valid access. Try connecting again.".to_string())?
                .to_string(),
        };
        let expires_in = match data.get("expires_in") {
            None => 3600u64,
            Some(v) => {
                let n = v.as_f64().filter(|f| f.is_finite() && *f > 0.0).ok_or_else(|| {
                    "Google did not grant valid access. Try connecting again.".to_string()
                })?;
                (n.min(3600.0)) as u64
            }
        };
        let broker_ticket = if self.config.token_broker_url.is_some() {
            let ticket = data
                .get("broker_ticket")
                .and_then(|v| v.as_str())
                .filter(|t| valid_broker_ticket(t))
                .ok_or_else(|| "Google did not grant valid access. Try connecting again.".to_string())?;
            Some(ticket.to_string())
        } else {
            None
        };
        if let Some(scope) = data.get("scope").and_then(|v| v.as_str()) {
            if !scope.split(' ').any(|s| s == DRIVE_SCOPE) {
                return Err("Google Drive read access was not granted. Reconnect to continue.".into());
            }
        }

        Ok(OAuthTokens {
            access_token: access_token.to_string(),
            refresh_token,
            expires_at_ms: now_ms() + expires_in * 1000,
            broker_ticket,
        })
    }

    async fn mark_needs_reconnect(&self, account_id: &str) {
        let _guard = self.mutation_lock.lock().await;
        let mut inner = self.inner.lock().await;
        let Some(pos) = inner.accounts.iter().position(|a| a.id == account_id) else {
            return;
        };
        inner.accounts[pos].refresh_token.clear();
        inner.accounts[pos].needs_reconnect = Some(true);
        let epoch = self.next_epoch.fetch_add(1, Ordering::Relaxed);
        inner.account_epochs.insert(account_id.to_string(), epoch);
        inner.tokens.remove(account_id);
        let _ = self.store.save(&inner.accounts);
    }

    async fn access_token(&self, account_id: &str, force: bool) -> Result<String, String> {
        let account = {
            let inner = self.inner.lock().await;
            inner
                .accounts
                .iter()
                .find(|a| a.id == account_id)
                .cloned()
                .ok_or_else(|| "Reconnect Google Drive to access this resource.".to_string())?
        };
        if account.needs_reconnect == Some(true) || account.refresh_token.is_empty() {
            return Err("Reconnect Google Drive to access this resource.".into());
        }
        if !force {
            let inner = self.inner.lock().await;
            if let Some(cached) = inner.tokens.get(account_id) {
                if cached.expires_at_ms > now_ms() + 60_000 {
                    return Ok(cached.access_token.clone());
                }
            }
        }

        let lock = {
            let mut map = self.refresh_locks.lock().await;
            map.entry(account_id.to_string())
                .or_insert_with(|| Arc::new(Mutex::new(())))
                .clone()
        };
        let _refresh_guard = lock.lock().await;

        let (epoch_before, account_now) = {
            let inner = self.inner.lock().await;
            if !force {
                if let Some(cached) = inner.tokens.get(account_id) {
                    if cached.expires_at_ms > now_ms() + 60_000 {
                        return Ok(cached.access_token.clone());
                    }
                }
            }
            let epoch = inner.account_epochs.get(account_id).copied().unwrap_or(0);
            let acct = inner
                .accounts
                .iter()
                .find(|a| a.id == account_id)
                .cloned()
                .ok_or_else(|| "Google Drive was disconnected.".to_string())?;
            (epoch, acct)
        };

        let mut params = vec![
            ("grant_type", "refresh_token"),
            ("refresh_token", account_now.refresh_token.as_str()),
        ];
        if let Some(ref ticket) = account_now.broker_ticket {
            params.push(("broker_ticket", ticket.as_str()));
        }

        let tokens = match self.token_request(&params).await {
            Ok(t) => t,
            Err(msg) => {
                if msg.contains("expired or was revoked") || msg.contains("Reconnect Google Drive") {
                    self.mark_needs_reconnect(account_id).await;
                }
                return Err(msg);
            }
        };

        let _mutation = self.mutation_lock.lock().await;
        let mut inner = self.inner.lock().await;
        if inner.account_epochs.get(account_id).copied().unwrap_or(0) != epoch_before
            || !inner
                .accounts
                .iter()
                .any(|a| a.id == account_id && a.needs_reconnect != Some(true))
        {
            return Err("Google Drive was disconnected.".into());
        }
        if (!tokens.refresh_token.is_empty() && tokens.refresh_token != account_now.refresh_token)
            || (tokens.broker_ticket.is_some() && tokens.broker_ticket != account_now.broker_ticket)
        {
            if let Some(entry) = inner.accounts.iter_mut().find(|a| a.id == account_id) {
                if !tokens.refresh_token.is_empty() {
                    entry.refresh_token = tokens.refresh_token.clone();
                }
                if let Some(ref ticket) = tokens.broker_ticket {
                    entry.broker_ticket = Some(ticket.clone());
                }
            }
            self.store.save(&inner.accounts)?;
        }
        let access = tokens.access_token.clone();
        inner.tokens.insert(account_id.to_string(), tokens);
        Ok(access)
    }

    async fn drive_get_raw(&self, endpoint: &str, token: &str) -> Result<reqwest::Response, String> {
        let res = self
            .http
            .get(format!("https://www.googleapis.com/drive/v3/{endpoint}"))
            .bearer_auth(token)
            .timeout(Duration::from_secs(20))
            .send()
            .await
            .map_err(|_| "Google Drive is unavailable. Your saved snapshots remain readable.".to_string())?;
        let status = res.status().as_u16();
        if status == 404 || status == 403 {
            return Err("Resource unavailable. Your cached version is preserved.".into());
        }
        if status == 401 {
            return Ok(res);
        }
        if !res.status().is_success() {
            return Err("Could not load Google Drive resources. Try again.".into());
        }
        Ok(res)
    }

    async fn authorized_response(
        &self,
        endpoint: &str,
        account_id: &str,
    ) -> Result<reqwest::Response, String> {
        let epoch = self
            .inner
            .lock()
            .await
            .account_epochs
            .get(account_id)
            .copied()
            .unwrap_or(0);
        let ensure_active = || async {
            let inner = self.inner.lock().await;
            if inner.account_epochs.get(account_id).copied().unwrap_or(0) != epoch
                || !inner
                    .accounts
                    .iter()
                    .any(|a| a.id == account_id && a.needs_reconnect != Some(true))
            {
                Err("Google Drive was disconnected.".to_string())
            } else {
                Ok(())
            }
        };

        let token = self.access_token(account_id, false).await?;
        let mut res = self.drive_get_raw(endpoint, &token).await?;
        ensure_active().await?;
        if res.status().as_u16() == 401 {
            drop(res);
            let refreshed = self.access_token(account_id, true).await?;
            res = self.drive_get_raw(endpoint, &refreshed).await?;
            ensure_active().await?;
            if res.status().as_u16() == 401 {
                self.mark_needs_reconnect(account_id).await;
                return Err("Google Drive authorization expired. Reconnect to continue.".into());
            }
        }
        Ok(res)
    }

    async fn authorized_json(
        &self,
        endpoint: &str,
        account_id: &str,
    ) -> Result<serde_json::Value, String> {
        let res = self.authorized_response(endpoint, account_id).await?;
        res.json::<serde_json::Value>()
            .await
            .map_err(|_| "Could not load Google Drive resources. Try again.".to_string())
    }

    pub async fn cancel_connect(&self) {
        let mut inner = self.inner.lock().await;
        inner.generation = inner.generation.wrapping_add(1);
        if let Some(handle) = inner.connecting.as_ref() {
            handle.cancelled.store(true, Ordering::SeqCst);
            handle.notify.notify_waiters();
        }
    }
}

async fn confirm_dialog(app: &AppHandle, message: &str, detail: &str) -> Result<(), String> {
    let app_clone = app.clone();
    let msg = message.to_string();
    let det = detail.to_string();
    let result = tauri::async_runtime::spawn_blocking(move || {
        app_clone
            .dialog()
            .message(format!("{msg}\n\n{det}"))
            .title("Use Google Drive?")
            .kind(MessageDialogKind::Info)
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Allow once".into(),
                "Cancel".into(),
            ))
            .blocking_show_with_result()
    })
    .await
    .map_err(|e| e.to_string())?;
    let allowed = matches!(result, MessageDialogResult::Ok)
        || matches!(&result, MessageDialogResult::Custom(label) if label == "Allow once");
    if !allowed {
        return Err("Google Drive request was cancelled.".into());
    }
    Ok(())
}

fn safe_drive_error(msg: String) -> String {
    let allowed_prefixes = [
        "Google Drive",
        "Google authorization",
        "Resource unavailable",
        "Reconnect Google Drive",
        "Secure system",
        "Could not load Google Drive",
        "Could not open your browser",
        "Could not identify the connected Google",
        "Could not start Google",
        "Google did not",
        "Invalid Google Drive",
    ];
    if allowed_prefixes.iter().any(|p| msg.starts_with(p)) && msg.len() < 200 {
        msg
    } else {
        "Google Drive could not complete this request. Try again.".into()
    }
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

#[tauri::command]
pub async fn drive_status(state: State<'_, GoogleDriveState>) -> Result<DriveStatus, String> {
    Ok(state.status_snapshot().await)
}

#[tauri::command]
pub async fn drive_cached_pdf(
    account_id: String,
    file_id: String,
    state: State<'_, GoogleDriveState>,
) -> Result<Option<Vec<u8>>, String> {
    state
        .pdf_cache
        .read(&account_id, &file_id)
        .map_err(safe_drive_error)
}

#[tauri::command]
pub async fn drive_preview_pdf(
    account_id: String,
    file_id: String,
    state: State<'_, GoogleDriveState>,
) -> Result<Vec<u8>, String> {
    if !valid_account_id(&account_id) || !valid_file_id(&file_id) {
        return Err("Invalid Google Drive request.".into());
    }
    let endpoint = format!(
        "files/{file_id}?fields=id,mimeType,capabilities(canDownload)&supportsAllDrives=true"
    );
    let data = state
        .authorized_json(&endpoint, &account_id)
        .await
        .map_err(safe_drive_error)?;
    let mime = data.get("mimeType").and_then(|v| v.as_str()).unwrap_or("");
    let can_download = data
        .get("capabilities")
        .and_then(|c| c.get("canDownload"))
        .and_then(|v| v.as_bool())
        != Some(false);
    if mime != "application/pdf" || !can_download {
        return Err("Google Drive cannot preview this file as a PDF.".into());
    }

    let mut res = state
        .authorized_response(
            &format!("files/{file_id}?alt=media&supportsAllDrives=true"),
            &account_id,
        )
        .await
        .map_err(safe_drive_error)?;
    if res.content_length().is_some_and(|len| len > MAX_DRIVE_PDF_BYTES as u64) {
        return Err("Google Drive PDF is too large for an inline preview (20 MB maximum).".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = res
        .chunk()
        .await
        .map_err(|_| "Google Drive could not load this PDF.".to_string())?
    {
        if bytes.len() + chunk.len() > MAX_DRIVE_PDF_BYTES {
            return Err("Google Drive PDF is too large for an inline preview (20 MB maximum).".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    if !valid_pdf(&bytes) {
        return Err("Google Drive did not return a valid PDF.".into());
    }
    if !state
        .inner
        .lock()
        .await
        .accounts
        .iter()
        .any(|a| a.id == account_id)
    {
        return Err("Google Drive was disconnected.".into());
    }
    let _ = state.pdf_cache.write(&account_id, &file_id, &bytes);
    Ok(bytes)
}

#[tauri::command]
pub async fn drive_cached_preview_file(
    account_id: String,
    file_id: String,
    state: State<'_, GoogleDriveState>,
) -> Result<Option<CachedDrivePreview>, String> {
    state
        .file_cache
        .read(&account_id, &file_id)
        .map_err(safe_drive_error)
}

#[tauri::command]
pub async fn drive_preview_file(
    account_id: String,
    file_id: String,
    state: State<'_, GoogleDriveState>,
) -> Result<CachedDrivePreview, String> {
    if !valid_account_id(&account_id) || !valid_file_id(&file_id) {
        return Err("Invalid Google Drive request.".into());
    }
    let data = state
        .authorized_json(
            &format!("files/{file_id}?fields=id,mimeType,capabilities(canDownload)&supportsAllDrives=true"),
            &account_id,
        )
        .await
        .map_err(safe_drive_error)?;
    let mime_type = data
        .get("mimeType")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Google Drive cannot preview this file.".to_string())?;
    let export_mime = if mime_type.starts_with("application/vnd.google-apps.") {
        match drive_kind_for_mime(mime_type) {
            "document" => Some("application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
            "spreadsheet" => Some("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
            "presentation" => Some("application/vnd.openxmlformats-officedocument.presentationml.presentation"),
            _ => None,
        }
    } else {
        None
    };
    let can_download = data
        .get("capabilities")
        .and_then(|c| c.get("canDownload"))
        .and_then(|v| v.as_bool())
        != Some(false);
    if export_mime.is_none() && !can_download {
        return Err("Google Drive cannot preview this file.".into());
    }
    let endpoint = match export_mime {
        Some(em) => format!(
            "files/{file_id}/export?mimeType={}",
            url::form_urlencoded::byte_serialize(em.as_bytes()).collect::<String>()
        ),
        None => format!("files/{file_id}?alt=media&supportsAllDrives=true"),
    };
    let preview_mime = export_mime.unwrap_or(mime_type).to_string();
    let mut res = state
        .authorized_response(&endpoint, &account_id)
        .await
        .map_err(safe_drive_error)?;
    if res
        .content_length()
        .is_some_and(|len| len > MAX_DRIVE_PREVIEW_BYTES as u64)
    {
        return Err("Google Drive file is too large for an inline preview (25 MB maximum).".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = res
        .chunk()
        .await
        .map_err(|_| "Google Drive could not load this file.".to_string())?
    {
        if bytes.len() + chunk.len() > MAX_DRIVE_PREVIEW_BYTES {
            return Err(
                "Google Drive file is too large for an inline preview (25 MB maximum).".into(),
            );
        }
        bytes.extend_from_slice(&chunk);
    }
    if bytes.len() > 32
        && preview_mime.to_ascii_lowercase().contains("html")
        && String::from_utf8_lossy(&bytes[..256.min(bytes.len())])
            .to_ascii_lowercase()
            .contains("<html")
    {
        return Err("Google Drive did not return a previewable file.".into());
    }
    if !state
        .inner
        .lock()
        .await
        .accounts
        .iter()
        .any(|a| a.id == account_id)
    {
        return Err("Google Drive was disconnected.".into());
    }
    let preview = CachedDrivePreview {
        bytes,
        mime_type: preview_mime,
        cached_at: iso_now(),
    };
    let _ = state.file_cache.write(&account_id, &file_id, &preview);
    Ok(preview)
}

#[tauri::command]
pub async fn drive_connect(
    app: AppHandle,
    state: State<'_, GoogleDriveState>,
) -> Result<DriveAccount, String> {
    let status = state.status_snapshot().await;
    if !status.configured {
        return Err("Google Drive authorization is not configured for this build.".into());
    }
    if !status.secure_storage {
        return Err("Secure system credential storage is unavailable.".into());
    }

    let cancelled = Arc::new(AtomicBool::new(false));
    let notify = Arc::new(Notify::new());
    let generation = {
        let mut inner = state.inner.lock().await;
        if inner.connecting.is_some() {
            return Err("Google authorization is already in progress.".into());
        }
        inner.connection_failed = false;
        inner.connecting = Some(ConnectHandle {
            cancelled: cancelled.clone(),
            notify: notify.clone(),
        });
        inner.generation
    };
    state.emit_status(&app).await;

    let result = run_drive_connect(&app, &state, generation, &cancelled, &notify).await;
    {
        let mut inner = state.inner.lock().await;
        inner.connecting = None;
        if let Err(ref err) = result {
            inner.connection_failed = !err.contains("cancelled");
        }
    }
    state.emit_status(&app).await;

    if result.is_ok() {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.unminimize();
            let _ = win.set_focus();
        }
    }

    result.map_err(safe_drive_error)
}

async fn run_drive_connect(
    app: &AppHandle,
    state: &GoogleDriveState,
    generation: u64,
    cancelled: &Arc<AtomicBool>,
    notify: &Arc<Notify>,
) -> Result<DriveAccount, String> {
    // Wait briefly if any prior revocation is still running.
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    loop {
        if cancelled.load(Ordering::SeqCst) {
            return Err("Google authorization was cancelled.".into());
        }
        if state.inner.lock().await.active_revocations == 0
            || tokio::time::Instant::now() >= deadline
        {
            break;
        }
        tokio::select! {
            _ = notify.notified() => {}
            _ = tokio::time::sleep(Duration::from_millis(50)) => {}
        }
    }

    let mut verifier_bytes = [0u8; 32];
    let mut state_bytes = [0u8; 32];
    {
        let mut rng = rand::thread_rng();
        rng.fill_bytes(&mut verifier_bytes);
        rng.fill_bytes(&mut state_bytes);
    }
    let verifier = URL_SAFE_NO_PAD.encode(verifier_bytes);
    let oauth_state = URL_SAFE_NO_PAD.encode(state_bytes);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|_| "Could not start Google authorization.".to_string())?;
    let port = listener
        .local_addr()
        .map_err(|_| "Could not start Google authorization.".to_string())?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{port}/oauth/google-drive");

    let mut auth_url = Url::parse("https://accounts.google.com/o/oauth2/v2/auth")
        .map_err(|e| e.to_string())?;
    auth_url
        .query_pairs_mut()
        .append_pair("client_id", &state.config.client_id)
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", DRIVE_SCOPE)
        .append_pair("state", &oauth_state)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("access_type", "offline")
        .append_pair("prompt", "select_account consent");

    app.opener()
        .open_url(auth_url.to_string(), None::<&str>)
        .map_err(|_| "Could not open your browser for Google authorization.".to_string())?;

    let timeout_at = tokio::time::Instant::now() + Duration::from_secs(120);
    let expected_host = format!("127.0.0.1:{port}");
    let (code, mut pending_stream) = loop {
        if cancelled.load(Ordering::SeqCst) {
            return Err("Google authorization was cancelled.".into());
        }
        let remaining = timeout_at.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            return Err("Google authorization timed out. Try again.".into());
        }
        let accepted = tokio::select! {
            res = listener.accept() => res,
            _ = notify.notified() => return Err("Google authorization was cancelled.".into()),
            _ = tokio::time::sleep(remaining) => return Err("Google authorization timed out. Try again.".into()),
        };
        let (stream, _) = accepted.map_err(|_| "Google authorization couldn't complete. Try again.".to_string())?;
        let mut reader = BufReader::new(stream);
        let mut request_line = String::new();
        if reader.read_line(&mut request_line).await.is_err() {
            continue;
        }
        let mut host_header = String::new();
        loop {
            let mut line = String::new();
            match reader.read_line(&mut line).await {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        break;
                    }
                    if let Some((k, v)) = trimmed.split_once(':') {
                        if k.trim().eq_ignore_ascii_case("host") {
                            host_header = v.trim().to_string();
                        }
                    }
                }
            }
        }
        let mut stream = reader.into_inner();
        let parts: Vec<&str> = request_line.split_whitespace().collect();
        if parts.len() < 2
            || parts[0] != "GET"
            || host_header != expected_host
            || !parts[1].starts_with('/')
            || parts[1].starts_with("//")
        {
            write_http_response(&mut stream, 400, "Invalid authorization response. Return to OpenOnyx.").await;
            continue;
        }
        let Ok(parsed_url) = Url::parse(&format!("http://{expected_host}{}", parts[1])) else {
            write_http_response(&mut stream, 400, "Invalid authorization response. Return to OpenOnyx.").await;
            continue;
        };
        if parsed_url.path() != "/oauth/google-drive" {
            write_http_response(&mut stream, 400, "Invalid authorization response. Return to OpenOnyx.").await;
            continue;
        }
        let states: Vec<String> = parsed_url
            .query_pairs()
            .filter(|(k, _)| k == "state")
            .map(|(_, v)| v.into_owned())
            .collect();
        if states.len() != 1 || !constant_time_eq(states[0].as_bytes(), oauth_state.as_bytes()) {
            write_http_response(&mut stream, 400, "Invalid authorization response. Return to OpenOnyx.").await;
            continue;
        }
        let codes: Vec<String> = parsed_url
            .query_pairs()
            .filter(|(k, _)| k == "code")
            .map(|(_, v)| v.into_owned())
            .collect();
        let errors: Vec<String> = parsed_url
            .query_pairs()
            .filter(|(k, _)| k == "error")
            .map(|(_, v)| v.into_owned())
            .collect();
        if (!codes.is_empty() && !errors.is_empty()) || codes.len() > 1 || errors.len() > 1 {
            write_http_response(&mut stream, 400, "Invalid authorization response. Return to OpenOnyx.").await;
            continue;
        }
        if let Some(err) = errors.into_iter().next() {
            write_http_response(
                &mut stream,
                400,
                "Google Drive was not connected. Return to OpenOnyx to try again.",
            )
            .await;
            if err == "access_denied" {
                return Err("Google authorization was cancelled.".into());
            }
            return Err("Google authorization was not granted. Try again.".into());
        }
        let Some(code) = codes.into_iter().next() else {
            write_http_response(&mut stream, 400, "Invalid authorization response. Return to OpenOnyx.").await;
            continue;
        };
        if code.is_empty() || code.len() > 4096 || code.contains(['\r', '\n', '\0']) {
            write_http_response(
                &mut stream,
                400,
                "Google Drive was not connected. Return to OpenOnyx to try again.",
            )
            .await;
            return Err("Google authorization response was invalid. Try again.".into());
        }
        break (code, stream);
    };

    let exchange = state
        .token_request(&[
            ("code", &code),
            ("code_verifier", &verifier),
            ("grant_type", "authorization_code"),
            ("redirect_uri", &redirect_uri),
        ])
        .await;
    let tokens = match exchange {
        Ok(t) => t,
        Err(err) => {
            write_http_response(
                &mut pending_stream,
                400,
                "Google Drive was not connected. Return to OpenOnyx to try again.",
            )
            .await;
            return Err(err);
        }
    };

    if tokens.refresh_token.is_empty() {
        write_http_response(
            &mut pending_stream,
            400,
            "Google Drive was not connected. Return to OpenOnyx to try again.",
        )
        .await;
        return Err("Google did not grant offline access. Reconnect your account.".into());
    }

    let user_res = state
        .drive_get_raw(
            "about?fields=user(permissionId,emailAddress,displayName)",
            &tokens.access_token,
        )
        .await;
    let user_json: serde_json::Value = match user_res {
        Ok(r) if r.status().as_u16() == 401 => {
            write_http_response(
                &mut pending_stream,
                400,
                "Google Drive was not connected. Return to OpenOnyx to try again.",
            )
            .await;
            return Err("Google authorization expired. Reconnect to continue.".into());
        }
        Ok(r) => r
            .json()
            .await
            .map_err(|_| "Could not identify the connected Google account.".to_string())?,
        Err(err) => {
            write_http_response(
                &mut pending_stream,
                400,
                "Google Drive was not connected. Return to OpenOnyx to try again.",
            )
            .await;
            return Err(err);
        }
    };
    let user = user_json
        .get("user")
        .and_then(|v| v.as_object())
        .ok_or_else(|| "Could not identify the connected Google account.".to_string())?;
    let permission_id = user
        .get("permissionId")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Could not identify the connected Google account.".to_string())?;

    let account_id = format!(
        "drive-{}",
        &format!("{:x}", Sha256::digest(permission_id.as_bytes()))[..24]
    );
    let email: String = user
        .get("emailAddress")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .chars()
        .take(254)
        .collect();
    let name: String = user
        .get("displayName")
        .and_then(|v| v.as_str())
        .unwrap_or("Google account")
        .chars()
        .take(100)
        .collect();

    let credential = DriveCredential {
        id: account_id.clone(),
        email: email.clone(),
        name: name.clone(),
        needs_reconnect: None,
        refresh_token: tokens.refresh_token.clone(),
        client_id: state.config.client_id.clone(),
        broker_ticket: tokens.broker_ticket.clone(),
    };

    let _mutation = state.mutation_lock.lock().await;
    let mut inner = state.inner.lock().await;
    if cancelled.load(Ordering::SeqCst) || inner.generation != generation {
        write_http_response(
            &mut pending_stream,
            400,
            "Google Drive was not connected. Return to OpenOnyx to try again.",
        )
        .await;
        return Err("Google authorization was cancelled.".into());
    }
    let previous = inner.accounts.clone();
    let mut next_accounts: Vec<DriveCredential> = previous
        .iter()
        .filter(|a| a.id != credential.id)
        .cloned()
        .collect();
    next_accounts.push(credential);
    state.store.save(&next_accounts)?;
    if cancelled.load(Ordering::SeqCst) || inner.generation != generation {
        let _ = state.store.save(&previous);
        write_http_response(
            &mut pending_stream,
            400,
            "Google Drive was not connected. Return to OpenOnyx to try again.",
        )
        .await;
        return Err("Google authorization was cancelled.".into());
    }
    let epoch = state.next_epoch.fetch_add(1, Ordering::Relaxed);
    inner.account_epochs.insert(account_id.clone(), epoch);
    inner.accounts = next_accounts;
    inner.tokens.insert(account_id.clone(), tokens);
    inner.load_failed = false;
    drop(inner);

    write_http_response(
        &mut pending_stream,
        200,
        "OpenOnyx connected successfully. You can close this tab.",
    )
    .await;

    Ok(DriveAccount {
        id: account_id,
        email,
        name,
        needs_reconnect: None,
    })
}

async fn write_http_response(stream: &mut tokio::net::TcpStream, status: u16, body: &str) {
    let reason = if status == 200 { "OK" } else { "Bad Request" };
    let response = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'none'\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes()).await;
    let _ = stream.flush().await;
}

#[tauri::command]
pub async fn drive_cancel_connect(state: State<'_, GoogleDriveState>) -> Result<(), String> {
    state.cancel_connect().await;
    Ok(())
}

#[tauri::command]
pub async fn drive_disconnect(
    account_id: String,
    app: AppHandle,
    state: State<'_, GoogleDriveState>,
) -> Result<(), String> {
    if account_id.is_empty() || account_id.len() > 200 {
        return Err("Invalid Google Drive request.".into());
    }
    confirm_dialog(
        &app,
        "Disconnect Google Drive?",
        "Saved resources in your local notes remain available.",
    )
    .await
    .map_err(safe_drive_error)?;

    state.cancel_connect().await;
    let removed_refresh = {
        let _mutation = state.mutation_lock.lock().await;
        let mut inner = state.inner.lock().await;
        let found = inner
            .accounts
            .iter()
            .find(|a| a.id == account_id)
            .map(|a| a.refresh_token.clone())
            .unwrap_or_default();
        let next: Vec<DriveCredential> = inner
            .accounts
            .iter()
            .filter(|a| a.id != account_id)
            .cloned()
            .collect();
        state.store.save(&next).map_err(safe_drive_error)?;
        let epoch = state.next_epoch.fetch_add(1, Ordering::Relaxed);
        inner.account_epochs.insert(account_id.clone(), epoch);
        inner.accounts = next;
        inner.tokens.remove(&account_id);
        inner.connection_failed = false;
        inner.load_failed = false;
        found
    };
    state.emit_status(&app).await;

    if !removed_refresh.is_empty() {
        let http = state.http.clone();
        let inner_arc = state.inner.clone();
        {
            inner_arc.lock().await.active_revocations += 1;
        }
        tauri::async_runtime::spawn(async move {
            let _ = http
                .post("https://oauth2.googleapis.com/revoke")
                .form(&[("token", removed_refresh.as_str())])
                .timeout(Duration::from_secs(10))
                .send()
                .await;
            let mut inner = inner_arc.lock().await;
            inner.active_revocations = inner.active_revocations.saturating_sub(1);
        });
    }

    Ok(())
}

#[tauri::command]
pub async fn drive_search(
    account_id: String,
    query: String,
    kind: String,
    app: AppHandle,
    state: State<'_, GoogleDriveState>,
) -> Result<Vec<DriveFile>, String> {
    if account_id.is_empty()
        || account_id.len() > 200
        || query.len() > 500
        || !matches!(
            kind.as_str(),
            "everything" | "document" | "spreadsheet" | "presentation" | "pdf" | "folder" | "file"
        )
    {
        return Err("Invalid Google Drive request.".into());
    }
    let filter_label = if kind == "everything" {
        "Everything"
    } else {
        kind.as_str()
    };
    confirm_dialog(
        &app,
        "Search your Google Drive?",
        &format!("Google Drive will receive this search:\n\n{query}\n\nFilter: {filter_label}"),
    )
    .await
    .map_err(safe_drive_error)?;

    let q = drive_search_query(&query, &kind);
    let fields_param = format!("files({FILE_FIELDS})");
    let url_query = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs([
            ("q", q.as_str()),
            ("fields", fields_param.as_str()),
            ("pageSize", "30"),
            ("orderBy", "modifiedTime desc"),
            ("supportsAllDrives", "true"),
            ("includeItemsFromAllDrives", "true"),
        ])
        .finish();
    let data = state
        .authorized_json(&format!("files?{url_query}"), &account_id)
        .await
        .map_err(safe_drive_error)?;
    if !state
        .inner
        .lock()
        .await
        .accounts
        .iter()
        .any(|a| a.id == account_id)
    {
        return Err("Google Drive was disconnected.".into());
    }
    let files = data
        .get("files")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| normalize_drive_file(item, &account_id))
                .collect()
        })
        .unwrap_or_default();
    Ok(files)
}

#[tauri::command]
pub async fn drive_get_resource(
    account_id: String,
    file_id: String,
    app: AppHandle,
    state: State<'_, GoogleDriveState>,
) -> Result<DriveFile, String> {
    if account_id.is_empty() || account_id.len() > 200 || !valid_file_id(&file_id) {
        return Err("Invalid Google Drive request.".into());
    }
    confirm_dialog(
        &app,
        "Read a Google Drive resource?",
        &format!(
            "OpenOnyx will retrieve this file's metadata and, for Google Docs, a limited text preview.\n\nFile ID: {file_id}\n\nThe selected preview may be saved in your local note."
        ),
    )
    .await
    .map_err(safe_drive_error)?;

    let query = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs([("fields", FILE_FIELDS), ("supportsAllDrives", "true")])
        .finish();
    let raw = state
        .authorized_json(&format!("files/{file_id}?{query}"), &account_id)
        .await
        .map_err(safe_drive_error)?;
    let mut resource = normalize_drive_file(&raw, &account_id)
        .ok_or_else(|| "Resource unavailable. Your cached version is preserved.".to_string())?;

    if resource.mime_type == "application/vnd.google-apps.document" {
        if let Ok(mut res) = state
            .authorized_response(
                &format!("files/{file_id}/export?mimeType=text%2Fplain"),
                &account_id,
            )
            .await
        {
            let mut preview_bytes = Vec::new();
            while preview_bytes.len() < 4096 {
                match res.chunk().await {
                    Ok(Some(chunk)) => {
                        let remaining = 4096 - preview_bytes.len();
                        let take = remaining.min(chunk.len());
                        preview_bytes.extend_from_slice(&chunk[..take]);
                        if preview_bytes.len() >= 4096 {
                            break;
                        }
                    }
                    _ => break,
                }
            }
            let text = String::from_utf8_lossy(&preview_bytes)
                .chars()
                .take(4000)
                .collect::<String>();
            resource.preview = Some(text);
        }
    }

    if !state
        .inner
        .lock()
        .await
        .accounts
        .iter()
        .any(|a| a.id == account_id)
    {
        return Err("Google Drive was disconnected.".into());
    }
    Ok(resource)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rsa::PrivateKey;
    use rsa::traits::PublicKeyParts;

    #[test]
    fn broker_url_and_client_id_validation() {
        assert!(valid_client_id("123456-abc.apps.googleusercontent.com"));
        assert!(!valid_client_id("bad-client-id"));
        assert!(valid_google_token_broker_url(
            "https://my-project.supabase.co/functions/v1/google-drive-auth"
        ));
        assert!(!valid_google_token_broker_url(
            "http://my-project.supabase.co/functions/v1/google-drive-auth"
        ));
        assert!(!valid_google_token_broker_url(
            "https://evil.example.com/functions/v1/google-drive-auth"
        ));
    }

    #[test]
    fn drive_search_query_and_normalization() {
        assert_eq!(
            drive_search_query("a'b", "pdf"),
            "trashed = false and name contains 'a\\'b' and mimeType = 'application/pdf'"
        );
        let file = normalize_drive_file(
            &serde_json::json!({
                "id": "abc123_DEF",
                "name": "Roadmap",
                "mimeType": "application/vnd.google-apps.document",
                "modifiedTime": "2026-01-01T00:00:00Z",
                "size": "42",
                "owners": [{ "displayName": "Ada" }],
                "description": "Quarterly plan"
            }),
            "drive-0123456789abcdef01234567",
        )
        .unwrap();
        assert_eq!(file.kind, "document");
        assert_eq!(file.size, Some(42));
        assert_eq!(file.owner.as_deref(), Some("Ada"));
        assert_eq!(
            file.url,
            "https://docs.google.com/document/d/abc123_DEF/edit"
        );
    }

    #[test]
    fn hybrid_broker_encryption_round_trip() {
        use rsa::pkcs8::DecodePrivateKey;
        const TEST_PRIV_PEM: &str = "\
-----BEGIN PRIVATE KEY-----
MIIG/gIBADANBgkqhkiG9w0BAQEFAASCBugwggbkAgEAAoIBgQDOYdvQlfuURbKU
hM7R8x/QYL78tziy2cIIhnyMlrBvI8L+6KfemxS2zjnS63XorGv45tsXKlXK96tN
tbUfSn+iW0JEnR1XEPr56F896wBIcq+HUmwhjg0beLVcVuAHMo3n3TRMjySuVhvP
JwEuC9cur/WCVYVMJMd66RFvY2WnFoBTZeEeTxHFb1RtzHbB7Okvo9Szm82/2oVd
5+d8yv+cl9BThzYhA00ZJLN7X6+wx1P04VCIzCJOeM+hC4DOihDPlXPwjAAtwz5H
IEjalfq2JAD2OQeshIFY4J11C4XBrr5JceaH4pbLt4vaPPp/S/1C8GDke/roGv4g
uFHGQjVqQoaHZDcg+fyq47nvjClz49HsoSKUSmbL1DLGEonRfah3pg3Qg7Pm5rLk
67P0UAepGTViDgQlSjuY3QOHY5EAGi0BTDW/tUr5bOS3yGhqJq415+de5hh/0fS3
0lbI9FWcMyJ/I2uU9nKON/Ft6ZNX2sbj2jn4RTT/GlFVeCGMH40CAwEAAQKCAYAH
rQkVbXahcaQuNPBSS7YbtHV2BcSElmfKlGHugq5GO/DFNVcFBwSStgHdj+dfQ4Zy
h/ePGYJ+XY7QAZmec9Ficv14etV8BwQmpldggKyOhUF1CYI/Dz76jhdEu3BypBU2
EfqffFVzbH11S3CWS1dyA5ZghhjCl72ZmzCMUYiW2dXlBC2GyI8TJkxgFxI1rT+R
B4liMsHIyHJcZ0MrV4uBQf48FRPUz4AfFsfcJ1dr/kXnnje2Fs2R2Jl0Vm6wf98G
FsKPzCy8cnek96xo4mRU3hHk6x3YIsFc4XHW2Lvlz3RUCGaVV4bUhqT6cszT47/I
U4pQmYYxLWuQpnbugwy6Cohb7S/FBO/rGSHdVI9+QXaNcpMg/VQZSud+wNNVyPxx
yzSmgxf7PVIv1Tr1+MP9PwFNirpFTsqXXZBgwCWugqhJnuX6B3pUcF0YXjcw80B7
vBsP8PvUEwDWILdJ0qN/COn6AHxiB9oqfgih5/JfhUoDUsrhBblZsxDLAxS4mbEC
gcEA7By3i4/Ds6iuPB/ESfDPwQX8fNEAvwXglO6kTQ7tfFNuDxX9yDNEDXX48mJt
sj4H6umxU2hCygvPeuUiVTeaGG0fKo+3SjiC8+2+JP6GEEZvhPgFFx1PGkyUy57h
FZRZYdtwXpy3HLw++af/gffKw8TAg9n0HR0dPKzRooSTkhQFCxQSVzqcqnYQpyic
bzbeJfU5SESKZ2PXRSBPZd/FNQO95EbYLWNheVf0EzTwrmh+uD7CtV75QPbwqnyx
RuolAoHBAN/EE3RmNB1YQXApLPeyOIf0FbMd52S9pL36nWK9qKZ36xbw+xpPeCB1
MYmC7ft3wO2Z6rvkUm5x1A5FE7ee4Lto3sfzkP0sZenkmxEIiWohhtuzWN/MuOUm
R9c8CexztWc5G5xBJxR+Aij5ydnFaoc6P1o8RjixCplMAEn0oeIllHoBxv5AJNaw
gpfdVen7KZkaI3MZ8EnPU11sFzB3M8CSRf+wr+rU8xzw4ryUyIbtrvqHOiflndg+
8pfGlg9/SQKBwQCTuBu1OwqrWjs37n/16q1wC/i9dl1LJbguNWehtlcqU2AmHBIc
sMZAzbAkpSQQQfLeK7r/fdlbYyw5rSVfv1uvMIYxMJzx2I1FY1Z0+rCReh/HRwyY
O4QD5impgws7XwbUzF9vMgj192hG9a5Ld+XpuSzg0PmDRXXHQjAdx2g0GkZVegdH
f6oIk7kze5rzkZZGlTdzWT5mFPbXjrFeATP2SRMCwLf7HZQcQMS5R4PU+hdd2hYj
NvomhNhpMX4P6ekCgcATZ1pUhqRQQx3xjvCCTicOywCyto4hMzy86KWLMW0VemKd
a6oqnueI0QDJrtvaKYlGUUmEn4jyYNaFokHSc2mDdtWSuzFAcwAnZxZ3RKk91chu
9r9nMMZ7wHUMWf12TpZVbCNTymaMJV0klnyFcNQLA+cIeR+RvPBxWKDRyO/cv2t/
pPXPiFppb4bzilLv5kK2LwkR6xbmH59YA46DOmL3ePeu83BdybeHM/BFcBVvdd7t
hJpraULlxJeex66ti1kCgcEAuP2D75eTkvSPPwZWcpB8Vq9qRJ0VWD5wKrpSJ6X5
5/HNYSrTiY40kgbcCFa9fDqioSWMrDh1C1rf4nB25W9eL57iVNK/izWyMpK7Sslu
77koEs51axvE68nFktI+GbcPqtlf8P1mVkhT2LbaxKFqCdm+I8UogMrFEK/25MyZ
TZuDBfw+BR3KFwz5K4DmNBArETIIPIsmf0yREcLd3OW19+RMB7T6OB+sI8OxrUXS
hrJb6zk1YwltsTa+D3PQzWz0
-----END PRIVATE KEY-----";
        let mut rng = rand::thread_rng();
        let priv_key = PrivateKey::from_pkcs8_pem(TEST_PRIV_PEM).unwrap();
        let pub_key = PublicKey::from(&priv_key);
        let pub_json = serde_json::json!({
            "kty": "RSA",
            "n": URL_SAFE_NO_PAD.encode(pub_key.n().to_be_bytes_trimmed_vartime()),
            "e": URL_SAFE_NO_PAD.encode(pub_key.e().to_be_bytes_trimmed_vartime()),
        });
        let parsed = parse_broker_public_key(&pub_json).unwrap();
        let (env, aes_key) = encrypt_broker_request(&parsed, "grant_type=refresh_token").unwrap();
        let wrapped = decode_b64url_bounded(env.key.as_deref().unwrap(), 512).unwrap();
        let unwrapped = priv_key.oaep_decrypt::<rsa::sha2::Sha256>(&wrapped).unwrap();
        assert_eq!(unwrapped.as_slice(), &aes_key);

        let iv = decode_b64url_bounded(&env.iv, 12).unwrap();
        let ct = decode_b64url_bounded(&env.ciphertext, 65536).unwrap();
        let cipher = Aes256Gcm::new_from_slice(&aes_key).unwrap();
        let opened = cipher
            .decrypt(
                Nonce::from_slice(&iv),
                Payload {
                    msg: &ct,
                    aad: REQUEST_AAD,
                },
            )
            .unwrap();
        let decoded: serde_json::Value = serde_json::from_slice(&opened).unwrap();
        assert_eq!(decoded["payload"], "grant_type=refresh_token");

        let mut resp_iv = [0u8; 12];
        rng.fill_bytes(&mut resp_iv);
        let resp_ct = cipher
            .encrypt(
                Nonce::from_slice(&resp_iv),
                Payload {
                    msg: br#"{"access_token":"ok"}"#,
                    aad: RESPONSE_AAD,
                },
            )
            .unwrap();
        let resp_json = decrypt_broker_response(
            &aes_key,
            &serde_json::json!({
                "version": 1,
                "iv": URL_SAFE_NO_PAD.encode(resp_iv),
                "ciphertext": URL_SAFE_NO_PAD.encode(resp_ct),
            }),
        )
        .unwrap();
        assert_eq!(resp_json["access_token"], "ok");
    }

    #[test]
    fn pdf_and_preview_caches_enforce_bounds_and_validation() {
        let dir = std::env::temp_dir().join(format!("openonyx-drive-cache-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let pdf_cache = GoogleDrivePdfCache::new(dir.join("pdf"));
        let account = "drive-0123456789abcdef01234567";
        assert!(pdf_cache.write(account, "file1", b"not-a-pdf").is_err());
        pdf_cache.write(account, "file1", b"%PDF-1.4\nbody").unwrap();
        assert_eq!(
            pdf_cache.read(account, "file1").unwrap().unwrap(),
            b"%PDF-1.4\nbody"
        );
        assert!(pdf_cache.read("bad-account", "file1").is_err());

        let file_cache = GoogleDriveFileCache::new(dir.join("preview"));
        let preview = CachedDrivePreview {
            bytes: b"docx-bytes".to_vec(),
            mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                .into(),
            cached_at: "2026-01-01T00:00:00.000Z".into(),
        };
        file_cache.write(account, "file2", &preview).unwrap();
        let loaded = file_cache.read(account, "file2").unwrap().unwrap();
        assert_eq!(loaded.bytes, b"docx-bytes");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
