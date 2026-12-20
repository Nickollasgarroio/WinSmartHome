//! Downloads à prova de mudanças de link.
//! Cada item tem várias fontes (URL direta ou busca em releases do GitHub por padrão de nome),
//! tentadas em ordem. O manifesto embutido (downloads.json na raiz do repo) pode ser atualizado
//! remotamente via `update_urls`, sem precisar de nova versão do app.
use serde_json::Value;
use std::io::Write;
use std::path::Path;
use tauri::{AppHandle, Emitter};

const EMBEDDED: &str = include_str!("../../downloads.json");

pub fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("WinSmartHome")
        .connect_timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())
}

pub fn progress(app: &AppHandle, stage: &str, pct: u64) {
    let _ = app.emit("voice-install", serde_json::json!({ "stage": stage, "pct": pct }));
}

/// Manifesto remoto (se houver e for pelo menos tão novo quanto o embutido), senão o embutido.
async fn manifest(http: &reqwest::Client) -> Value {
    let embedded: Value = serde_json::from_str(EMBEDDED).expect("downloads.json válido");
    let min_version = embedded["version"].as_u64().unwrap_or(0);
    for url in embedded["update_urls"].as_array().cloned().unwrap_or_default() {
        let Some(url) = url.as_str() else { continue };
        let Ok(res) = http.get(url).send().await else { continue };
        if let Ok(remote) = res.json::<Value>().await {
            if remote["assets"].is_object() && remote["version"].as_u64().unwrap_or(0) >= min_version {
                crate::log::info("download", format!("Using remote manifest: {url}"));
                return remote;
            }
        }
    }
    embedded
}

/// Glob simples: `*` casa qualquer sequência.
fn glob(pattern: &str, name: &str) -> bool {
    let parts: Vec<&str> = pattern.split('*').collect();
    let mut rest = name;
    for (i, part) in parts.iter().enumerate() {
        if i == 0 {
            let Some(r) = rest.strip_prefix(part) else { return false };
            rest = r;
        } else if i == parts.len() - 1 {
            return rest.ends_with(part);
        } else {
            let Some(pos) = rest.find(part) else { return false };
            rest = &rest[pos + part.len()..];
        }
    }
    rest.is_empty()
}

/// Procura nas releases (inclusive pré-releases) o primeiro arquivo que casa com o padrão.
async fn github_asset(http: &reqwest::Client, repo: &str, pattern: &str) -> Option<String> {
    let url = format!("https://api.github.com/repos/{repo}/releases?per_page=30");
    let releases: Value = http.get(url).send().await.ok()?.json().await.ok()?;
    releases.as_array()?.iter().flat_map(|r| r["assets"].as_array().cloned().unwrap_or_default()).find_map(|a| {
        let name = a["name"].as_str()?;
        glob(pattern, name).then(|| a["browser_download_url"].as_str().map(String::from)).flatten()
    })
}

async fn source_urls(http: &reqwest::Client, key: &str) -> Result<Vec<String>, String> {
    let m = manifest(http).await;
    let sources = m["assets"][key].as_array().cloned().ok_or_else(|| crate::i18n::tf("rs.unknownDownload", &[("key", &key)]))?;
    let mut urls = Vec::new();
    for s in sources {
        if let Some(u) = s["url"].as_str() {
            urls.push(u.to_string());
        } else if let (Some(repo), Some(pat)) = (s["github"].as_str(), s["pattern"].as_str()) {
            match github_asset(http, repo, pat).await {
                Some(u) => urls.push(u),
                None => crate::log::warn("download", format!("GitHub {repo}: no file matching \"{pat}\"")),
            }
        }
    }
    if urls.is_empty() {
        return Err(crate::i18n::tf("rs.noSource", &[("key", &key)]));
    }
    Ok(urls)
}

async fn fetch<F: FnMut(&[u8]) -> Result<(), String>>(app: &AppHandle, http: &reqwest::Client, url: &str, stage: &str, mut sink: F) -> Result<(), String> {
    let mut res = http.get(url).send().await.map_err(|e| crate::i18n::tf("rs.downloadFail", &[("error", &e)]))?;
    if !res.status().is_success() {
        return Err(crate::i18n::tf("rs.downloadFailStatus", &[("status", &res.status()), ("url", &url)]));
    }
    let total = res.content_length().unwrap_or(0);
    let (mut got, mut last) = (0u64, u64::MAX);
    while let Some(chunk) = res.chunk().await.map_err(|e| crate::i18n::tf("rs.downloadFail", &[("error", &e)]))? {
        sink(&chunk)?;
        got += chunk.len() as u64;
        let pct = if total > 0 { got * 100 / total } else { 0 };
        if pct != last {
            if pct / 10 != last / 10 || last == u64::MAX {
                crate::log::info("download", format!("{stage}: {pct}% ({} of {} MB)", got / 1_048_576, total / 1_048_576));
            }
            last = pct;
            progress(app, stage, pct);
        }
    }
    if total > 0 && got < total {
        return Err(crate::i18n::t("rs.downloadIncomplete"));
    }
    Ok(())
}

/// Baixa o item para a memória, tentando cada fonte em ordem.
pub async fn bytes(app: &AppHandle, key: &str, stage: &str) -> Result<Vec<u8>, String> {
    let http = http_client()?;
    let mut last_err = String::new();
    for url in source_urls(&http, key).await? {
        let mut buf = Vec::new();
        crate::log::info("download", format!("{stage}: {url}"));
        match fetch(app, &http, &url, stage, |c| { buf.extend_from_slice(c); Ok(()) }).await {
            Ok(()) => {
                crate::log::info("download", format!("{stage}: done ({} MB)", buf.len() / 1_048_576));
                return Ok(buf);
            }
            Err(e) => {
                crate::log::warn("download", format!("{stage}: source failed, trying next: {e}"));
                last_err = e
            }
        }
    }
    Err(last_err)
}

/// Baixa o item direto para um arquivo (via .part), tentando cada fonte em ordem.
pub async fn to_file(app: &AppHandle, key: &str, dest: &Path, stage: &str) -> Result<(), String> {
    let http = http_client()?;
    let tmp = dest.with_extension("part");
    let mut last_err = String::new();
    for url in source_urls(&http, key).await? {
        crate::log::info("download", format!("{stage}: {url}"));
        let mut f = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
        let res = fetch(app, &http, &url, stage, |c| f.write_all(c).map_err(|e| e.to_string())).await;
        drop(f);
        match res {
            Ok(()) => {
                crate::log::info("download", format!("{stage}: done"));
                return std::fs::rename(&tmp, dest).map_err(|e| e.to_string());
            }
            Err(e) => {
                crate::log::warn("download", format!("{stage}: source failed, trying next: {e}"));
                last_err = e
            }
        }
    }
    let _ = std::fs::remove_file(&tmp);
    Err(last_err)
}

#[cfg(test)]
mod tests {
    use super::glob;

    #[test]
    fn glob_patterns() {
        assert!(glob("whisper-bin-x64.zip", "whisper-bin-x64.zip"));
        assert!(!glob("whisper-bin-x64.zip", "whisper-blas-bin-x64.zip"));
        assert!(glob("whisper-*cu*-12*x64.zip", "whisper-bin-win-cuda-12.4.0-x64.zip"));
        assert!(glob("whisper-*cu*-12*x64.zip", "whisper-cublas-12.4.0-bin-x64.zip"));
        assert!(!glob("whisper-*cu*-12*x64.zip", "whisper-bin-win-cuda-11.8.0-x64.zip"));
        assert!(glob("vosk-win64-*.zip", "vosk-win64-0.3.45.zip"));
        assert!(serde_json::from_str::<serde_json::Value>(super::EMBEDDED).is_ok());
    }
}
