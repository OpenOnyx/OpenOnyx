use reqwest::{
    Client,
    header::{ACCEPT, CONTENT_TYPE, HeaderMap, HeaderName, HeaderValue},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    process::Stdio,
    str::FromStr,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, Command},
    sync::{Mutex, oneshot},
};
use url::Url;

pub const MCP_CONFIGURATION_FILE: &str = "mcp-servers.json";
pub const MCP_ACTIVITY_FILE: &str = "mcp-activity.json";
pub const BUNDLED_MCP_COMMAND: &str = "__openonyx_bundled_mcp__";
const MAX_DIAGNOSTICS: usize = 20;
const MAX_ACTIVITY_ITEMS: usize = 100;
const OPERATION_TIMEOUT: Duration = Duration::from_secs(30);

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum McpEnvironmentValue {
    Value {
        value: String,
    },
    Secret {
        #[serde(rename = "secretId")]
        secret_id: String,
    },
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "transport")]
pub enum McpTransportConfig {
    #[serde(rename = "stdio")]
    Stdio {
        command: String,
        args: Vec<String>,
        env: HashMap<String, McpEnvironmentValue>,
    },
    #[serde(rename = "streamable-http")]
    StreamableHttp {
        url: String,
        headers: HashMap<String, McpEnvironmentValue>,
    },
    #[serde(rename = "sse")]
    Sse {
        url: String,
        headers: HashMap<String, McpEnvironmentValue>,
    },
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConfig {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub trusted: bool,
    pub enabled_tools: Vec<String>,
    pub favorite_tools: Vec<String>,
    pub transport: McpTransportConfig,
    pub created_at: u64,
    pub updated_at: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpDiagnostic {
    pub operation: String,
    pub message: String,
    pub timestamp: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerRuntimeState {
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_connected_at: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<McpDiagnostic>,
    pub diagnostics: Vec<McpDiagnostic>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpTool {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub input_schema: serde_json::Value,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpEnabledTool {
    pub server_id: String,
    pub server_name: String,
    pub server_status: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub input_schema: serde_json::Value,
    pub enabled: bool,
    pub favorite: bool,
    pub requires_confirmation: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpToolActivity {
    pub id: String,
    pub timestamp: u64,
    pub server_id: String,
    pub server_name: String,
    pub tool_name: String,
    pub tool_title: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input_summary: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerSnapshot {
    pub config: McpServerConfig,
    pub runtime: McpServerRuntimeState,
    pub tools: Vec<McpTool>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct McpConfiguration {
    pub servers: HashMap<String, McpServerConfig>,
}

fn valid_server_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 64
        && (bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit())
        && bytes.iter().all(|b| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'_' | b'-')
        })
}

fn valid_env_key(key: &str) -> bool {
    let bytes = key.as_bytes();
    !bytes.is_empty()
        && (bytes[0].is_ascii_alphabetic() || bytes[0] == b'_')
        && bytes
            .iter()
            .all(|b| b.is_ascii_alphanumeric() || *b == b'_')
}

fn valid_header_name(name: &str) -> bool {
    !name.is_empty()
        && name.bytes().all(|b| {
            b.is_ascii_alphanumeric()
                || matches!(
                    b,
                    b'!' | b'#'
                        | b'$'
                        | b'%'
                        | b'&'
                        | b'\''
                        | b'*'
                        | b'+'
                        | b'-'
                        | b'.'
                        | b'^'
                        | b'_'
                        | b'`'
                        | b'|'
                        | b'~'
                )
        })
}

pub fn validate_server_config(config: &McpServerConfig) -> Result<(), String> {
    let mut issues = Vec::new();
    if !valid_server_id(&config.id) {
        issues.push(
            "server.id: must be 1-64 lowercase letters, numbers, dots, underscores, or hyphens"
                .to_string(),
        );
    }
    if config.name.trim().is_empty() || config.name.len() > 100 {
        issues.push(
            "server.name: must be a non-empty string of at most 100 characters".to_string(),
        );
    }
    let mut seen_enabled = HashSet::new();
    for t in &config.enabled_tools {
        if !seen_enabled.insert(t) {
            issues.push("server.enabledTools: must not contain duplicate values".to_string());
            break;
        }
    }
    let mut seen_fav = HashSet::new();
    for t in &config.favorite_tools {
        if !seen_fav.insert(t) {
            issues.push("server.favoriteTools: must not contain duplicate values".to_string());
            break;
        }
    }
    match &config.transport {
        McpTransportConfig::Stdio { command, env, .. } => {
            if command.trim().is_empty() {
                issues.push("server.transport.command: must be a non-empty string".to_string());
            }
            for (k, v) in env {
                if !valid_env_key(k) {
                    issues.push(format!("server.transport.env.{k}: has an invalid name"));
                }
                if let McpEnvironmentValue::Secret { secret_id } = v {
                    if secret_id.trim().is_empty() {
                        issues.push(format!(
                            "server.transport.env.{k}.secretId: must be a non-empty string"
                        ));
                    }
                }
            }
        }
        McpTransportConfig::StreamableHttp { url, headers }
        | McpTransportConfig::Sse { url, headers } => {
            if url.trim().is_empty() {
                issues.push("server.transport.url: must be a non-empty string".to_string());
            } else if let Ok(parsed) = Url::parse(url) {
                if !matches!(parsed.scheme(), "http" | "https") {
                    issues.push("server.transport.url: must use http or https".to_string());
                }
            } else {
                issues.push("server.transport.url: must be a valid URL".to_string());
            }
            for (k, v) in headers {
                if !valid_header_name(k) {
                    issues.push(format!("server.transport.headers.{k}: has an invalid name"));
                }
                if let McpEnvironmentValue::Secret { secret_id } = v {
                    if secret_id.trim().is_empty() {
                        issues.push(format!(
                            "server.transport.headers.{k}.secretId: must be a non-empty string"
                        ));
                    }
                }
            }
        }
    }
    if issues.is_empty() {
        Ok(())
    } else {
        Err(issues.join("; "))
    }
}

fn bundled_provider_for_script(script: &str) -> Option<&'static str> {
    match script {
        "mcp-github-server.mjs" => Some("github"),
        "mcp-dev-filesystem-server.mjs" => Some("filesystem"),
        "mcp-dev-echo-server.mjs" => Some("local-test"),
        _ => None,
    }
}

fn migrate_configuration(raw: serde_json::Value) -> serde_json::Value {
    let Some(mut root) = raw.as_object().cloned() else {
        return raw;
    };
    let Some(servers_obj) = root.get("servers").and_then(|v| v.as_object()) else {
        return raw;
    };
    let now = now_ms();
    let mut next_servers = serde_json::Map::new();
    for (server_id, entry) in servers_obj {
        let Some(mut server) = entry.as_object().cloned() else {
            next_servers.insert(server_id.clone(), entry.clone());
            continue;
        };
        if !server.get("id").is_some_and(|v| v.is_string()) {
            server.insert("id".into(), serde_json::Value::String(server_id.clone()));
        }
        for flag in ["enabled", "trusted"] {
            if !server.get(flag).is_some_and(|v| v.is_boolean()) {
                server.insert(flag.into(), serde_json::Value::Bool(false));
            }
        }
        for list in ["enabledTools", "favoriteTools"] {
            let clean: Vec<serde_json::Value> = server
                .get(list)
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(|s| serde_json::Value::String(s.to_string())))
                        .collect()
                })
                .unwrap_or_default();
            server.insert(list.into(), serde_json::Value::Array(clean));
        }
        for ts in ["createdAt", "updatedAt"] {
            if !server.get(ts).is_some_and(|v| v.is_u64()) {
                server.insert(ts.into(), serde_json::json!(now));
            }
        }
        if let Some(transport) = server.get_mut("transport").and_then(|v| v.as_object_mut()) {
            if transport.get("transport").and_then(|v| v.as_str()) == Some("stdio") {
                let cmd = transport
                    .get("command")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                if cmd != BUNDLED_MCP_COMMAND {
                    let exe = cmd.replace('\\', "/").rsplit('/').next().unwrap_or("").to_ascii_lowercase();
                    if exe == "node" || exe == "node.exe" {
                        if let Some(args) = transport.get("args").and_then(|v| v.as_array()).cloned() {
                            if let Some(first) = args.first().and_then(|v| v.as_str()) {
                                let norm = first.replace('\\', "/");
                                let norm = norm.strip_prefix("./").unwrap_or(&norm);
                                if let Some(script_name) = norm.strip_prefix("scripts/") {
                                    if !script_name.contains('/') {
                                        if let Some(provider) = bundled_provider_for_script(script_name) {
                                            let mut new_args =
                                                vec![serde_json::Value::String(provider.to_string())];
                                            new_args.extend(args.into_iter().skip(1));
                                            transport.insert(
                                                "command".into(),
                                                serde_json::Value::String(BUNDLED_MCP_COMMAND.into()),
                                            );
                                            transport.insert(
                                                "args".into(),
                                                serde_json::Value::Array(new_args),
                                            );
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        next_servers.insert(server_id.clone(), serde_json::Value::Object(server));
    }
    root.insert("servers".into(), serde_json::Value::Object(next_servers));
    serde_json::Value::Object(root)
}

fn sanitize_message(input: &str) -> String {
    let mut out = String::with_capacity(input.len().min(500));
    let mut rest = input;
    // Redact Bearer tokens case-insensitively and key/token/secret/password= pairs.
    while !rest.is_empty() {
        let lower = rest.to_ascii_lowercase();
        if let Some(pos) = lower.find("bearer ") {
            out.push_str(&rest[..pos]);
            out.push_str("Bearer [redacted]");
            let after = &rest[pos + 7..];
            let end = after
                .find(|c: char| c.is_whitespace())
                .unwrap_or(after.len());
            rest = &after[end..];
        } else {
            out.push_str(rest);
            break;
        }
    }
    let redacted_tokens: Vec<String> = out
        .split_whitespace()
        .map(|word| {
            let lower = word.to_ascii_lowercase();
            for kw in ["key=", "token=", "secret=", "password="] {
                if let Some(idx) = lower.find(kw) {
                    let prefix = &word[..idx + kw.len()];
                    return format!("{prefix}[redacted]");
                }
            }
            word.to_string()
        })
        .collect();
    redacted_tokens.join(" ").chars().take(500).collect()
}

fn humanize_name(value: &str) -> String {
    let mut out = String::new();
    let chars: Vec<char> = value.chars().collect();
    for (i, &c) in chars.iter().enumerate() {
        if c == '_' || c == '-' {
            out.push(' ');
        } else if i > 0
            && c.is_uppercase()
            && (chars[i - 1].is_lowercase() || chars[i - 1].is_ascii_digit())
        {
            out.push(' ');
            out.push(c);
        } else {
            out.push(c);
        }
    }
    let collapsed = out.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut result_chars = collapsed.chars();
    match result_chars.next() {
        Some(first) => format!("{}{}", first.to_uppercase(), result_chars.as_str()),
        None => value.to_string(),
    }
}

fn summarize_result(result: &serde_json::Value) -> String {
    if let Some(s) = result.as_str() {
        return sanitize_message(s).chars().take(300).collect();
    }
    if let Some(arr) = result.get("content").and_then(|v| v.as_array()) {
        let joined = arr
            .iter()
            .filter_map(|item| {
                if item.get("type").and_then(|v| v.as_str()) == Some("text") {
                    item.get("text").and_then(|v| v.as_str())
                } else {
                    None
                }
            })
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
        let trimmed = joined.trim();
        if !trimmed.is_empty() {
            return sanitize_message(trimmed).chars().take(300).collect();
        }
    }
    sanitize_message(&result.to_string())
        .chars()
        .take(300)
        .collect()
}

fn format_args_for_confirmation(args: &serde_json::Map<String, serde_json::Value>) -> String {
    if args.is_empty() {
        return "No arguments".into();
    }
    args.iter()
        .map(|(k, v)| {
            let formatted = match v {
                serde_json::Value::String(s) => s.clone(),
                serde_json::Value::Number(n) => n.to_string(),
                serde_json::Value::Bool(b) => b.to_string(),
                other => other.to_string(),
            };
            format!("{}\n{}", humanize_name(k), formatted)
        })
        .collect::<Vec<_>>()
        .join("\n\n")
}

fn format_args_for_activity(
    args: &serde_json::Map<String, serde_json::Value>,
) -> Option<String> {
    if args.is_empty() {
        return None;
    }
    let text = args
        .iter()
        .take(6)
        .map(|(k, v)| {
            let label = humanize_name(k);
            match v {
                serde_json::Value::String(s) => format!("{label}: {s}"),
                serde_json::Value::Number(n) => format!("{label}: {n}"),
                serde_json::Value::Bool(b) => format!("{label}: {b}"),
                serde_json::Value::Array(arr) => format!("{label}: {} values", arr.len()),
                _ => format!("{label}: object"),
            }
        })
        .collect::<Vec<_>>()
        .join("\n");
    Some(sanitize_message(&text).chars().take(300).collect())
}

// ── Native Bundled MCP Providers ─────────────────────────────────────────────

enum BundledProvider {
    Echo,
    Filesystem { allowed_root: PathBuf },
    GitHub { token: Option<String>, http: Client },
}

impl BundledProvider {
    fn from_args(provider: &str, args: &[String], env: &HashMap<String, String>) -> Result<Self, String> {
        match provider {
            "local-test" => Ok(Self::Echo),
            "filesystem" => {
                let mut root_arg: Option<String> = None;
                for i in 0..args.len() {
                    if args[i] == "--root" {
                        root_arg = args.get(i + 1).cloned();
                        break;
                    }
                }
                let raw = root_arg
                    .or_else(|| env.get("OPENONYX_MCP_ALLOWED_ROOT").cloned())
                    .or_else(|| std::env::var("OPENONYX_MCP_ALLOWED_ROOT").ok())
                    .ok_or_else(|| {
                        "Set OPENONYX_MCP_ALLOWED_ROOT or pass --root to an explicit test directory.".to_string()
                    })?;
                let canonical = PathBuf::from(raw)
                    .canonicalize()
                    .map_err(|e| format!("Invalid filesystem MCP root: {e}"))?;
                Ok(Self::Filesystem {
                    allowed_root: canonical,
                })
            }
            "github" => {
                let mut token_file: Option<String> = None;
                for i in 0..args.len() {
                    if args[i] == "--token-file" {
                        token_file = args.get(i + 1).cloned();
                        break;
                    }
                }
                let token = env
                    .get("GITHUB_TOKEN")
                    .or_else(|| env.get("GH_TOKEN"))
                    .cloned()
                    .or_else(|| std::env::var("GITHUB_TOKEN").ok())
                    .or_else(|| std::env::var("GH_TOKEN").ok())
                    .or_else(|| {
                        token_file.and_then(|path| {
                            std::fs::read_to_string(path)
                                .ok()
                                .map(|s| s.trim().to_string())
                        })
                    })
                    .filter(|s| !s.is_empty());
                let http = Client::builder()
                    .timeout(Duration::from_secs(25))
                    .build()
                    .map_err(|e| e.to_string())?;
                Ok(Self::GitHub { token, http })
            }
            _ => Err(format!("Unknown bundled MCP provider: {provider}")),
        }
    }

    fn tools(&self) -> Vec<McpTool> {
        match self {
            Self::Echo => vec![McpTool {
                name: "echo".into(),
                description: Some("Returns the supplied message for local MCP testing.".into()),
                input_schema: serde_json::json!({
                    "type": "object",
                    "properties": { "message": { "type": "string" } },
                    "required": ["message"]
                }),
            }],
            Self::Filesystem { .. } => vec![
                McpTool {
                    name: "search_files".into(),
                    description: Some("Search files in the approved development directory.".into()),
                    input_schema: serde_json::json!({
                        "type": "object",
                        "properties": { "query": { "type": "string", "description": "Text to search for." } },
                        "required": ["query"]
                    }),
                },
                McpTool {
                    name: "list_directory".into(),
                    description: Some("List entries in the approved development directory.".into()),
                    input_schema: serde_json::json!({
                        "type": "object",
                        "properties": { "path": { "type": "string", "description": "Directory path relative to the approved root." } }
                    }),
                },
            ],
            Self::GitHub { .. } => vec![
                McpTool {
                    name: "search_repositories".into(),
                    description: Some("Search public GitHub repositories.".into()),
                    input_schema: serde_json::json!({
                        "type": "object",
                        "properties": {
                            "query": { "type": "string", "description": "GitHub repository search query." },
                            "limit": { "type": "integer", "description": "Maximum repositories to return. Default 5, max 20." }
                        },
                        "required": ["query"]
                    }),
                },
                McpTool {
                    name: "search_issues".into(),
                    description: Some("Search GitHub issues and pull requests in a repository.".into()),
                    input_schema: serde_json::json!({
                        "type": "object",
                        "properties": {
                            "repository": { "type": "string", "description": "Repository in owner/name format." },
                            "query": { "type": "string", "description": "Issue or pull request search query." },
                            "state": { "type": "string", "enum": ["open", "closed", "all"], "description": "Issue state filter." },
                            "limit": { "type": "integer", "description": "Maximum results to return. Default 10, max 25." }
                        },
                        "required": ["query"]
                    }),
                },
                McpTool {
                    name: "get_issue".into(),
                    description: Some("Get details for a GitHub issue or pull request by number.".into()),
                    input_schema: serde_json::json!({
                        "type": "object",
                        "properties": {
                            "repository": { "type": "string", "description": "Repository in owner/name format." },
                            "number": { "type": "integer", "description": "Issue or pull request number." }
                        },
                        "required": ["repository", "number"]
                    }),
                },
                McpTool {
                    name: "list_pull_requests".into(),
                    description: Some("List pull requests in a GitHub repository.".into()),
                    input_schema: serde_json::json!({
                        "type": "object",
                        "properties": {
                            "repository": { "type": "string", "description": "Repository in owner/name format." },
                            "state": { "type": "string", "enum": ["open", "closed", "all"], "description": "Pull request state filter." },
                            "limit": { "type": "integer", "description": "Maximum pull requests to return. Default 10, max 25." }
                        },
                        "required": ["repository"]
                    }),
                },
                McpTool {
                    name: "create_issue".into(),
                    description: Some("Create a GitHub issue. Requires GITHUB_TOKEN, GH_TOKEN, or --token-file in the MCP server environment.".into()),
                    input_schema: serde_json::json!({
                        "type": "object",
                        "properties": {
                            "repository": { "type": "string", "description": "Repository in owner/name format." },
                            "title": { "type": "string", "description": "Issue title." },
                            "body": { "type": "string", "description": "Issue body." },
                            "labels": { "type": "array", "items": { "type": "string" }, "description": "Labels to apply." }
                        },
                        "required": ["repository", "title"]
                    }),
                },
            ],
        }
    }

    async fn call_tool(
        &self,
        name: &str,
        args: &serde_json::Map<String, serde_json::Value>,
    ) -> Result<serde_json::Value, String> {
        match self {
            Self::Echo => {
                if name != "echo" {
                    return Err(format!("Unknown tool: {name}"));
                }
                let msg = args
                    .get("message")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                Ok(serde_json::json!({
                    "content": [{ "type": "text", "text": format!("Echo: {msg}") }]
                }))
            }
            Self::Filesystem { allowed_root } => match name {
                "search_files" => {
                    let query = args
                        .get("query")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_ascii_lowercase();
                    if query.is_empty() {
                        return Err("query is required".into());
                    }
                    let root = allowed_root.clone();
                    let text = tauri::async_runtime::spawn_blocking(move || {
                        let mut results = Vec::new();
                        walk_files(&root, &root, &query, &mut results);
                        if results.is_empty() {
                            "No matches".to_string()
                        } else {
                            results.join("\n")
                        }
                    })
                    .await
                    .map_err(|e| e.to_string())?;
                    Ok(serde_json::json!({
                        "content": [{ "type": "text", "text": text }]
                    }))
                }
                "list_directory" => {
                    let rel = args.get("path").and_then(|v| v.as_str()).unwrap_or(".");
                    let root = allowed_root.clone();
                    let rel = rel.to_string();
                    let text = tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
                        let target = root.join(&rel).canonicalize().map_err(|e| e.to_string())?;
                        if !target.starts_with(&root) {
                            return Err("Path is outside the allowed root".into());
                        }
                        let mut lines = Vec::new();
                        for entry in std::fs::read_dir(&target).map_err(|e| e.to_string())?.take(100) {
                            let entry = entry.map_err(|e| e.to_string())?;
                            let kind = if entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                                "dir "
                            } else {
                                "file"
                            };
                            lines.push(format!("{kind} {}", entry.file_name().to_string_lossy()));
                        }
                        Ok(if lines.is_empty() {
                            "Empty directory".into()
                        } else {
                            lines.join("\n")
                        })
                    })
                    .await
                    .map_err(|e| e.to_string())??;
                    Ok(serde_json::json!({
                        "content": [{ "type": "text", "text": text }]
                    }))
                }
                _ => Err(format!("Unknown tool: {name}")),
            },
            Self::GitHub { token, http } => {
                github_call_tool(http, token.as_deref(), name, args).await
            }
        }
    }
}

fn walk_files(dir: &Path, root: &Path, query: &str, results: &mut Vec<String>) {
    if results.len() >= 25 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if results.len() >= 25 {
            break;
        }
        let abs = entry.path();
        let Ok(real) = abs.canonicalize() else {
            continue;
        };
        if !real.starts_with(root) {
            continue;
        }
        if real.is_dir() {
            walk_files(&real, root, query, results);
            continue;
        }
        let file_name = entry.file_name().to_string_lossy().into_owned();
        let rel = real
            .strip_prefix(root)
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_else(|_| ".".into());
        let name_matches = file_name.to_ascii_lowercase().contains(query);
        let mut preview = String::new();
        let mut content_matches = false;
        if let Ok(content) = std::fs::read_to_string(&real) {
            if let Some(byte_idx) = content.to_ascii_lowercase().find(query) {
                content_matches = true;
                let char_start = content[..byte_idx].chars().count().saturating_sub(40);
                preview = content
                    .chars()
                    .skip(char_start)
                    .take(160)
                    .collect::<String>()
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ");
            }
        }
        if name_matches || content_matches {
            if preview.is_empty() {
                results.push(rel);
            } else {
                results.push(format!("{rel} - {preview}"));
            }
        }
    }
}

fn valid_github_repo(value: &str) -> Result<&str, String> {
    let repo = value.trim();
    if repo.is_empty() {
        return Err("repository is required".into());
    }
    let Some((owner, name)) = repo.split_once('/') else {
        return Err("repository must use owner/name format".into());
    };
    let valid_part = |s: &str| {
        !s.is_empty()
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
    };
    if !valid_part(owner) || !valid_part(name) {
        return Err("repository must use owner/name format".into());
    }
    Ok(repo)
}

async fn github_fetch(
    http: &Client,
    token: Option<&str>,
    path: &str,
    post_body: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let url = format!("https://api.github.com{path}");
    let mut req = if let Some(body) = post_body {
        http.post(url).json(&body)
    } else {
        http.get(url)
    };
    req = req
        .header(ACCEPT, "application/vnd.github+json")
        .header(reqwest::header::USER_AGENT, "OpenOnyx-MCP-GitHub")
        .header("X-GitHub-Api-Version", "2022-11-28");
    if let Some(tok) = token {
        req = req.bearer_auth(tok);
    }
    let res = req.send().await.map_err(|e| e.to_string())?;
    let status = res.status();
    let text = res.text().await.map_err(|e| e.to_string())?;
    let data: serde_json::Value = if text.is_empty() {
        serde_json::Value::Null
    } else {
        serde_json::from_str(&text).map_err(|e| e.to_string())?
    };
    if !status.is_success() {
        let msg = data
            .get("message")
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .unwrap_or_else(|| format!("GitHub API request failed with {}", status.as_u16()));
        return Err(msg);
    }
    Ok(data)
}

fn github_structured(text: String, items: &[serde_json::Value]) -> serde_json::Value {
    let mapped: Vec<serde_json::Value> = items
        .iter()
        .map(|item| {
            let body = item
                .get("body")
                .and_then(|v| v.as_str())
                .map(|s| s.chars().take(12000).collect::<String>());
            let labels = item.get("labels").and_then(|v| v.as_array()).map(|arr| {
                arr.iter()
                    .map(|l| serde_json::json!({ "name": l.get("name") }))
                    .collect::<Vec<_>>()
            });
            serde_json::json!({
                "html_url": item.get("html_url"),
                "full_name": item.get("full_name"),
                "title": item.get("title"),
                "description": item.get("description"),
                "body": body,
                "state": item.get("state"),
                "number": item.get("number"),
                "comments": item.get("comments"),
                "labels": labels,
                "updated_at": item.get("updated_at"),
                "discussion": item.get("discussion"),
            })
        })
        .collect();
    serde_json::json!({
        "content": [{ "type": "text", "text": text }],
        "structuredContent": { "items": mapped }
    })
}

async fn github_call_tool(
    http: &Client,
    token: Option<&str>,
    name: &str,
    args: &serde_json::Map<String, serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let req_str = |k: &str| -> Result<String, String> {
        let val = args
            .get(k)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| format!("{k} is required"))?;
        Ok(val.to_string())
    };
    let limit_val = |k: &str, def: i64, max: i64| -> i64 {
        args.get(k)
            .and_then(|v| v.as_i64())
            .unwrap_or(def)
            .clamp(1, max)
    };
    let state_val = |k: &str| -> &'static str {
        match args.get(k).and_then(|v| v.as_str()) {
            Some("open") => "open",
            Some("closed") => "closed",
            Some("all") => "all",
            _ => "open",
        }
    };

    match name {
        "search_repositories" => {
            let query: String = url::form_urlencoded::byte_serialize(req_str("query")?.as_bytes()).collect();
            let limit = limit_val("limit", 5, 20);
            let data = github_fetch(
                http,
                token,
                &format!("/search/repositories?q={query}&per_page={limit}"),
                None,
            )
            .await?;
            let items = data
                .get("items")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let text = if items.is_empty() {
                "No repositories found.".into()
            } else {
                items
                    .iter()
                    .map(|r| {
                        let full = r.get("full_name").and_then(|v| v.as_str()).unwrap_or("");
                        let desc = r
                            .get("description")
                            .and_then(|v| v.as_str())
                            .map(|d| format!(" - {d}"))
                            .unwrap_or_default();
                        let url = r.get("html_url").and_then(|v| v.as_str()).unwrap_or("");
                        format!("{full}{desc}\n{url}")
                    })
                    .collect::<Vec<_>>()
                    .join("\n\n")
            };
            Ok(github_structured(text, &items))
        }
        "search_issues" => {
            let repo = match args.get("repository").and_then(|v| v.as_str()) {
                Some(r) if !r.trim().is_empty() => format!("repo:{} ", valid_github_repo(r)?),
                _ => String::new(),
            };
            let query = req_str("query")?;
            let state = state_val("state");
            let state_part = if state == "all" {
                String::new()
            } else {
                format!(" state:{state}")
            };
            let limit = limit_val("limit", 10, 25);
            let q: String = url::form_urlencoded::byte_serialize(format!("{repo}{query}{state_part}").as_bytes()).collect();
            let data = github_fetch(
                http,
                token,
                &format!("/search/issues?q={q}&per_page={limit}"),
                None,
            )
            .await?;
            let items = data
                .get("items")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let text = if items.is_empty() {
                "No issues or pull requests found.".into()
            } else {
                items
                    .iter()
                    .map(|i| {
                        let kind = if i.get("pull_request").is_some() {
                            "PR"
                        } else {
                            "Issue"
                        };
                        let num = i.get("number").and_then(|v| v.as_u64()).unwrap_or(0);
                        let title = i.get("title").and_then(|v| v.as_str()).unwrap_or("");
                        let st = i.get("state").and_then(|v| v.as_str()).unwrap_or("");
                        let url = i.get("html_url").and_then(|v| v.as_str()).unwrap_or("");
                        format!("{kind} #{num} {title}\nState: {st}\nURL: {url}")
                    })
                    .collect::<Vec<_>>()
                    .join("\n\n")
            };
            Ok(github_structured(text, &items))
        }
        "get_issue" => {
            let repo = valid_github_repo(args.get("repository").and_then(|v| v.as_str()).unwrap_or(""))?;
            let number = args
                .get("number")
                .and_then(|v| v.as_i64())
                .filter(|n| *n >= 1)
                .ok_or_else(|| "number must be a positive integer".to_string())?;
            let mut issue = github_fetch(
                http,
                token,
                &format!("/repos/{repo}/issues/{number}"),
                None,
            )
            .await?;
            if issue.get("comments").and_then(|v| v.as_u64()).unwrap_or(0) > 0 {
                if let Ok(comments) = github_fetch(
                    http,
                    token,
                    &format!("/repos/{repo}/issues/{number}/comments?per_page=10"),
                    None,
                )
                .await
                {
                    if let Some(arr) = comments.as_array() {
                        let discussion: Vec<serde_json::Value> = arr
                            .iter()
                            .map(|c| {
                                let author = c
                                    .get("user")
                                    .and_then(|u| u.get("login"))
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("GitHub user");
                                let body: String = c
                                    .get("body")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("")
                                    .chars()
                                    .take(2000)
                                    .collect();
                                serde_json::json!({ "author": author, "body": body })
                            })
                            .collect();
                        if let Some(obj) = issue.as_object_mut() {
                            obj.insert("discussion".into(), serde_json::Value::Array(discussion));
                        }
                    }
                }
            }
            let kind = if issue.get("pull_request").is_some() {
                "PR"
            } else {
                "Issue"
            };
            let title = issue.get("title").and_then(|v| v.as_str()).unwrap_or("");
            let st = issue.get("state").and_then(|v| v.as_str()).unwrap_or("");
            let url = issue.get("html_url").and_then(|v| v.as_str()).unwrap_or("");
            let body_snippet: String = issue
                .get("body")
                .and_then(|v| v.as_str())
                .map(|b| format!("\n\n{}", b.chars().take(2000).collect::<String>()))
                .unwrap_or_default();
            let text = format!("{kind} #{number} {title}\nState: {st}\nURL: {url}{body_snippet}");
            Ok(github_structured(text, &[issue]))
        }
        "list_pull_requests" => {
            let repo = valid_github_repo(args.get("repository").and_then(|v| v.as_str()).unwrap_or(""))?;
            let state = state_val("state");
            let limit = limit_val("limit", 10, 25);
            let data = github_fetch(
                http,
                token,
                &format!("/repos/{repo}/pulls?state={state}&per_page={limit}"),
                None,
            )
            .await?;
            let items = data.as_array().cloned().unwrap_or_default();
            let text = if items.is_empty() {
                "No pull requests found.".into()
            } else {
                items
                    .iter()
                    .map(|p| {
                        let num = p.get("number").and_then(|v| v.as_u64()).unwrap_or(0);
                        let title = p.get("title").and_then(|v| v.as_str()).unwrap_or("");
                        let st = p.get("state").and_then(|v| v.as_str()).unwrap_or("");
                        let url = p.get("html_url").and_then(|v| v.as_str()).unwrap_or("");
                        format!("PR #{num} {title}\nState: {st}\nURL: {url}")
                    })
                    .collect::<Vec<_>>()
                    .join("\n\n")
            };
            Ok(github_structured(text, &items))
        }
        "create_issue" => {
            if token.is_none() {
                return Err(
                    "GITHUB_TOKEN, GH_TOKEN, or --token-file is required to create issues".into(),
                );
            }
            let repo = valid_github_repo(args.get("repository").and_then(|v| v.as_str()).unwrap_or(""))?;
            let title = req_str("title")?;
            let body = args.get("body").and_then(|v| v.as_str()).unwrap_or("");
            let labels = args.get("labels").and_then(|v| v.as_array()).map(|arr| {
                arr.iter()
                    .filter_map(|l| l.as_str().map(str::to_string))
                    .collect::<Vec<_>>()
            });
            let payload = serde_json::json!({
                "title": title,
                "body": body,
                "labels": labels,
            });
            let issue =
                github_fetch(http, token, &format!("/repos/{repo}/issues"), Some(payload)).await?;
            let num = issue.get("number").and_then(|v| v.as_u64()).unwrap_or(0);
            let url = issue.get("html_url").and_then(|v| v.as_str()).unwrap_or("");
            Ok(github_structured(format!("Issue #{num} created\n{url}"), &[issue]))
        }
        _ => Err(format!("Unknown tool: {name}")),
    }
}

// ── Active MCP Clients (Bundled / Stdio / HTTP) ──────────────────────────────

struct StdioClient {
    stdin: Mutex<ChildStdin>,
    pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Result<serde_json::Value, String>>>>>,
    child: Mutex<Child>,
    next_id: AtomicU64,
    last_stderr: Arc<Mutex<String>>,
}

impl StdioClient {
    async fn spawn(
        command: &str,
        args: &[String],
        env: &HashMap<String, String>,
    ) -> Result<Self, String> {
        let mut cmd = Command::new(command);
        cmd.args(args)
            .envs(env)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        let mut child = cmd.spawn().map_err(|e| format!("Failed to start {command}: {e}"))?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "MCP child stdin unavailable".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "MCP child stdout unavailable".to_string())?;
        let stderr = child.stderr.take();

        let pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Result<serde_json::Value, String>>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let last_stderr = Arc::new(Mutex::new(String::new()));

        if let Some(err_stream) = stderr {
            let err_store = last_stderr.clone();
            tauri::async_runtime::spawn(async move {
                let mut reader = BufReader::new(err_stream).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    let clean = sanitize_message(&line);
                    *err_store.lock().await = clean;
                }
            });
        }

        let pending_read = pending.clone();
        tauri::async_runtime::spawn(async move {
            let mut reader = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                if line.trim().is_empty() {
                    continue;
                }
                let Ok(msg) = serde_json::from_str::<serde_json::Value>(&line) else {
                    continue;
                };
                if let Some(id) = msg.get("id").and_then(|v| v.as_u64()) {
                    if let Some(tx) = pending_read.lock().await.remove(&id) {
                        if let Some(err) = msg.get("error") {
                            let err_msg = err
                                .get("message")
                                .and_then(|v| v.as_str())
                                .unwrap_or("MCP request failed");
                            let _ = tx.send(Err(err_msg.to_string()));
                        } else {
                            let _ = tx.send(Ok(msg
                                .get("result")
                                .cloned()
                                .unwrap_or(serde_json::Value::Null)));
                        }
                    }
                }
            }
            let mut map = pending_read.lock().await;
            for (_, tx) in map.drain() {
                let _ = tx.send(Err("MCP transport closed unexpectedly".into()));
            }
        });

        Ok(Self {
            stdin: Mutex::new(stdin),
            pending,
            child: Mutex::new(child),
            next_id: AtomicU64::new(1),
            last_stderr,
        })
    }

    async fn request(
        &self,
        method: &str,
        params: serde_json::Value,
    ) -> Result<serde_json::Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(id, tx);
        let payload = serde_json::json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });
        {
            let mut stdin = self.stdin.lock().await;
            if let Err(err) = stdin
                .write_all(format!("{payload}\n").as_bytes())
                .await
            {
                self.pending.lock().await.remove(&id);
                let diag = self.last_stderr.lock().await.clone();
                return Err(if diag.is_empty() {
                    err.to_string()
                } else {
                    format!("{err}: {diag}")
                });
            }
            let _ = stdin.flush().await;
        }
        match tokio::time::timeout(OPERATION_TIMEOUT, rx).await {
            Ok(Ok(res)) => res,
            Ok(Err(_)) => {
                let diag = self.last_stderr.lock().await.clone();
                Err(if diag.is_empty() {
                    "MCP transport closed unexpectedly".into()
                } else {
                    diag
                })
            }
            Err(_) => {
                self.pending.lock().await.remove(&id);
                Err(format!("Timed out while calling {method}"))
            }
        }
    }

    async fn notify(&self, method: &str) {
        let payload = serde_json::json!({
            "jsonrpc": "2.0",
            "method": method,
        });
        let mut stdin = self.stdin.lock().await;
        let _ = stdin.write_all(format!("{payload}\n").as_bytes()).await;
        let _ = stdin.flush().await;
    }

    async fn close(&self) {
        let mut child = self.child.lock().await;
        let _ = child.kill().await;
        let _ = child.wait().await;
    }
}

struct HttpClient {
    url: String,
    headers: HeaderMap,
    http: Client,
    session_id: Mutex<Option<String>>,
    next_id: AtomicU64,
}

impl HttpClient {
    fn new(url: String, raw_headers: &HashMap<String, String>) -> Result<Self, String> {
        let mut headers = HeaderMap::new();
        for (k, v) in raw_headers {
            let name = HeaderName::from_str(k).map_err(|e| e.to_string())?;
            let val = HeaderValue::from_str(v).map_err(|e| e.to_string())?;
            headers.insert(name, val);
        }
        let http = Client::builder()
            .timeout(OPERATION_TIMEOUT)
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Self {
            url,
            headers,
            http,
            session_id: Mutex::new(None),
            next_id: AtomicU64::new(1),
        })
    }

    async fn request(
        &self,
        method: &str,
        params: serde_json::Value,
    ) -> Result<serde_json::Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let payload = serde_json::json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });
        let mut req = self
            .http
            .post(&self.url)
            .headers(self.headers.clone())
            .header(CONTENT_TYPE, "application/json")
            .header(ACCEPT, "application/json, text/event-stream")
            .json(&payload);
        if let Some(sid) = self.session_id.lock().await.as_deref() {
            req = req.header("mcp-session-id", sid);
        }
        let res = req.send().await.map_err(|e| e.to_string())?;
        if let Some(sid) = res
            .headers()
            .get("mcp-session-id")
            .and_then(|v| v.to_str().ok())
        {
            *self.session_id.lock().await = Some(sid.to_string());
        }
        let status = res.status();
        let content_type = res
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_ascii_lowercase();
        let body_text = res.text().await.map_err(|e| e.to_string())?;
        if !status.is_success() {
            return Err(format!(
                "MCP HTTP error {}: {}",
                status.as_u16(),
                sanitize_message(&body_text)
            ));
        }

        let json_msg: serde_json::Value = if content_type.contains("text/event-stream") {
            let mut found = None;
            for line in body_text.lines() {
                if let Some(data) = line.strip_prefix("data:") {
                    let trimmed = data.trim();
                    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(trimmed) {
                        if parsed.get("id").and_then(|v| v.as_u64()) == Some(id) {
                            found = Some(parsed);
                            break;
                        }
                    }
                }
            }
            found.ok_or_else(|| "MCP SSE response did not contain a JSON-RPC reply".to_string())?
        } else {
            serde_json::from_str(&body_text).map_err(|e| e.to_string())?
        };

        if let Some(err) = json_msg.get("error") {
            let msg = err
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("MCP request failed");
            return Err(msg.to_string());
        }
        Ok(json_msg
            .get("result")
            .cloned()
            .unwrap_or(serde_json::Value::Null))
    }

    async fn notify(&self, method: &str) {
        let payload = serde_json::json!({
            "jsonrpc": "2.0",
            "method": method,
        });
        let mut req = self
            .http
            .post(&self.url)
            .headers(self.headers.clone())
            .header(CONTENT_TYPE, "application/json")
            .header(ACCEPT, "application/json, text/event-stream")
            .json(&payload);
        if let Some(sid) = self.session_id.lock().await.as_deref() {
            req = req.header("mcp-session-id", sid);
        }
        let _ = req.send().await;
    }
}

enum ActiveMcpTransport {
    Bundled(BundledProvider),
    Stdio(Arc<StdioClient>),
    Http(Arc<HttpClient>),
}

impl ActiveMcpTransport {
    async fn list_tools(&self) -> Result<Vec<McpTool>, String> {
        match self {
            Self::Bundled(provider) => Ok(provider.tools()),
            Self::Stdio(client) => {
                let res = client.request("tools/list", serde_json::json!({})).await?;
                parse_tools_result(&res)
            }
            Self::Http(client) => {
                let res = client.request("tools/list", serde_json::json!({})).await?;
                parse_tools_result(&res)
            }
        }
    }

    async fn call_tool(
        &self,
        name: &str,
        args: &serde_json::Map<String, serde_json::Value>,
    ) -> Result<serde_json::Value, String> {
        match self {
            Self::Bundled(provider) => provider.call_tool(name, args).await,
            Self::Stdio(client) => {
                client
                    .request(
                        "tools/call",
                        serde_json::json!({ "name": name, "arguments": args }),
                    )
                    .await
            }
            Self::Http(client) => {
                client
                    .request(
                        "tools/call",
                        serde_json::json!({ "name": name, "arguments": args }),
                    )
                    .await
            }
        }
    }

    async fn close(&self) {
        if let Self::Stdio(client) = self {
            client.close().await;
        }
    }
}

fn parse_tools_result(res: &serde_json::Value) -> Result<Vec<McpTool>, String> {
    let arr = res
        .get("tools")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "MCP server returned invalid tools/list response".to_string())?;
    let mut tools = Vec::with_capacity(arr.len());
    for item in arr {
        let Some(name) = item.get("name").and_then(|v| v.as_str()) else {
            continue;
        };
        tools.push(McpTool {
            name: name.to_string(),
            description: item
                .get("description")
                .and_then(|v| v.as_str())
                .map(str::to_string),
            input_schema: item
                .get("inputSchema")
                .cloned()
                .unwrap_or_else(|| serde_json::json!({ "type": "object", "properties": {} })),
        });
    }
    Ok(tools)
}

struct ManagedServer {
    config: McpServerConfig,
    runtime: McpServerRuntimeState,
    tools: Vec<McpTool>,
    transport: Option<Arc<ActiveMcpTransport>>,
}

impl ManagedServer {
    fn snapshot(&self) -> McpServerSnapshot {
        McpServerSnapshot {
            config: self.config.clone(),
            runtime: self.runtime.clone(),
            tools: self.tools.clone(),
        }
    }

    fn record_error(&mut self, operation: &str, message: &str) {
        let diag = McpDiagnostic {
            operation: operation.to_string(),
            message: sanitize_message(message),
            timestamp: now_ms(),
        };
        self.runtime.status = "error".into();
        self.runtime.last_error = Some(diag.clone());
        self.runtime.diagnostics.push(diag);
        if self.runtime.diagnostics.len() > MAX_DIAGNOSTICS {
            let overflow = self.runtime.diagnostics.len() - MAX_DIAGNOSTICS;
            self.runtime.diagnostics.drain(0..overflow);
        }
    }
}

pub struct McpState {
    config_path: PathBuf,
    activity_path: PathBuf,
    servers: Mutex<HashMap<String, ManagedServer>>,
    config_save_lock: Mutex<()>,
    activity_lock: Mutex<()>,
}

impl McpState {
    pub fn load(app: &AppHandle) -> Result<Self, String> {
        let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let config_path = data_dir.join(MCP_CONFIGURATION_FILE);
        let activity_path = data_dir.join(MCP_ACTIVITY_FILE);
        let config = Self::read_config_file(&config_path)?;
        let mut servers = HashMap::new();
        for (id, cfg) in config.servers {
            let status = if cfg.enabled {
                "disconnected"
            } else {
                "disabled"
            };
            servers.insert(
                id,
                ManagedServer {
                    config: cfg,
                    runtime: McpServerRuntimeState {
                        status: status.into(),
                        last_connected_at: None,
                        last_error: None,
                        diagnostics: Vec::new(),
                    },
                    tools: Vec::new(),
                    transport: None,
                },
            );
        }
        Ok(Self {
            config_path,
            activity_path,
            servers: Mutex::new(servers),
            config_save_lock: Mutex::new(()),
            activity_lock: Mutex::new(()),
        })
    }

    fn read_config_file(path: &Path) -> Result<McpConfiguration, String> {
        let raw = match std::fs::read_to_string(path) {
            Ok(s) => s,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                return Ok(McpConfiguration::default());
            }
            Err(err) => return Err(err.to_string()),
        };
        let parsed: serde_json::Value =
            serde_json::from_str(&raw).map_err(|_| format!("Invalid JSON in {}", path.display()))?;
        let migrated = migrate_configuration(parsed);
        let config: McpConfiguration =
            serde_json::from_value(migrated).map_err(|e| e.to_string())?;
        for (key, server) in &config.servers {
            if &server.id != key {
                return Err(format!("servers.{key}.id: must match its configuration key"));
            }
            validate_server_config(server)?;
        }
        Ok(config)
    }

    async fn save_configuration(&self, servers: &HashMap<String, ManagedServer>) -> Result<(), String> {
        let _guard = self.config_save_lock.lock().await;
        let config = McpConfiguration {
            servers: servers
                .iter()
                .map(|(id, m)| (id.clone(), m.config.clone()))
                .collect(),
        };
        let serialized = format!(
            "{}\n",
            serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?
        );
        if let Some(parent) = self.config_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let tmp = self.config_path.with_extension(format!(
            "{}.{}.tmp",
            std::process::id(),
            now_ms()
        ));
        std::fs::write(&tmp, serialized.as_bytes()).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &self.config_path).map_err(|e| e.to_string())?;
        Ok(())
    }

    async fn list_activity_internal(&self) -> Result<Vec<McpToolActivity>, String> {
        let _guard = self.activity_lock.lock().await;
        let raw = match std::fs::read_to_string(&self.activity_path) {
            Ok(s) => s,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(err) => return Err(err.to_string()),
        };
        let Ok(mut items) = serde_json::from_str::<Vec<McpToolActivity>>(&raw) else {
            return Ok(Vec::new());
        };
        items.sort_by(|a, b| b.timestamp.cmp(&a.timestamp));
        items.truncate(MAX_ACTIVITY_ITEMS);
        Ok(items)
    }

    async fn add_activity(&self, mut entry: McpToolActivity) {
        let _guard = self.activity_lock.lock().await;
        entry.input_summary = entry
            .input_summary
            .map(|s| sanitize_message(&s).chars().take(300).collect());
        entry.summary = entry
            .summary
            .map(|s| sanitize_message(&s).chars().take(300).collect());
        entry.error = entry
            .error
            .map(|s| sanitize_message(&s).chars().take(300).collect());
        let mut items: Vec<McpToolActivity> = std::fs::read_to_string(&self.activity_path)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();
        items.insert(0, entry);
        items.sort_by(|a, b| b.timestamp.cmp(&a.timestamp));
        items.truncate(MAX_ACTIVITY_ITEMS);
        let _ = self.write_activity(&items);
    }

    async fn clear_activity_internal(&self) -> Result<(), String> {
        let _guard = self.activity_lock.lock().await;
        self.write_activity(&[])
    }

    fn write_activity(&self, items: &[McpToolActivity]) -> Result<(), String> {
        if let Some(parent) = self.activity_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let serialized = serde_json::to_string_pretty(items).map_err(|e| e.to_string())?;
        let tmp = self.activity_path.with_extension(format!(
            "{}.{}.tmp",
            std::process::id(),
            now_ms()
        ));
        std::fs::write(&tmp, serialized.as_bytes()).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &self.activity_path).map_err(|e| e.to_string())
    }

    async fn connect_internal(&self, id: &str) -> Result<McpServerSnapshot, String> {
        let transport_config = {
            let mut servers = self.servers.lock().await;
            let server = servers
                .get_mut(id)
                .ok_or_else(|| format!("Unknown MCP server: {id}"))?;
            if !server.config.enabled {
                return Err("MCP server is disabled".into());
            }
            if !server.config.trusted {
                return Err("MCP server trust approval is required before connecting".into());
            }
            if server.runtime.status == "connected" && server.transport.is_some() {
                return Ok(server.snapshot());
            }
            server.runtime.status = "connecting".into();
            server.config.transport.clone()
        };

        let transport_result = create_active_transport(&transport_config).await;
        let transport = match transport_result {
            Ok(t) => Arc::new(t),
            Err(err) => {
                let mut servers = self.servers.lock().await;
                if let Some(server) = servers.get_mut(id) {
                    server.record_error("connect", &err);
                    server.tools.clear();
                    server.transport = None;
                }
                return Err(err);
            }
        };

        let tools = match transport.list_tools().await {
            Ok(t) => t,
            Err(err) => {
                transport.close().await;
                let mut servers = self.servers.lock().await;
                if let Some(server) = servers.get_mut(id) {
                    server.record_error("connect", &err);
                    server.tools.clear();
                    server.transport = None;
                }
                return Err(err);
            }
        };

        let mut servers = self.servers.lock().await;
        let server = servers
            .get_mut(id)
            .ok_or_else(|| format!("Unknown MCP server: {id}"))?;
        server.tools = tools;
        server.transport = Some(transport);
        server.runtime.status = "connected".into();
        server.runtime.last_connected_at = Some(now_ms());
        Ok(server.snapshot())
    }

    async fn disconnect_internal(&self, id: &str, update_status: bool) {
        let old_transport = {
            let mut servers = self.servers.lock().await;
            let Some(server) = servers.get_mut(id) else {
                return;
            };
            server.tools.clear();
            if update_status {
                server.runtime.status = if server.config.enabled {
                    "disconnected".into()
                } else {
                    "disabled".into()
                };
            }
            server.transport.take()
        };
        if let Some(transport) = old_transport {
            transport.close().await;
        }
    }

    pub async fn shutdown(&self) {
        let ids: Vec<String> = self.servers.lock().await.keys().cloned().collect();
        for id in ids {
            self.disconnect_internal(&id, true).await;
        }
    }
}

fn resolve_env_values(
    values: &HashMap<String, McpEnvironmentValue>,
) -> Result<HashMap<String, String>, String> {
    let mut out = HashMap::with_capacity(values.len());
    for (k, v) in values {
        match v {
            McpEnvironmentValue::Value { value } => {
                out.insert(k.clone(), value.clone());
            }
            McpEnvironmentValue::Secret { secret_id } => {
                return Err(format!("MCP secret is unavailable: {secret_id}"));
            }
        }
    }
    Ok(out)
}

async fn create_active_transport(config: &McpTransportConfig) -> Result<ActiveMcpTransport, String> {
    match config {
        McpTransportConfig::Stdio { command, args, env } => {
            let resolved_env = resolve_env_values(env)?;
            if command == BUNDLED_MCP_COMMAND {
                let Some(provider) = args.first() else {
                    return Err("Missing bundled MCP provider name".into());
                };
                let bundled = BundledProvider::from_args(provider, &args[1..], &resolved_env)?;
                return Ok(ActiveMcpTransport::Bundled(bundled));
            }
            let normalized_cmd = command
                .replace('\\', "/")
                .rsplit('/')
                .next()
                .unwrap_or("")
                .to_ascii_lowercase();
            if (normalized_cmd == "node" || normalized_cmd == "node.exe") && !args.is_empty() {
                let normalized_script = args[0].replace('\\', "/");
                if let Some(script_name) = normalized_script.strip_prefix("scripts/") {
                    if let Some(provider) = bundled_provider_for_script(script_name) {
                        let bundled =
                            BundledProvider::from_args(provider, &args[1..], &resolved_env)?;
                        return Ok(ActiveMcpTransport::Bundled(bundled));
                    }
                }
            }

            let client = StdioClient::spawn(command, args, &resolved_env).await?;
            let init_res = client
                .request(
                    "initialize",
                    serde_json::json!({
                        "protocolVersion": "2025-06-18",
                        "capabilities": {},
                        "clientInfo": { "name": "OpenOnyx", "version": "1.0.5" }
                    }),
                )
                .await;
            if let Err(err) = init_res {
                client.close().await;
                return Err(err);
            }
            client.notify("notifications/initialized").await;
            Ok(ActiveMcpTransport::Stdio(Arc::new(client)))
        }
        McpTransportConfig::StreamableHttp { url, headers }
        | McpTransportConfig::Sse { url, headers } => {
            let resolved_headers = resolve_env_values(headers)?;
            let client = HttpClient::new(url.clone(), &resolved_headers)?;
            client
                .request(
                    "initialize",
                    serde_json::json!({
                        "protocolVersion": "2025-06-18",
                        "capabilities": {},
                        "clientInfo": { "name": "OpenOnyx", "version": "1.0.5" }
                    }),
                )
                .await?;
            client.notify("notifications/initialized").await;
            Ok(ActiveMcpTransport::Http(Arc::new(client)))
        }
    }
}

async fn confirm_mcp_dialog(app: &AppHandle, title: &str, body: &str, allow_label: &str) -> bool {
    let app_clone = app.clone();
    let title = title.to_string();
    let body = body.to_string();
    let allow_label = allow_label.to_string();
    let result = tauri::async_runtime::spawn_blocking(move || {
        app_clone
            .dialog()
            .message(body)
            .title(title)
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                allow_label,
                "Cancel".into(),
            ))
            .blocking_show_with_result()
    })
    .await;
    match result {
        Ok(res) => {
            matches!(res, MessageDialogResult::Ok)
                || matches!(&res, MessageDialogResult::Custom(label) if label != "Cancel")
        }
        Err(_) => false,
    }
}

#[tauri::command]
pub async fn mcp_list(state: State<'_, McpState>) -> Result<Vec<McpServerSnapshot>, String> {
    let servers = state.servers.lock().await;
    Ok(servers.values().map(ManagedServer::snapshot).collect())
}

#[tauri::command]
pub async fn mcp_list_enabled_tools(
    state: State<'_, McpState>,
) -> Result<Vec<McpEnabledTool>, String> {
    let servers = state.servers.lock().await;
    let mut out = Vec::new();
    for server in servers.values() {
        for tool in &server.tools {
            if server.config.enabled_tools.contains(&tool.name) {
                out.push(McpEnabledTool {
                    server_id: server.config.id.clone(),
                    server_name: server.config.name.clone(),
                    server_status: server.runtime.status.clone(),
                    name: tool.name.clone(),
                    description: tool.description.clone(),
                    input_schema: tool.input_schema.clone(),
                    enabled: true,
                    favorite: server.config.favorite_tools.contains(&tool.name),
                    requires_confirmation: true,
                });
            }
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn mcp_list_activity(state: State<'_, McpState>) -> Result<Vec<McpToolActivity>, String> {
    state.list_activity_internal().await
}

#[tauri::command]
pub async fn mcp_clear_activity(state: State<'_, McpState>) -> Result<(), String> {
    state.clear_activity_internal().await
}

#[tauri::command]
pub async fn mcp_save(
    config: McpServerConfig,
    state: State<'_, McpState>,
) -> Result<McpServerSnapshot, String> {
    validate_server_config(&config)?;
    let now = now_ms();
    let mut old_transport = None;
    let snapshot = {
        let mut servers = state.servers.lock().await;
        let (next_config, created_at) = if let Some(existing) = servers.get(&config.id) {
            let transport_changed = existing.config.transport != config.transport;
            if transport_changed {
                old_transport = servers
                    .get_mut(&config.id)
                    .and_then(|s| s.transport.take());
            }
            let existing = servers.get(&config.id).unwrap();
            let mut updated = config.clone();
            updated.enabled = if transport_changed {
                false
            } else {
                existing.config.enabled
            };
            updated.trusted = if transport_changed {
                false
            } else {
                existing.config.trusted
            };
            updated.created_at = existing.config.created_at;
            updated.updated_at = now;
            (updated, existing.config.created_at)
        } else {
            let mut created = config.clone();
            created.enabled = false;
            created.trusted = false;
            created.created_at = now;
            created.updated_at = now;
            (created, now)
        };
        let _ = created_at;
        let id = next_config.id.clone();
        let entry = servers.entry(id.clone()).or_insert_with(|| ManagedServer {
            config: next_config.clone(),
            runtime: McpServerRuntimeState {
                status: if next_config.enabled {
                    "disconnected"
                } else {
                    "disabled"
                }
                .into(),
                last_connected_at: None,
                last_error: None,
                diagnostics: Vec::new(),
            },
            tools: Vec::new(),
            transport: None,
        });
        entry.config = next_config.clone();
        if !next_config.enabled {
            entry.runtime.status = "disabled".into();
        }
        if old_transport.is_some() {
            entry.tools.clear();
        }
        let snap = entry.snapshot();
        state.save_configuration(&servers).await?;
        snap
    };
    if let Some(t) = old_transport {
        t.close().await;
    }
    Ok(snapshot)
}

#[tauri::command]
pub async fn mcp_remove(id: String, state: State<'_, McpState>) -> Result<(), String> {
    if id.trim().is_empty() {
        return Err("id must be a non-empty string".into());
    }
    state.disconnect_internal(&id, true).await;
    let mut servers = state.servers.lock().await;
    servers.remove(&id);
    state.save_configuration(&servers).await
}

#[tauri::command]
pub async fn mcp_set_enabled(
    id: String,
    enabled: bool,
    app: AppHandle,
    state: State<'_, McpState>,
) -> Result<McpServerSnapshot, String> {
    if id.trim().is_empty() {
        return Err("id must be a non-empty string".into());
    }
    if enabled {
        let allowed = confirm_mcp_dialog(
            &app,
            "Trust MCP server?",
            "This server may execute commands or access network resources.\n\nReview its command or URL before connecting. Only connect if you trust this server.",
            "Connect",
        )
        .await;
        if !allowed {
            return Err("MCP server trust approval was cancelled".into());
        }
        {
            let mut servers = state.servers.lock().await;
            let server = servers
                .get_mut(&id)
                .ok_or_else(|| format!("Unknown MCP server: {id}"))?;
            server.config.enabled = true;
            server.config.trusted = true;
            server.config.updated_at = now_ms();
            state.save_configuration(&servers).await?;
        }
        state.connect_internal(&id).await
    } else {
        {
            let mut servers = state.servers.lock().await;
            let server = servers
                .get_mut(&id)
                .ok_or_else(|| format!("Unknown MCP server: {id}"))?;
            if !server.config.trusted && enabled {
                return Err("MCP server trust approval is required before enabling".into());
            }
            server.config.enabled = false;
            server.config.updated_at = now_ms();
            state.save_configuration(&servers).await?;
        }
        state.disconnect_internal(&id, true).await;
        let servers = state.servers.lock().await;
        servers
            .get(&id)
            .map(ManagedServer::snapshot)
            .ok_or_else(|| format!("Unknown MCP server: {id}"))
    }
}

#[tauri::command]
pub async fn mcp_connect(
    id: String,
    state: State<'_, McpState>,
) -> Result<McpServerSnapshot, String> {
    if id.trim().is_empty() {
        return Err("id must be a non-empty string".into());
    }
    state.connect_internal(&id).await
}

#[tauri::command]
pub async fn mcp_reconnect(
    id: String,
    state: State<'_, McpState>,
) -> Result<McpServerSnapshot, String> {
    if id.trim().is_empty() {
        return Err("id must be a non-empty string".into());
    }
    state.disconnect_internal(&id, true).await;
    state.connect_internal(&id).await
}

#[tauri::command]
pub async fn mcp_revoke_trust(
    id: String,
    state: State<'_, McpState>,
) -> Result<McpServerSnapshot, String> {
    if id.trim().is_empty() {
        return Err("id must be a non-empty string".into());
    }
    state.disconnect_internal(&id, true).await;
    let mut servers = state.servers.lock().await;
    let server = servers
        .get_mut(&id)
        .ok_or_else(|| format!("Unknown MCP server: {id}"))?;
    server.config.enabled = false;
    server.config.trusted = false;
    server.config.updated_at = now_ms();
    server.runtime.status = "disabled".into();
    let snap = server.snapshot();
    state.save_configuration(&servers).await?;
    Ok(snap)
}

#[tauri::command]
pub async fn mcp_disconnect(id: String, state: State<'_, McpState>) -> Result<(), String> {
    if id.trim().is_empty() {
        return Err("id must be a non-empty string".into());
    }
    state.disconnect_internal(&id, true).await;
    Ok(())
}

#[tauri::command]
pub async fn mcp_run_tool(
    id: String,
    name: String,
    args: serde_json::Value,
    app: AppHandle,
    state: State<'_, McpState>,
) -> Result<serde_json::Value, String> {
    if id.trim().is_empty() {
        return Err("id must be a non-empty string".into());
    }
    if name.trim().is_empty() {
        return Err("name must be a non-empty string".into());
    }
    let args_obj = args
        .as_object()
        .cloned()
        .ok_or_else(|| "args must be an object".to_string())?;
    let serialized = serde_json::to_string_pretty(&args_obj).map_err(|e| e.to_string())?;
    if serialized.len() > 10_000 {
        return Err("MCP tool arguments are too large".into());
    }

    let server_name = {
        let servers = state.servers.lock().await;
        servers
            .get(&id)
            .map(|s| s.config.name.clone())
            .unwrap_or_else(|| id.clone())
    };
    let tool_title = humanize_name(&name);
    let input_summary = format_args_for_activity(&args_obj);
    let confirm_body = format!(
        "OpenOnyx wants to use {server_name}\n\nREQUEST\n{tool_title}\n\nINPUT\n\n{}\n\n{server_name} will receive the information shown above.",
        format_args_for_confirmation(&args_obj)
    );

    let allowed = confirm_mcp_dialog(&app, "Use external app?", &confirm_body, "Allow once").await;
    if !allowed {
        let ts = now_ms();
        state
            .add_activity(McpToolActivity {
                id: format!("{ts}-{id}-{name}-denied"),
                timestamp: ts,
                server_id: id,
                server_name,
                tool_name: name,
                tool_title,
                status: "denied".into(),
                input_summary,
                summary: Some("Denied by user".into()),
                error: None,
            })
            .await;
        return Err("MCP tool execution was cancelled".into());
    }

    let transport = {
        let need_connect = {
            let servers = state.servers.lock().await;
            let server = servers
                .get(&id)
                .ok_or_else(|| format!("Unknown MCP server: {id}"))?;
            if !server.config.enabled {
                return Err("MCP server is disabled".into());
            }
            if !server.config.enabled_tools.contains(&name) {
                return Err(format!("MCP tool is not enabled: {name}"));
            }
            server.transport.is_none() || server.runtime.status != "connected"
        };
        if need_connect {
            state.connect_internal(&id).await?;
        }
        let servers = state.servers.lock().await;
        servers
            .get(&id)
            .and_then(|s| s.transport.clone())
            .ok_or_else(|| "MCP transport is not connected".to_string())?
    };

    match transport.call_tool(&name, &args_obj).await {
        Ok(result) => {
            let ts = now_ms();
            state
                .add_activity(McpToolActivity {
                    id: format!("{ts}-{id}-{name}-ok"),
                    timestamp: ts,
                    server_id: id,
                    server_name,
                    tool_name: name,
                    tool_title,
                    status: "allowed".into(),
                    input_summary,
                    summary: Some(summarize_result(&result)),
                    error: None,
                })
                .await;
            Ok(result)
        }
        Err(err) => {
            {
                let mut servers = state.servers.lock().await;
                if let Some(server) = servers.get_mut(&id) {
                    server.record_error("tool", &err);
                }
            }
            let ts = now_ms();
            state
                .add_activity(McpToolActivity {
                    id: format!("{ts}-{id}-{name}-err"),
                    timestamp: ts,
                    server_id: id,
                    server_name,
                    tool_name: name,
                    tool_title,
                    status: "failed".into(),
                    input_summary,
                    summary: None,
                    error: Some(sanitize_message(&err)),
                })
                .await;
            Err(err)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_server_configs_and_migrates_legacy_bundled_scripts() {
        let legacy = serde_json::json!({
            "servers": {
                "github": {
                    "id": "github",
                    "name": "GitHub",
                    "transport": {
                        "transport": "stdio",
                        "command": "node",
                        "args": ["scripts/mcp-github-server.mjs"],
                        "env": {}
                    }
                }
            }
        });
        let migrated = migrate_configuration(legacy);
        let config: McpConfiguration = serde_json::from_value(migrated).unwrap();
        let gh = config.servers.get("github").unwrap();
        assert!(!gh.enabled);
        assert!(!gh.trusted);
        match &gh.transport {
            McpTransportConfig::Stdio { command, args, .. } => {
                assert_eq!(command, BUNDLED_MCP_COMMAND);
                assert_eq!(args, &vec!["github".to_string()]);
            }
            _ => panic!("expected stdio transport"),
        }
        validate_server_config(gh).unwrap();
    }

    #[test]
    fn redacts_tokens_from_diagnostics() {
        let msg = sanitize_message("Authorization failed: Bearer secret-abc token=xyz123");
        assert!(!msg.contains("secret-abc"));
        assert!(!msg.contains("xyz123"));
        assert!(msg.contains("Bearer [redacted]"));
        assert!(msg.contains("token=[redacted]"));
    }

    #[tokio::test]
    async fn bundled_echo_and_filesystem_providers_execute_tools() {
        let echo = BundledProvider::from_args("local-test", &[], &HashMap::new()).unwrap();
        assert_eq!(echo.tools()[0].name, "echo");
        let mut args = serde_json::Map::new();
        args.insert("message".into(), serde_json::Value::String("hi".into()));
        let res = echo.call_tool("echo", &args).await.unwrap();
        assert_eq!(res["content"][0]["text"], "Echo: hi");

        let root = std::env::temp_dir().join(format!("openonyx-mcp-fs-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("notes.md"), "rust native mcp").unwrap();

        let fs_provider = BundledProvider::from_args(
            "filesystem",
            &["--root".into(), root.to_string_lossy().into_owned()],
            &HashMap::new(),
        )
        .unwrap();
        let mut search_args = serde_json::Map::new();
        search_args.insert("query".into(), serde_json::Value::String("native".into()));
        let search_res = fs_provider.call_tool("search_files", &search_args).await.unwrap();
        assert!(
            search_res["content"][0]["text"]
                .as_str()
                .unwrap()
                .contains("notes.md")
        );

        let mut list_args = serde_json::Map::new();
        list_args.insert("path".into(), serde_json::Value::String("../".into()));
        assert!(fs_provider.call_tool("list_directory", &list_args).await.is_err());

        let _ = std::fs::remove_dir_all(&root);
    }
}
