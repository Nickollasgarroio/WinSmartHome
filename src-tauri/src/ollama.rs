//! Gerência do Ollama local: detectar, iniciar, instalar, desinstalar e baixar/remover modelos.
//! O `ollama serve` iniciado pelo app fica preso a ele (proc_guard) e o próprio Ollama
//! descarrega o modelo da memória após o tempo configurado sem uso (padrão 30 min).
use serde::Serialize;
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

pub const URL: &str = "http://127.0.0.1:11434";

/// Pasta padrão do instalador do Ollama (instalações anteriores ou feitas fora do app).
fn default_install_dir() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("Programs").join("Ollama"))
}

/// Caminho do ollama.exe: pasta do app (data\ollama\app), pasta padrão do Ollama ou PATH.
pub fn exe() -> Option<PathBuf> {
    let candidates = [crate::paths::get().ollama_app.clone(), default_install_dir()];
    if let Some(p) = candidates.into_iter().flatten().map(|d| d.join("ollama.exe")).find(|p| p.exists()) {
        return Some(p);
    }
    let out = crate::proc_guard::hidden("where").arg("ollama").output().ok()?;
    String::from_utf8_lossy(&out.stdout).lines().next().map(|l| PathBuf::from(l.trim())).filter(|p| p.exists())
}

fn client(timeout: u64) -> reqwest::Client {
    reqwest::Client::builder().timeout(Duration::from_secs(timeout)).build().unwrap_or_default()
}

/// O instalador põe o Ollama na inicialização do Windows; o WinSmartHome já o inicia quando abre.
pub fn remove_startup_shortcut() {
    let Some(appdata) = std::env::var_os("APPDATA") else { return };
    let lnk = PathBuf::from(appdata).join(r"Microsoft\Windows\Start Menu\Programs\Startup\Ollama.lnk");
    if lnk.exists() {
        match std::fs::remove_file(&lnk) {
            Ok(()) => crate::log::info("ollama", "Windows startup shortcut removed"),
            Err(e) => crate::log::warn("ollama", format!("Could not remove startup shortcut: {e}")),
        }
    }
}

pub async fn running() -> bool {
    client(2).get(format!("{URL}/api/version")).send().await.map(|r| r.status().is_success()).unwrap_or(false)
}

/// Inicia o servidor em segundo plano se estiver instalado e parado.
pub async fn ensure_running() -> Result<(), String> {
    if running().await {
        crate::log::debug("ollama", "Server already running");
        return Ok(());
    }
    crate::log::info("ollama", "Starting server");
    let exe = exe().ok_or_else(|| crate::i18n::t("rs.ollamaNotInstalled"))?;
    let mut cmd = crate::proc_guard::hidden(&exe);
    cmd.arg("serve");
    // Modelos na pasta do app (data\ollama\models) quando instalado pelo instalador
    if let Some(models) = &crate::paths::get().ollama_models {
        cmd.env("OLLAMA_MODELS", models);
    }
    let child = cmd
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| crate::i18n::tf("rs.ollamaStartFail", &[("error", &e)]))?;
    crate::proc_guard::attach(&child);
    for _ in 0..40 {
        let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(Duration::from_millis(250))).await;
        if running().await {
            crate::log::info("ollama", "Server started by the app");
            return Ok(());
        }
    }
    Err(crate::i18n::t("rs.ollamaNoResponse"))
}

#[derive(Serialize)]
pub struct Model {
    name: String,
    size: u64,
}

#[derive(Serialize)]
pub struct Status {
    installed: bool,
    running: bool,
    models: Vec<Model>,
}

#[tauri::command]
pub async fn ollama_status() -> Status {
    let installed = exe().is_some();
    let running = running().await;
    let mut models = Vec::new();
    if running {
        if let Ok(r) = client(5).get(format!("{URL}/api/tags")).send().await {
            if let Ok(v) = r.json::<serde_json::Value>().await {
                for m in v["models"].as_array().into_iter().flatten() {
                    models.push(Model {
                        name: m["name"].as_str().unwrap_or_default().to_string(),
                        size: m["size"].as_u64().unwrap_or(0),
                    });
                }
            }
        }
    }
    Status { installed: installed || running, running, models }
}

#[tauri::command]
pub async fn ollama_start() -> Result<(), String> {
    ensure_running().await
}

/// Baixa o instalador oficial e instala sem janelas.
#[tauri::command]
pub async fn ollama_install(app: AppHandle) -> Result<(), String> {
    if exe().is_none() {
        let dest = crate::paths::get().downloads.join("OllamaSetup.exe");
        crate::downloads::to_file(&app, "ollama_setup_windows", &dest, "Ollama").await?;
        let target = crate::paths::get().ollama_app.clone();
        crate::log::info("ollama", format!("Installing to {}", target.as_ref().map(|p| p.display().to_string()).unwrap_or_else(|| "default folder".into())));
        let d = dest.clone();
        let st = tauri::async_runtime::spawn_blocking(move || {
            let mut cmd = crate::proc_guard::hidden(&d);
            cmd.args(["/VERYSILENT", "/NORESTART", "/SUPPRESSMSGBOXES"]);
            if let Some(dir) = target {
                cmd.arg(format!("/DIR={}", dir.display()));
            }
            cmd.status()
        })
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| crate::i18n::tf("rs.installerRunFail", &[("error", &e)]))?;
        let _ = std::fs::remove_file(&dest);
        if !st.success() {
            return Err(crate::i18n::tf("rs.installerFail", &[("status", &st)]));
        }
        // O instalador abre a janela do Ollama; o WinSmartHome usa só o servidor.
        let _ = crate::proc_guard::hidden("taskkill").args(["/IM", "ollama app.exe", "/F"]).status();
        let _ = crate::proc_guard::hidden("taskkill").args(["/IM", "ollama.exe", "/F"]).status();
        crate::log::info("ollama", "Installed; Ollama window closed");
        remove_startup_shortcut();
    }
    ensure_running().await
}

/// Desinstala o Ollama. Com `remove_models`, apaga também os modelos baixados.
#[tauri::command]
pub async fn ollama_uninstall(remove_models: bool) -> Result<(), String> {
    crate::log::info("ollama", format!("Uninstalling (remove models: {})", if remove_models { "yes" } else { "no" }));
    for img in ["ollama app.exe", "ollama.exe"] {
        let _ = crate::proc_guard::hidden("taskkill").args(["/IM", img, "/F"]).status();
    }
    let unins = exe().and_then(|e| e.parent().map(|d| d.join("unins000.exe"))).filter(|p| p.exists())
        .ok_or_else(|| crate::i18n::t("rs.uninstallerMissing"))?;
    let st = tauri::async_runtime::spawn_blocking(move || {
        crate::proc_guard::hidden(&unins).args(["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"]).status()
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    if !st.success() {
        return Err(crate::i18n::tf("rs.uninstallerFail", &[("status", &st)]));
    }
    if remove_models {
        let dir = crate::paths::get().ollama_models.clone()
            .or_else(|| std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".ollama").join("models")));
        if let Some(dir) = dir {
            match std::fs::remove_dir_all(&dir) {
                Ok(()) => crate::log::info("ollama", format!("Models removed from {}", dir.display())),
                Err(e) => crate::log::warn("ollama", format!("Could not remove models at {}: {e}", dir.display())),
            }
            if crate::paths::get().ollama_models.is_some() {
                let _ = std::fs::create_dir_all(&dir);
            }
        }
    }
    crate::log::info("ollama", "Uninstalled");
    Ok(())
}

/// Baixa um modelo, emitindo "ollama-pull" { model, status, pct }.
#[tauri::command]
pub async fn ollama_pull(app: AppHandle, model: String) -> Result<(), String> {
    ensure_running().await?;
    crate::log::info("ollama", format!("Downloading model {model}"));
    let res = reqwest::Client::new()
        .post(format!("{URL}/api/pull"))
        .json(&serde_json::json!({ "model": model, "stream": true }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(crate::i18n::tf("rs.modelDownloadFail", &[("status", &res.status())]));
    }
    let mut res = res;
    let mut buf = Vec::<u8>::new();
    let mut last_pct = u64::MAX;
    while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
        buf.extend_from_slice(&chunk);
        while let Some(i) = buf.iter().position(|&b| b == b'\n') {
            let line: Vec<u8> = buf.drain(..=i).collect();
            let Ok(v) = serde_json::from_slice::<serde_json::Value>(&line) else { continue };
            if let Some(e) = v["error"].as_str() {
                return Err(format!("Ollama: {e}"));
            }
            let status = v["status"].as_str().unwrap_or_default();
            let (done, total) = (v["completed"].as_u64().unwrap_or(0), v["total"].as_u64().unwrap_or(0));
            let pct = if total > 0 { done * 100 / total } else { 0 };
            if total > 0 && (pct / 10 != last_pct / 10 || last_pct == u64::MAX) {
                crate::log::info("ollama", format!("Model {model}: {status} {pct}%"));
            } else if total == 0 && !status.is_empty() {
                crate::log::debug("ollama", format!("Model {model}: {status}"));
            }
            if pct != last_pct || total == 0 {
                last_pct = pct;
                let _ = app.emit("ollama-pull", serde_json::json!({ "model": model, "status": status, "pct": pct }));
            }
        }
    }
    crate::log::info("ollama", format!("Model {model} installed"));
    Ok(())
}

#[tauri::command]
pub async fn ollama_delete(model: String) -> Result<(), String> {
    let res = client(30)
        .delete(format!("{URL}/api/delete"))
        .json(&serde_json::json!({ "model": model }))
        .send()
        .await
        .map_err(|_| crate::i18n::t("rs.ollamaUnavailableShort"))?;
    if !res.status().is_success() {
        return Err(crate::i18n::tf("rs.modelRemoveFail", &[("status", &res.status())]));
    }
    crate::log::info("ollama", format!("Model {model} removed"));
    Ok(())
}

/// Carrega o modelo na memória antes do primeiro pedido. A primeira carga após iniciar
/// o Ollama pode levar mais de um minuto (inicialização da GPU); depois cai para segundos.
#[tauri::command]
pub async fn ollama_warm(app: AppHandle, model: String) -> Result<(), String> {
    if model.trim().is_empty() {
        return Ok(());
    }
    ensure_running().await?;
    let keep = crate::engines::idle_secs("ollama") / 60;
    if model_loaded(&model).await {
        crate::engines::set(&app, "ollama", "ready", 0);
    } else {
        crate::engines::set(&app, "ollama", "loading", 10_000);
    }
    crate::log::info("ollama", format!("Loading model {model} into memory (kept {keep} min when idle)"));
    let t0 = std::time::Instant::now();
    let res = client(300)
        .post(format!("{URL}/api/generate"))
        .json(&serde_json::json!({ "model": model, "keep_alive": format!("{}s", crate::engines::idle_secs("ollama")) }))
        .send()
        .await
        .map_err(|e| { crate::log::error("ollama", format!("Failed to load {model}: {e}")); e.to_string() })?;
    if !res.status().is_success() {
        crate::log::error("ollama", format!("Failed to load {model} ({})", res.status()));
        return Err(crate::i18n::tf("rs.modelLoadFail", &[("status", &res.status())]));
    }
    crate::log::info("ollama", format!("Model {model} ready in {} s", t0.elapsed().as_secs()));
    crate::engines::set(&app, "ollama", "ready", 0);
    Ok(())
}

/// O modelo já está na memória do Ollama?
pub async fn model_loaded(model: &str) -> bool {
    let Ok(r) = client(2).get(format!("{URL}/api/ps")).send().await else { return false };
    let v: serde_json::Value = r.json().await.unwrap_or_default();
    v["models"].as_array().into_iter().flatten().any(|m| m["name"] == model || m["model"] == model)
}

/// Texto livre do modelo local (ex.: resumo de notícias).
pub async fn complete(model: &str, system: &str, prompt: &str) -> Result<String, String> {
    if model.is_empty() {
        return Err(crate::i18n::t("rs.aiNoModel"));
    }
    ensure_running().await?;
    let t0 = std::time::Instant::now();
    crate::log::info("ollama", format!("Text request to {model} ({} chars)", prompt.chars().count()));
    let client = reqwest::Client::builder().no_proxy().timeout(Duration::from_secs(180)).build().map_err(|e| e.to_string())?;
    let res = client.post(format!("{URL}/api/generate"))
        .json(&serde_json::json!({ "model": model, "system": system, "prompt": prompt, "stream": false, "keep_alive": format!("{}s", crate::engines::idle_secs("ollama")) }))
        .send().await.map_err(|_| crate::i18n::t("rs.ollamaUnavailable"))?;
    if !res.status().is_success() {
        crate::log::error("ollama", format!("Text request failed ({})", res.status()));
        return Err(crate::i18n::tf("rs.ollamaError", &[("status", &res.status())]));
    }
    let v: serde_json::Value = res.json().await.map_err(|_| crate::i18n::t("rs.ollamaInvalid"))?;
    crate::log::info("ollama", format!("Text answer in {} ms", t0.elapsed().as_millis()));
    v["response"].as_str().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).ok_or_else(|| crate::i18n::t("rs.ollamaEmpty"))
}
