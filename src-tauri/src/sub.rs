//! Subscription fetcher — downloads a subscription URL and parses it with the share-link parser.
//!
//! Runs in Rust (ureq + rustls) so the webview never has to deal with CORS or mixed content.
//! The URL (which usually embeds a secret token) is never echoed back in errors or logs.

use crate::share;
use std::io::Read;
use std::time::Duration;

/// Subscription bodies are tiny text lists; cap what we are willing to read.
const MAX_BODY: u64 = 2 * 1024 * 1024;
/// Many providers only serve the subscription to Clash-family clients.
const USER_AGENT: &str = "clash-verge/v1.7.0";

fn validate_url(input: &str) -> Result<String, String> {
    let url = input.trim();
    if url.is_empty() {
        return Err("订阅地址为空".into());
    }
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("订阅地址必须以 http:// 或 https:// 开头".into());
    }
    if url.len() > 2048 {
        return Err("订阅地址过长（超过 2048 字符）".into());
    }
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("订阅地址不能包含空白或控制字符".into());
    }
    Ok(url.to_string())
}

fn fetch_text(url: &str) -> Result<String, String> {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(8))
        .timeout(Duration::from_secs(20))
        .user_agent(USER_AGENT)
        .build();
    let resp = agent.get(url).call().map_err(|e| match e {
        ureq::Error::Status(code, _) => {
            format!("订阅服务器返回 HTTP {code}（请确认令牌未过期，或该订阅要求特定客户端标识）")
        }
        ureq::Error::Transport(t) => format!("订阅拉取失败：{t}"),
    })?;
    let mut buf = Vec::new();
    resp.into_reader()
        .take(MAX_BODY)
        .read_to_end(&mut buf)
        .map_err(|e| format!("读取订阅内容失败：{e}"))?;
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

/// Subscription URLs usually embed a secret token — never echo them (or their last path segment)
/// back to the UI or into logs.
fn redact(msg: String, url: &str) -> String {
    let mut out = msg.replace(url, "<订阅地址>");
    if let Some(token) = url.rsplit('/').next() {
        if token.len() >= 6 && token != url {
            out = out.replace(token, "***");
        }
    }
    out
}

/// Fetch a subscription URL and parse it into nodes.
/// `format` / `clashYaml` in the result tell the UI what the server actually returned.
#[tauri::command]
pub async fn fetch_subscription(url: String) -> Result<share::ImportResult, String> {
    let url = validate_url(&url)?;
    let safe_url = url.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let body = fetch_text(&url).map_err(|e| redact(e, &url))?;
        Ok(share::import_text(&body))
    })
    .await
    .map_err(|e| redact(e.to_string(), &safe_url))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_subscription_urls() {
        assert_eq!(validate_url("  https://example.com/sub?token=abc  ").unwrap(), "https://example.com/sub?token=abc");
        assert!(validate_url("http://127.0.0.1:8080/sub").is_ok());
        assert!(validate_url("").is_err());
        assert!(validate_url("ftp://example.com/sub").is_err());
        assert!(validate_url("file:///C:/secret").is_err());
        assert!(validate_url("https://example.com/sub with space").is_err());
        assert!(validate_url(&format!("https://example.com/{}", "a".repeat(2100))).is_err());
    }

    #[test]
    fn redacts_url_and_token_from_errors() {
        let url = "https://sub.example.com:8443/sub/secret-token-123";
        let msg = format!("failed to connect to {url} (token secret-token-123 rejected)");
        let out = redact(msg, url);
        assert!(!out.contains("secret-token-123"), "token must be redacted: {out}");
        assert!(out.contains("<订阅地址>"));
    }
}
