//! Atualização automática pelas releases do GitHub (tauri-plugin-updater).
//! Verifica 15 s após abrir e a cada hora, baixa em segundo plano e instala quando a janela
//! principal não está à vista (bandeja ou minimizada), para não interromper o uso.
//! O usuário também pode instalar na hora ou escolher outra versão publicada.
//! Desativável em Configurações (auto_update). Emite "update" com o estado atual.
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

const FIRST_CHECK: Duration = Duration::from_secs(15);
const INTERVAL: Duration = Duration::from_secs(3600);
const REPO: &str = "Nickollasgarroio/WinSmartHome";

#[derive(Clone, Serialize, Default)]
pub struct Status {
    /// idle | checking | available | downloading | ready | installing | uptodate | error
    state: String,
    current: String,
    version: Option<String>,
    /// Novidades da versão encontrada
    notes: Option<String>,
    /// Build de desenvolvimento: só verifica, não instala
    dev: bool,
    pct: u64,
    error: Option<String>,
    /// Segundos desde 1970 da última verificação
    last_check: Option<u64>,
}

static STATUS: Mutex<Option<Status>> = Mutex::new(None);
static BUSY: Mutex<bool> = Mutex::new(false);
/// Pedido do usuário para instalar sem esperar a janela sair de vista.
static INSTALL_NOW: AtomicBool = AtomicBool::new(false);
/// Versão específica escolhida pelo usuário (pode ser anterior à atual).
static PICKED: Mutex<Option<String>> = Mutex::new(None);

fn set(app: &AppHandle, f: impl FnOnce(&mut Status)) {
    let mut g = STATUS.lock().unwrap();
    let s = g.get_or_insert_with(|| Status { state: "idle".into(), current: app.package_info().version.to_string(), dev: cfg!(debug_assertions), ..Default::default() });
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

/// Verifica, baixa e instala; se o usuário escolher outra versão no meio, segue para ela.
async fn run(app: &AppHandle) {
    {
        let mut b = BUSY.lock().unwrap();
        if *b {
            return;
        }
        *b = true;
    }
    loop {
        let picked = PICKED.lock().unwrap().take();
        if let Err(e) = check_download_install(app, picked).await {
            crate::log::error("update", format!("Update failed: {e}"));
            set(app, |s| { s.state = "error".into(); s.error = Some(e); });
        }
        // A trava é solta com PICKED na mão: um pedido novo nunca fica sem quem o atenda
        let picked = PICKED.lock().unwrap();
        if picked.is_none() {
            INSTALL_NOW.store(false, Ordering::SeqCst);
            *BUSY.lock().unwrap() = false;
            return;
        }
    }
}

/// Procura a versão mais nova ou, com `picked`, exatamente aquela.
async fn find(app: &AppHandle, picked: Option<&str>) -> Result<Option<Update>, String> {
    let updater = match picked {
        None => app.updater(),
        Some(v) => {
            let url = format!("https://github.com/{REPO}/releases/download/v{v}/latest.json").parse().map_err(|_| "Invalid version".to_string())?;
            app.updater_builder()
                .version_comparator(|current, release| release.version != current)
                .endpoints(vec![url])
                .and_then(|b| b.build())
        }
    };
    updater.map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())
}

async fn check_download_install(app: &AppHandle, picked: Option<String>) -> Result<(), String> {
    match &picked {
        Some(v) => crate::log::info("update", format!("Fetching version {v} chosen by the user (current {})", app.package_info().version)),
        None => crate::log::info("update", format!("Checking for updates (current {})", app.package_info().version)),
    }
    set(app, |s| { s.state = "checking".into(); s.error = None; s.last_check = Some(now()); });
    let Some(update) = find(app, picked.as_deref()).await? else {
        crate::log::info("update", "App is up to date");
        set(app, |s| { s.state = "uptodate".into(); s.version = None; s.notes = None; s.pct = 0; });
        return Ok(());
    };
    let version = update.version.clone();
    crate::log::info("update", format!("Version {version} found; downloading"));
    set(app, |s| { s.state = "downloading".into(); s.version = Some(version.clone()); s.notes = update.body.clone(); s.pct = 0; });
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
        if PICKED.lock().unwrap().is_some() {
            crate::log::info("update", format!("Version {version} discarded; the user chose another one"));
            return Ok(());
        }
        if picked.is_some() || INSTALL_NOW.load(Ordering::SeqCst) {
            break;
        }
        if !enabled(app) {
            crate::log::info("update", "Automatic updates disabled before install; update discarded");
            set(app, |s| { s.state = "idle".into(); s.version = None; s.notes = None; s.pct = 0; });
            return Ok(());
        }
        let out_of_view = app.get_webview_window("main")
            .map(|w| !w.is_visible().unwrap_or(false) || w.is_minimized().unwrap_or(false))
            .unwrap_or(true);
        if out_of_view {
            break;
        }
        tokio_sleep(Duration::from_secs(1)).await;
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
        let found = find(&app, None).await.map_err(|e| {
            crate::log::error("update", format!("Update check failed: {e}"));
            set(&app, |s| { s.state = "error".into(); s.error = Some(e.clone()); });
            e
        })?;
        let (v, notes) = found.map(|u| (Some(u.version), u.body)).unwrap_or_default();
        crate::log::info("update", match &v { Some(v) => format!("Update {v} available (automatic updates off)"), None => "App is up to date".into() });
        set(&app, |s| { s.state = if v.is_some() { "available".into() } else { "uptodate".into() }; s.version = v; s.notes = notes; });
        return Ok(());
    }
    let a = app.clone();
    tauri::async_runtime::spawn(async move { run(&a).await });
    Ok(())
}

/// Instala agora, sem esperar a janela sair de vista: a versão mais nova ou a escolhida.
/// Escolher uma versão anterior desliga a atualização automática, senão ela voltaria sozinha.
#[tauri::command]
pub async fn update_install(app: AppHandle, version: Option<String>) -> Result<(), String> {
    if cfg!(debug_assertions) {
        crate::log::warn("update", "Install requested in a development build; ignored");
        return Err(crate::i18n::t("rs.updDev"));
    }
    match version {
        None => {
            crate::log::info("update", "Immediate update requested");
            INSTALL_NOW.store(true, Ordering::SeqCst);
        }
        Some(v) => {
            let wanted = parts(&v).ok_or("Invalid version")?;
            crate::log::info("update", format!("Version {v} requested by the user"));
            if parts(&app.package_info().version.to_string()).is_some_and(|current| wanted < current) {
                let state = app.state::<crate::AppState>();
                let mut cfg = state.config.lock().unwrap();
                if cfg.auto_update {
                    cfg.auto_update = false;
                    cfg.save(&state.path)?;
                    crate::log::info("update", "Automatic updates off: an older version was chosen");
                }
            }
            *PICKED.lock().unwrap() = Some(v);
        }
    }
    let a = app.clone();
    tauri::async_runtime::spawn(async move { run(&a).await });
    Ok(())
}

/// Números de "X.Y.Z"; None para qualquer outro formato.
fn parts(v: &str) -> Option<[u64; 3]> {
    let n: Vec<u64> = v.split('.').map(|p| p.parse().ok()).collect::<Option<_>>()?;
    n.try_into().ok()
}

#[derive(Serialize)]
pub struct Published {
    version: String,
    /// Data ISO 8601 da publicação
    date: String,
    notes: String,
}

/// Versões publicadas no GitHub, da mais nova para a mais antiga.
#[tauri::command]
pub async fn update_versions() -> Result<Vec<Published>, String> {
    crate::log::info("update", "Listing published versions");
    let fetch = async {
        reqwest::Client::builder().user_agent("WinSmartHome").timeout(Duration::from_secs(15)).build()?
            .get(format!("https://api.github.com/repos/{REPO}/releases?per_page=20"))
            .send().await?.error_for_status()?.json::<serde_json::Value>().await
    };
    let list = fetch.await.map_err(|e: reqwest::Error| {
        crate::log::error("update", format!("Could not list versions: {e}"));
        e.to_string()
    })?;
    let out = published(&list);
    crate::log::info("update", format!("{} published versions found", out.len()));
    Ok(out)
}

/// Só versões finais que o atualizador consegue instalar (com latest.json).
fn published(list: &serde_json::Value) -> Vec<Published> {
    list.as_array().into_iter().flatten()
        .filter(|r| r["draft"] != true && r["prerelease"] != true)
        .filter(|r| r["assets"].as_array().is_some_and(|a| a.iter().any(|x| x["name"] == "latest.json")))
        .filter_map(|r| {
            let version = r["tag_name"].as_str()?.strip_prefix('v')?.to_string();
            parts(&version)?;
            Some(Published { version, date: r["published_at"].as_str().unwrap_or_default().into(), notes: r["body"].as_str().unwrap_or_default().into() })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_order_is_numeric() {
        assert!(parts("0.1.9") < parts("0.1.10"));
        assert_eq!(parts("0.1"), None);
        assert_eq!(parts("0.1.2/../x"), None);
    }

    #[test]
    fn lists_only_installable_releases() {
        let asset = serde_json::json!([{ "name": "latest.json" }]);
        let list = serde_json::json!([
            { "tag_name": "v0.1.3", "draft": true, "prerelease": false, "assets": asset },
            { "tag_name": "v0.1.2", "draft": false, "prerelease": false, "assets": asset, "published_at": "2026-12-23T00:00:00Z", "body": "- x" },
            { "tag_name": "v0.1.1", "draft": false, "prerelease": false, "assets": [] },
        ]);
        let v: Vec<_> = published(&list).into_iter().map(|p| p.version).collect();
        assert_eq!(v, ["0.1.2"]);
    }
}
