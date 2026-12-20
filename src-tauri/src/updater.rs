//! Atualização automática pelas releases do GitHub (tauri-plugin-updater).
//! Verifica 1 min após abrir e a cada 6 h, baixa em segundo plano e instala quando a janela
//! principal não está à vista (bandeja ou minimizada), para não interromper o uso.
//! Desativável em Configurações (auto_update). Emite "update" com o estado atual.
use serde::Serialize;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::UpdaterExt;

const FIRST_CHECK: Duration = Duration::from_secs(60);
const INTERVAL: Duration = Duration::from_secs(6 * 3600);

#[derive(Clone, Serialize, Default)]
pub struct Status {
    /// idle | checking | available | downloading | ready | installing | uptodate | error
    state: String,
    current: String,
    version: Option<String>,
    pct: u64,
    error: Option<String>,
    /// Segundos desde 1970 da última verificação
    last_check: Option<u64>,
}

static STATUS: Mutex<Option<Status>> = Mutex::new(None);
static BUSY: Mutex<bool> = Mutex::new(false);

fn set(app: &AppHandle, f: impl FnOnce(&mut Status)) {
    let mut g = STATUS.lock().unwrap();
    let s = g.get_or_insert_with(|| Status { state: "idle".into(), current: env!("CARGO_PKG_VERSION").into(), ..Default::default() });
    f(s);
    let _ = app.emit("update", s.clone());
}

fn enabled(app: &AppHandle) -> bool {
    app.state::<crate::AppState>().config.lock().unwrap().auto_update
}

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Inicia o ciclo de verificação em segundo plano.
pub fn start(app: &AppHandle) {
    set(app, |_| {});
    // Build de desenvolvimento: não instala releases por cima (verificação manual só informa)
    if cfg!(debug_assertions) {
        crate::log::info("update", "Development build; automatic updates are off");
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio_sleep(FIRST_CHECK).await;
        loop {
            if enabled(&app) {
                run(&app).await;
            } else {
                crate::log::debug("update", "Automatic updates disabled; skipping check");
            }
            tokio_sleep(INTERVAL).await;
        }
    });
}

async fn tokio_sleep(d: Duration) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(d)).await;
}

/// Verifica, baixa e instala; devolve sem erro se não houver versão nova.
async fn run(app: &AppHandle) {
    {
        let mut b = BUSY.lock().unwrap();
        if *b {
            return;
        }
        *b = true;
    }
    if let Err(e) = check_download_install(app).await {
        crate::log::error("update", format!("Update failed: {e}"));
        set(app, |s| { s.state = "error".into(); s.error = Some(e); });
    }
    *BUSY.lock().unwrap() = false;
}

async fn check_download_install(app: &AppHandle) -> Result<(), String> {
    crate::log::info("update", format!("Checking for updates (current {})", env!("CARGO_PKG_VERSION")));
    set(app, |s| { s.state = "checking".into(); s.error = None; s.last_check = Some(now()); });
    let updater = app.updater().map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        crate::log::info("update", "App is up to date");
        set(app, |s| { s.state = "uptodate".into(); s.version = None; s.pct = 0; });
        return Ok(());
    };
    let version = update.version.clone();
    crate::log::info("update", format!("Update {version} found; downloading"));
    set(app, |s| { s.state = "downloading".into(); s.version = Some(version.clone()); s.pct = 0; });
    let mut got: u64 = 0;
    let mut last_mark: u64 = 0;
    let progress_app = app.clone();
    let bytes = update
        .download(
            move |chunk, total| {
                got += chunk as u64;
                if let Some(total) = total.filter(|t| *t > 0) {
                    let pct = (got * 100 / total).min(100);
                    let mark = pct / 10 * 10;
                    if mark > last_mark && mark < 100 {
                        last_mark = mark;
                        crate::log::info("update", format!("Download {mark}%"));
                        set(&progress_app, |s| s.pct = mark);
                    }
                }
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    crate::log::info("update", format!("Download 100% ({} KB); waiting for the main window to be out of view to install", bytes.len() / 1024));
    set(app, |s| { s.state = "ready".into(); s.pct = 100; });
    // Instala quando a janela principal estiver oculta ou minimizada (ou se a opção for desligada, desiste)
    loop {
        if !enabled(app) {
            crate::log::info("update", "Automatic updates disabled before install; update discarded");
            set(app, |s| { s.state = "idle".into(); s.version = None; s.pct = 0; });
            return Ok(());
        }
        let out_of_view = app.get_webview_window("main")
            .map(|w| !w.is_visible().unwrap_or(false) || w.is_minimized().unwrap_or(false))
            .unwrap_or(true);
        if out_of_view {
            break;
        }
        tokio_sleep(Duration::from_secs(60)).await;
    }
    crate::log::info("update", format!("Installing update {version}; the app will restart"));
    set(app, |s| s.state = "installing".into());
    update.install(bytes).map_err(|e| e.to_string())?;
    // No Windows o instalador assume daqui e o processo é encerrado
    crate::log::info("update", "Installer started");
    Ok(())
}

#[tauri::command]
pub fn update_status(app: AppHandle) -> Status {
    set(&app, |_| {});
    STATUS.lock().unwrap().clone().unwrap_or_default()
}

/// Verificação manual (botão em Configurações), mesmo com a opção automática desligada.
#[tauri::command]
pub async fn update_check_now(app: AppHandle) -> Result<(), String> {
    crate::log::info("update", "Manual update check requested");
    if !enabled(&app) || cfg!(debug_assertions) {
        // Sem automático (ou build de desenvolvimento): só verifica, sem baixar nem instalar
        set(&app, |s| { s.state = "checking".into(); s.error = None; s.last_check = Some(now()); });
        let updater = app.updater().map_err(|e| e.to_string())?;
        let found = updater.check().await.map_err(|e| {
            crate::log::error("update", format!("Update check failed: {e}"));
            set(&app, |s| { s.state = "error".into(); s.error = Some(e.to_string()); });
            e.to_string()
        })?;
        let v = found.map(|u| u.version);
        crate::log::info("update", match &v { Some(v) => format!("Update {v} available (automatic updates off)"), None => "App is up to date".into() });
        set(&app, |s| { s.state = if v.is_some() { "available".into() } else { "uptodate".into() }; s.version = v; });
        return Ok(());
    }
    let a = app.clone();
    tauri::async_runtime::spawn(async move { run(&a).await });
    Ok(())
}
