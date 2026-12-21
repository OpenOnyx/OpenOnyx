use reqwest::{
    Client, Method,
    header::{AUTHORIZATION, CONTENT_LENGTH, CONTENT_TYPE, COOKIE, HeaderMap, HeaderName, HeaderValue, LOCATION, USER_AGENT},
    redirect::Policy,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    net::{Ipv4Addr, Ipv6Addr},
    str::FromStr,
    time::Duration,
};
use url::Url;

const MAX_REDIRECTS: usize = 10;
const THOUGHT_MODEL_URL: &str = "http://127.0.0.1:8765";

fn is_blocked_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    a == 0
        || a == 10
        || a == 127
        || (a == 169 && b == 254)
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && b == 168)
        || (a == 100 && (64..=127).contains(&b))
}

fn is_blocked_host(host_str: &str) -> bool {
    let host = host_str
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_ascii_lowercase();
    if host.is_empty() {
        return true;
    }
    if host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host == "0.0.0.0"
        || host == "::"
        || host == "::1"
        || host == "metadata.google.internal"
    {
        return true;
    }
    if let Ok(v4) = host.parse::<Ipv4Addr>() {
        return is_blocked_ipv4(v4);
    }
    if let Ok(v6) = host.parse::<Ipv6Addr>() {
        if v6.is_loopback() || v6.is_unspecified() {
            return true;
        }
        if let Some(v4) = v6.to_ipv4_mapped() {
            return is_blocked_ipv4(v4);
        }
        let seg0 = v6.segments()[0];
        // Link-local fe80::/10 or unique local fc00::/7
        if (seg0 & 0xffc0) == 0xfe80 || (seg0 & 0xfe00) == 0xfc00 {
            return true;
        }
    }
    if host.starts_with("fe80:") || host.starts_with("fc") || host.starts_with("fd") {
        return true;
    }
    if let Some(mapped) = host.strip_prefix("::ffff:") {
        return is_blocked_host(mapped);
    }
    false
}

pub fn assert_public_http_url(value: &str) -> Result<Url, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err("A URL is required.".into());
    }
    let url = Url::parse(trimmed).map_err(|_| "Invalid URL.".to_string())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(format!(
            "Outbound URL protocol is not allowed: {}:",
            url.scheme()
        ));
    }
    let host = url
        .host_str()
        .ok_or_else(|| "Outbound URL host is not allowed.".to_string())?;
    if is_blocked_host(host) {
        return Err("Outbound URL host is not allowed.".into());
    }
    Ok(url)
}

pub async fn fetch_public_http(
    url_input: &str,
    method: Method,
    headers: HeaderMap,
    body: Option<Vec<u8>>,
) -> Result<reqwest::Response, String> {
    let client = Client::builder()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;

    let mut current_url = assert_public_http_url(url_input)?;
    let mut current_method = method;
    let mut current_headers = headers;
    let mut current_body = body;

    for redirect_count in 0..=MAX_REDIRECTS {
        let mut req = client
            .request(current_method.clone(), current_url.clone())
            .headers(current_headers.clone());
        if let Some(ref b) = current_body {
            req = req.body(b.clone());
        }
        let res = req.send().await.map_err(|e| e.to_string())?;
        let status = res.status().as_u16();
        if !matches!(status, 301 | 302 | 303 | 307 | 308) {
            return Ok(res);
        }
        if redirect_count == MAX_REDIRECTS {
            return Err("Maximum redirect limit reached.".into());
        }
        let Some(location) = res.headers().get(LOCATION).and_then(|v| v.to_str().ok()) else {
            return Ok(res);
        };
        let next_url_raw = current_url
            .join(location)
            .map_err(|_| "Invalid redirect URL.".to_string())?;
        let next_url = assert_public_http_url(next_url_raw.as_str())?;

        if current_url.origin() != next_url.origin() {
            current_headers.remove(AUTHORIZATION);
            current_headers.remove(COOKIE);
        }

        if status == 303 || ((status == 301 || status == 302) && current_method == Method::POST) {
            current_method = Method::GET;
            current_body = None;
            current_headers.remove(CONTENT_TYPE);
            current_headers.remove(CONTENT_LENGTH);
        }
        current_url = next_url;
    }

    Err("Maximum redirect limit reached.".into())
}

#[tauri::command]
pub async fn data_fetch(url: String) -> Result<String, String> {
    let mut headers = HeaderMap::new();
    headers.insert(USER_AGENT, HeaderValue::from_static("OpenOnyx/1.0"));
    headers.insert(
        reqwest::header::ACCEPT,
        HeaderValue::from_static("application/json, text/plain, */*"),
    );

    let res = fetch_public_http(&url, Method::GET, headers, None).await?;
    let status = res.status();
    let text = res.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let preview: String = text.chars().take(200).collect();
        return Err(format!("HTTP {} fetching {}: {}", status.as_u16(), url, preview));
    }
    Ok(text)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkRequestParams {
    pub url: String,
    pub method: Option<String>,
    pub headers: Option<HashMap<String, String>>,
    pub body: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkRequestResponse {
    pub status: u16,
    pub headers: HashMap<String, String>,
    pub text: String,
    pub json: Option<serde_json::Value>,
    pub bytes: Vec<u8>,
}

#[tauri::command]
pub async fn network_request(params: NetworkRequestParams) -> Result<NetworkRequestResponse, String> {
    let method = Method::from_str(
        params
            .method
            .as_deref()
            .unwrap_or("GET")
            .to_ascii_uppercase()
            .as_str(),
    )
    .map_err(|e| e.to_string())?;

    let mut headers = HeaderMap::new();
    headers.insert(USER_AGENT, HeaderValue::from_static("OpenOnyx/1.0"));
    if let Some(map) = params.headers {
        for (k, v) in map {
            let name = HeaderName::from_str(&k).map_err(|e| e.to_string())?;
            let value = HeaderValue::from_str(&v).map_err(|e| e.to_string())?;
            headers.insert(name, value);
        }
    }

    let body = params.body.map(|s| s.into_bytes());
    let res = fetch_public_http(&params.url, method, headers, body).await?;
    let status = res.status().as_u16();
    let mut response_headers = HashMap::new();
    for (k, v) in res.headers() {
        if let Ok(val) = v.to_str() {
            response_headers.insert(k.as_str().to_string(), val.to_string());
        }
    }
    let bytes = res.bytes().await.map_err(|e| e.to_string())?.to_vec();
    let text = String::from_utf8_lossy(&bytes).into_owned();
    let json = serde_json::from_str::<serde_json::Value>(&text).ok();

    Ok(NetworkRequestResponse {
        status,
        headers: response_headers,
        text,
        json,
        bytes,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaRequestParams {
    pub url: String,
    pub method: Option<String>,
    pub body: Option<String>,
}

#[derive(Serialize)]
pub struct OllamaRequestResponse {
    pub status: u16,
    pub text: String,
}

pub fn validate_ollama_request(params: &OllamaRequestParams) -> Result<(Url, Method), String> {
    let url = Url::parse(&params.url).map_err(|_| "Invalid Ollama URL.".to_string())?;
    if url.scheme() != "http"
        || !matches!(
            url.host_str(),
            Some("localhost" | "127.0.0.1" | "[::1]" | "::1")
        )
    {
        return Err("Ollama requests must use a local loopback server.".into());
    }
    let method_str = params.method.as_deref().unwrap_or("GET").to_ascii_uppercase();
    let path = url.path();
    let allowed = (method_str == "GET" && path.ends_with("/api/tags"))
        || (method_str == "POST" && path.ends_with("/v1/chat/completions"));
    if !allowed {
        return Err("Unsupported Ollama API request.".into());
    }
    let method = Method::from_str(&method_str).map_err(|e| e.to_string())?;
    Ok((url, method))
}

#[tauri::command]
pub async fn ollama_request(params: OllamaRequestParams) -> Result<OllamaRequestResponse, String> {
    let (url, method) = validate_ollama_request(&params)?;
    let client = Client::builder()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;

    let mut req = client.request(method.clone(), url);
    if method == Method::POST {
        req = req.header(CONTENT_TYPE, "application/json");
        if let Some(body) = params.body {
            req = req.body(body);
        }
    }

    let res = req.send().await.map_err(|e| e.to_string())?;
    let status = res.status().as_u16();
    let text = res.text().await.map_err(|e| e.to_string())?;
    Ok(OllamaRequestResponse { status, text })
}

async fn thought_model_request(
    method: Method,
    path_and_query: &str,
    body: Option<serde_json::Value>,
    build_hint: bool,
) -> Result<serde_json::Value, String> {
    let client = Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let url = format!("{THOUGHT_MODEL_URL}{path_and_query}");
    let mut req = client.request(method, &url);
    if let Some(json) = body {
        req = req.json(&json);
    }
    let res = match req.send().await {
        Ok(res) => res,
        Err(err) if err.is_connect() => {
            return Err(if build_hint {
                "Thought Model service not running. Please start it with: cd thought_model && python main.py".into()
            } else {
                "Thought Model service not running".into()
            });
        }
        Err(err) => return Err(err.to_string()),
    };
    let status = res.status();
    let value: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let detail = value
            .get("detail")
            .and_then(|v| v.as_str())
            .unwrap_or("Thought Model request failed");
        return Err(detail.to_string());
    }
    Ok(value)
}

#[tauri::command]
pub async fn thought_model_build(
    vault_path: String,
    num_clusters: Option<u32>,
) -> Result<serde_json::Value, String> {
    thought_model_request(
        Method::POST,
        "/build",
        Some(serde_json::json!({
            "vault_path": vault_path,
            "num_clusters": num_clusters.unwrap_or(12),
        })),
        true,
    )
    .await
}

fn encode_query_component(value: &str) -> String {
    url::form_urlencoded::byte_serialize(value.as_bytes()).collect()
}

#[tauri::command]
pub async fn thought_model_status(job_id: String) -> Result<serde_json::Value, String> {
    thought_model_request(
        Method::GET,
        &format!("/status?job_id={}", encode_query_component(&job_id)),
        None,
        false,
    )
    .await
}

#[tauri::command]
pub async fn thought_model_themes(job_id: String) -> Result<serde_json::Value, String> {
    thought_model_request(
        Method::GET,
        &format!("/themes?job_id={}", encode_query_component(&job_id)),
        None,
        false,
    )
    .await
}

#[tauri::command]
pub async fn thought_model_query(
    job_id: String,
    query: String,
    top_k: Option<u32>,
) -> Result<serde_json::Value, String> {
    thought_model_request(
        Method::POST,
        "/query",
        Some(serde_json::json!({
            "job_id": job_id,
            "query": query,
            "top_k": top_k.unwrap_or(10),
        })),
        false,
    )
    .await
}

#[tauri::command]
pub async fn thought_model_clear(job_id: String) -> Result<serde_json::Value, String> {
    thought_model_request(
        Method::DELETE,
        &format!("/clear?job_id={}", encode_query_component(&job_id)),
        None,
        false,
    )
    .await
}

#[tauri::command]
pub async fn thought_model_health() -> bool {
    let Ok(client) = Client::builder().timeout(Duration::from_secs(3)).build() else {
        return false;
    };
    client
        .get(format!("{THOUGHT_MODEL_URL}/health"))
        .send()
        .await
        .is_ok_and(|res| res.status().is_success())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_url_validation_blocks_private_and_local_hosts() {
        assert!(assert_public_http_url("https://example.com/path").is_ok());
        assert!(assert_public_http_url("http://1.1.1.1/test").is_ok());
        assert!(assert_public_http_url("file:///etc/passwd").is_err());
        assert!(assert_public_http_url("http://localhost:8080").is_err());
        assert!(assert_public_http_url("http://127.0.0.1:11434").is_err());
        assert!(assert_public_http_url("http://10.0.0.1/").is_err());
        assert!(assert_public_http_url("http://169.254.169.254/latest/meta-data").is_err());
        assert!(assert_public_http_url("http://192.168.1.1/").is_err());
        assert!(assert_public_http_url("http://[::1]/").is_err());
        assert!(assert_public_http_url("http://[::ffff:127.0.0.1]/").is_err());
    }

    #[test]
    fn ollama_validation_restricts_to_loopback_and_allowed_routes() {
        assert!(
            validate_ollama_request(&OllamaRequestParams {
                url: "http://127.0.0.1:11434/api/tags".into(),
                method: None,
                body: None,
            })
            .is_ok()
        );
        assert!(
            validate_ollama_request(&OllamaRequestParams {
                url: "http://localhost:11434/v1/chat/completions".into(),
                method: Some("POST".into()),
                body: Some("{}".into()),
            })
            .is_ok()
        );
        assert!(
            validate_ollama_request(&OllamaRequestParams {
                url: "https://example.com/api/tags".into(),
                method: None,
                body: None,
            })
            .is_err()
        );
        assert!(
            validate_ollama_request(&OllamaRequestParams {
                url: "http://localhost:11434/other".into(),
                method: None,
                body: None,
            })
            .is_err()
        );
        assert!(
            validate_ollama_request(&OllamaRequestParams {
                url: "http://localhost:11434/v1/chat/completions".into(),
                method: Some("GET".into()),
                body: None,
            })
            .is_err()
        );
    }
}
