//! Gerência do Ollama local: detectar, iniciar, instalar, desinstalar e baixar/remover modelos.
//! O `ollama serve` iniciado pelo app fica preso a ele (proc_guard) e o próprio Ollama
//! descarrega o modelo da memória após 5 min sem uso.
use serde::Serialize;
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

pub const URL: &str = "http://127.0.0.1:11434";

fn install_dir() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("Programs").join("Ollama"))
}

/// Caminho do ollama.exe (pasta padrão do instalador ou PATH).
pub fn exe() -> Option<PathBuf> {
    if let Some(p) = install_dir().map(|d| d.join("ollama.exe")).filter(|p| p.exists()) {
        return Some(p);
    }
    let out = crate::proc_guard::hidden("where").arg("ollama").output().ok()?;
    String::from_utf8_lossy(&out.stdout).lines().next().map(|l| PathBuf::from(l.trim())).filter(|p| p.exists())
}

fn client(timeout: u64) -> reqwest::Client {
    reqwest::Client::builder().timeout(Duration::from_secs(timeout)).build().unwrap_or_default()
}

pub async fn running() -> bool {
    client(2).get(format!("{URL}/api/version")).send().await.map(|r| r.status().is_success()).unwrap_or(false)
}

/// Inicia o servidor em segundo plano se estiver instalado e parado.
pub async fn ensure_running() -> Result<(), String> {
    if running().await {
        return Ok(());
    }
    let exe = exe().ok_or("Ollama não está instalado.")?;
    let child = crate::proc_guard::hidden(&exe)
        .arg("serve")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| format!("Falha ao iniciar o Ollama: {e}"))?;
    crate::proc_guard::attach(&child);
    for _ in 0..40 {
        let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(Duration::from_millis(250))).await;
        if running().await {
            crate::log::info("ollama", "Servidor iniciado pelo app");
            return Ok(());
        }
    }
    Err("O Ollama não respondeu após iniciar.".into())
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
        let dest = std::env::temp_dir().join("OllamaSetup.exe");
        crate::downloads::to_file(&app, "ollama_setup_windows", &dest, "Ollama").await?;
        crate::log::info("ollama", "Instalando");
        let d = dest.clone();
        let st = tauri::async_runtime::spawn_blocking(move || {
            crate::proc_guard::hidden(&d).args(["/VERYSILENT", "/NORESTART", "/SUPPRESSMSGBOXES"]).status()
        })
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("Falha ao executar o instalador: {e}"))?;
        let _ = std::fs::remove_file(&dest);
        if !st.success() {
            return Err(format!("O instalador do Ollama falhou ({st})."));
        }
        // O instalador abre o app de bandeja do Ollama; o servidor dele já serve o app.
    }
    ensure_running().await
}

/// Desinstala o Ollama. Com `remove_models`, apaga também os modelos baixados.
#[tauri::command]
pub async fn ollama_uninstall(remove_models: bool) -> Result<(), String> {
    for img in ["ollama app.exe", "ollama.exe"] {
        let _ = crate::proc_guard::hidden("taskkill").args(["/IM", img, "/F"]).status();
    }
    let unins = install_dir().map(|d| d.join("unins000.exe")).filter(|p| p.exists())
        .ok_or("Desinstalador do Ollama não encontrado. Remova pelo Painel de Controle.")?;
    let st = tauri::async_runtime::spawn_blocking(move || {
        crate::proc_guard::hidden(&unins).args(["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"]).status()
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    if !st.success() {
        return Err(format!("O desinstalador do Ollama falhou ({st})."));
    }
    if remove_models {
        if let Some(home) = std::env::var_os("USERPROFILE") {
            let _ = std::fs::remove_dir_all(PathBuf::from(home).join(".ollama").join("models"));
        }
    }
    crate::log::info("ollama", "Desinstalado");
    Ok(())
}

/// Baixa um modelo, emitindo "ollama-pull" { model, status, pct }.
#[tauri::command]
pub async fn ollama_pull(app: AppHandle, model: String) -> Result<(), String> {
    ensure_running().await?;
    crate::log::info("ollama", format!("Baixando modelo {model}"));
    let res = reqwest::Client::new()
        .post(format!("{URL}/api/pull"))
        .json(&serde_json::json!({ "model": model, "stream": true }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("Falha ao baixar o modelo ({}).", res.status()));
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
            if pct != last_pct || total == 0 {
                last_pct = pct;
                let _ = app.emit("ollama-pull", serde_json::json!({ "model": model, "status": status, "pct": pct }));
            }
        }
    }
    crate::log::info("ollama", format!("Modelo {model} instalado"));
    Ok(())
}

#[tauri::command]
pub async fn ollama_delete(model: String) -> Result<(), String> {
    let res = client(30)
        .delete(format!("{URL}/api/delete"))
        .json(&serde_json::json!({ "model": model }))
        .send()
        .await
        .map_err(|_| "Ollama indisponível.")?;
    if !res.status().is_success() {
        return Err(format!("Falha ao remover o modelo ({}).", res.status()));
    }
    crate::log::info("ollama", format!("Modelo {model} removido"));
    Ok(())
}
