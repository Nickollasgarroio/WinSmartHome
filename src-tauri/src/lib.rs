mod ai;
mod config;
mod downloads;
mod engines;
mod i18n;
mod lg;
mod ollama;
mod log;
mod news;
mod pairing;
mod paths;
mod proc_guard;
mod resources;
mod scheduler;
mod pc;
mod tts;
mod tuya;
mod updater;
mod voice;
mod weather;

use config::AppConfig;
use serde_json::Value;
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

struct AppState {
    config: Mutex<AppConfig>,
    path: PathBuf,
    tuya: tuya::TuyaClient,
    lg: lg::LgClient,
    voice_dir: PathBuf,
    voice: Mutex<Option<voice::VoiceHandle>>,
    hints: Arc<Mutex<String>>,
    installing: AtomicBool,
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Atalho global: mostra a janela e avisa o frontend (ou esconde se já está em foco).
fn on_hotkey(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let visible = w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false);
        if visible && w.is_focused().unwrap_or(false) {
            let _ = w.hide();
        } else {
            show_main(app);
            let _ = app.emit("hotkey", ());
        }
    }
}

fn register_hotkey(app: &AppHandle, hotkey: &str) -> Result<(), String> {
    let gs = app.global_shortcut();
    gs.unregister_all().map_err(|e| e.to_string())?;
    if !hotkey.trim().is_empty() {
        gs.register(hotkey).map_err(|e| crate::i18n::tf("rs.hotkeyInvalid", &[("hotkey", &hotkey), ("error", &e)]))?;
    }
    Ok(())
}

/// Card flutuante acima da taskbar (canto inferior direito da área de trabalho).
fn show_overlay(app: &AppHandle) {
    let Some(w) = app.get_webview_window("overlay") else { return };
    if let Ok(Some(m)) = w.current_monitor().or_else(|_| w.primary_monitor()) {
        let area = m.work_area();
        let size = w.outer_size().unwrap_or(tauri::PhysicalSize::new(440, 112));
        let margin = (16.0 * m.scale_factor()) as i32;
        let x = area.position.x + area.size.width as i32 - size.width as i32 - margin;
        let y = area.position.y + area.size.height as i32 - size.height as i32 - margin;
        let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
    }
    let _ = w.set_always_on_top(true);
    let _ = w.show();
}

/// Palavra-chave ouvida: se a janela principal não está à vista, mostra o card.
fn on_wake(app: &AppHandle) {
    let show = app.state::<AppState>().config.lock().unwrap().show_on_wake;
    let main_visible = app
        .get_webview_window("main")
        .map(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false))
        .unwrap_or(false);
    if show && !main_visible {
        show_overlay(app);
    }
}

fn start_voice(app: &AppHandle, wake: bool) -> voice::VoiceHandle {
    let state = app.state::<AppState>();
    let cfg = state.config.lock().unwrap().clone();
    let opts = voice::VoiceOptions { wake_words: cfg.wake_words.into_iter().take(1).collect(), language: cfg.language, gpu: cfg.gpu, hints: state.hints.clone() };
    voice::start(app.clone(), state.voice_dir.clone(), opts, move |app| {
        if wake {
            on_wake(app);
        }
    })
}

/// (Re)inicia ou para a escuta conforme a config.
fn apply_voice(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let enabled = state.config.lock().unwrap().voice_enabled;
    let mut slot = state.voice.lock().unwrap();
    *slot = None; // para a engine anterior
    if !enabled || !voice::is_installed(&state.voice_dir) {
        log::info("voice", if enabled { "Voice not installed, listening off" } else { "Wake word listening disabled" });
        let _ = app.emit("voice-state", "off");
        return Ok(());
    }
    log::info("voice", "Starting voice engine (wake word listening)");
    *slot = Some(start_voice(app, true));
    Ok(())
}

#[derive(serde::Serialize)]
struct VoiceStatus {
    installed: bool,
    /// Variante do Whisper em uso ("cuda" | "cpu"), se houver
    whisper_variant: Option<String>,
    /// Variante que a preferência atual pede
    preferred_variant: String,
    cuda_available: bool,
    running: bool,
    /// Abrindo o microfone e o modelo
    loading: bool,
    installing: bool,
}

/// Tempo sem uso até liberar os modelos; salvo na config e aplicado na hora.
#[tauri::command]
fn set_idle_minutes(state: State<AppState>, minutes: u32) -> Result<(), String> {
    let minutes = minutes.clamp(1, 24 * 60);
    engines::IDLE_MINUTES.store(minutes, Ordering::Relaxed);
    let mut cfg = state.config.lock().unwrap();
    cfg.idle_minutes = minutes;
    cfg.save(&state.path)?;
    log::info("app", format!("Idle timeout set to {minutes} min"));
    Ok(())
}

#[tauri::command]
fn voice_status(state: State<AppState>) -> VoiceStatus {
    let gpu = state.config.lock().unwrap().gpu.clone();
    let (running, loading) = state.voice.lock().unwrap().as_ref().map_or((false, false), |h| (h.is_ready(), h.alive() && !h.is_ready()));
    VoiceStatus {
        installed: voice::is_installed(&state.voice_dir),
        whisper_variant: voice::usable_variant(&state.voice_dir, &gpu).map(String::from),
        preferred_variant: voice::resolve_variant(&gpu).into(),
        cuda_available: voice::cuda_available(),
        running,
        loading,
        installing: state.installing.load(Ordering::SeqCst),
    }
}

/// Baixa o que faltar (detector de palavra-chave + Whisper na variante preferida) e liga a voz.
async fn ensure_voice(app: AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    if state.installing.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    let dir = state.voice_dir.clone();
    let variant = voice::resolve_variant(&state.config.lock().unwrap().gpu);
    let res = async {
        if !voice::is_installed(&dir) {
            voice::install(&app, &dir).await?;
            apply_voice(&app)?; // já dá pra usar a palavra-chave enquanto o Whisper baixa
        }
        if !voice::whisper_installed(&dir, variant) {
            voice::install_whisper(&app, &dir, variant).await?;
            apply_voice(&app)?;
        }
        if engines::economy() && !voice::whisper_base_model(&dir).exists() {
            voice::install_whisper_base(&app, &dir).await?;
            apply_voice(&app)?;
        }
        Ok::<(), String>(())
    }
    .await;
    state.installing.store(false, Ordering::SeqCst);
    let _ = app.emit("voice-install-done", res.clone().err());
    res
}

#[tauri::command]
async fn voice_ensure(app: AppHandle) -> Result<(), String> {
    ensure_voice(app).await
}

/// Nomes dos dispositivos, usados como contexto pelo Whisper.
#[tauri::command]
fn voice_set_hints(state: State<AppState>, hints: String) {
    *state.hints.lock().unwrap() = hints;
}

/// Botão de microfone: a próxima frase vira comando (inicia a engine se preciso).
#[tauri::command]
fn voice_listen_now(app: AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    if !voice::is_installed(&state.voice_dir) {
        return Err(crate::i18n::t("rs.installVoice"));
    }
    if !state.voice.lock().unwrap().as_ref().is_some_and(|h| h.alive()) {
        let h = start_voice(&app, false);
        *state.voice.lock().unwrap() = Some(h);
    }
    if let Some(h) = state.voice.lock().unwrap().as_ref() {
        h.listen_now();
    }
    Ok(())
}

/// Registra/remove o início com o Windows. Em modo dev não registra: o exe de debug
/// depende do servidor do Vite e falharia no login.
fn apply_autostart(app: &AppHandle, enabled: bool) {
    if cfg!(debug_assertions) {
        return;
    }
    let al = app.autolaunch();
    let _ = if enabled { al.enable() } else { al.disable() };
}

#[tauri::command]
/// `system` substitui a instrução padrão (usado pelo editor de padrões da fita).
async fn ask_ollama(app: AppHandle, model: String, prompt: String, groups: Vec<String>, system: Option<String>) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(180))
        .build().map_err(|e| e.to_string())?;
    ollama::ensure_running().await?;
    log::info("ollama", format!("Querying model {model}"));
    if ollama::model_loaded(&model).await { engines::set(&app, "ollama", "ready", 0) } else { engines::set(&app, "ollama", "loading", 10_000) }
    let t0 = std::time::Instant::now();
    let response = client.post("http://127.0.0.1:11434/api/generate")
        .json(&serde_json::json!({
            "model": model, "prompt": prompt, "stream": false, "keep_alive": format!("{}s", engines::idle_secs("ollama")), "options": if engines::economy() { serde_json::json!({ "num_ctx": 2048 }) } else { serde_json::json!({}) },
            "format": "json",
            "system": system.unwrap_or_else(|| ai::assistant_system(&groups)),
        }))
        .send().await.map_err(|e| {
            log::error("ollama", format!("{} ({} s)", if e.is_timeout() { "Timed out" } else { "Unavailable" }, t0.elapsed().as_secs()));
            if e.is_timeout() { crate::i18n::t("rs.ollamaTimeout") } else { crate::i18n::t("rs.ollamaUnavailable") }
        })?;
    if !response.status().is_success() {
        log::error("ollama", format!("Query failed ({})", response.status()));
        return Err(crate::i18n::tf("rs.ollamaError", &[("status", &response.status())]));
    }
    log::info("ollama", format!("Response in {} ms", t0.elapsed().as_millis()));
    engines::set(&app, "ollama", "ready", 0);
    let data: serde_json::Value = response.json().await.map_err(|_| crate::i18n::t("rs.ollamaInvalid"))?;
    data["response"].as_str().map(str::trim).filter(|s| !s.is_empty())
        .map(String::from).ok_or_else(|| crate::i18n::t("rs.ollamaEmpty"))
}

#[tauri::command]
fn get_config(state: State<AppState>) -> AppConfig {
    state.config.lock().unwrap().clone()
}

#[tauri::command]
fn save_config(app: AppHandle, state: State<AppState>, mut config: AppConfig) -> Result<(), String> {
    let old = state.config.lock().unwrap().clone();
    if old.hotkey != config.hotkey {
        register_hotkey(&app, &config.hotkey)?;
    }
    {
        // Os nomes só mudam por device_rename: a cópia da interface pode estar velha
        let mut cur = state.config.lock().unwrap();
        config.device_names = cur.device_names.clone();
        config.save(&state.path)?;
        *cur = config.clone();
    }
    if old.tuya.access_id != config.tuya.access_id || old.tuya.access_secret != config.tuya.access_secret || old.tuya.region != config.tuya.region {
        state.tuya.reset_account();
    }
    if old.autostart != config.autostart {
        apply_autostart(&app, config.autostart);
    }
    if old.auto_update != config.auto_update {
        log::info("update", format!("Automatic updates {}", if config.auto_update { "on" } else { "off" }));
    }
    let gpu_changed = old.gpu != config.gpu;
    // Só reinicia a voz (e recarrega o Whisper) se algo da voz mudou
    engines::IDLE_MINUTES.store(config.idle_minutes.max(1), std::sync::atomic::Ordering::Relaxed);
    let economy_changed = old.economy_mode != config.economy_mode;
    if economy_changed {
        engines::ECONOMY.store(config.economy_mode, std::sync::atomic::Ordering::Relaxed);
        log::info("app", format!("Economy mode {}", if config.economy_mode { "on" } else { "off" }));
        resources::snapshot_soon("mode change");
    }
    let voice_changed = economy_changed || gpu_changed
        || old.voice_enabled != config.voice_enabled
        || old.wake_words != config.wake_words
        || old.language != config.language;
    log::info("app", "Settings saved");
    if voice_changed {
        apply_voice(&app)?;
    }
    if gpu_changed || (economy_changed && engines::economy()) {
        let app2 = app.clone();
        tauri::async_runtime::spawn(async move {
            let _ = ensure_voice(app2).await;
        });
    }
    Ok(())
}

#[tauri::command]
/// Lista os aparelhos de todas as contas conectadas (Tuya, LG…). Os comandos `tuya_*`
/// encaminham para o conector certo pelo prefixo do id (`lg:`).
async fn tuya_list_devices(state: State<'_, AppState>, include_lg: Option<bool>) -> Result<Vec<tuya::Device>, String> {
    let cfg = state.config.lock().unwrap().clone();
    let has_tuya = !cfg.tuya.access_id.is_empty();
    let has_lg = !cfg.lg.token.trim().is_empty();
    let mut out = Vec::new();
    let mut errors = Vec::new();
    if has_tuya || !has_lg {
        match state.tuya.list_devices(&cfg.tuya).await {
            Ok(d) => out.extend(d),
            Err(e) => errors.push(e),
        }
    }
    // A sincronização frequente da aba Casa deixa a LG de fora (limite de consultas menor)
    if has_lg && include_lg.unwrap_or(true) {
        match state.lg.list_devices(&cfg.lg).await {
            Ok(d) => out.extend(d),
            Err(e) => errors.push(e),
        }
    }
    if out.is_empty() && !errors.is_empty() {
        return Err(errors.join(" | "));
    }
    for e in errors {
        log::warn("app", e);
    }
    // Lê de novo: o usuário pode ter renomeado durante a consulta
    let names = state.config.lock().unwrap().device_names.clone();
    apply_names(&mut out, &names);
    Ok(out)
}

/// Troca os nomes da marca pelos dados pelo usuário (aparelhos e teclas).
fn apply_names(devices: &mut [tuya::Device], names: &std::collections::HashMap<String, String>) {
    for d in devices {
        if let Some(n) = names.get(&d.id) {
            d.original_name = Some(std::mem::replace(&mut d.name, n.clone()));
        }
        let prefix = format!("{}/", d.id);
        d.key_names = names.iter()
            .filter_map(|(k, n)| k.strip_prefix(&prefix).map(|code| (code.to_string(), n.clone())))
            .collect();
    }
}

/// Renomeia o aparelho ou uma tecla dele (só neste app). Nome vazio volta ao original.
#[tauri::command]
fn device_rename(state: State<AppState>, device_id: String, code: Option<String>, name: String) -> Result<(), String> {
    let key = match code.as_deref().filter(|c| !c.is_empty()) {
        Some(c) => format!("{device_id}/{c}"),
        None => device_id,
    };
    log::info("app", format!("Renaming {key}"));
    let name: String = name.trim().chars().take(60).collect();
    let name = name.trim_end();
    let mut cur = state.config.lock().unwrap();
    let mut next = cur.clone();
    if name.is_empty() {
        next.device_names.remove(&key);
    } else {
        next.device_names.insert(key.clone(), name.to_string());
    }
    if let Err(e) = next.save(&state.path) {
        log::error("app", format!("Rename of {key} failed: {e}"));
        return Err(e);
    }
    *cur = next;
    log::info("app", if name.is_empty() { format!("{key} back to its original name") } else { format!("{key} renamed to \"{name}\"") });
    Ok(())
}

#[tauri::command]
async fn tuya_send_commands(state: State<'_, AppState>, device_id: String, commands: Value) -> Result<(), String> {
    let cfg = state.config.lock().unwrap().clone();
    if lg::is_lg(&device_id) {
        return state.lg.send_commands(&cfg.lg, &device_id, commands).await;
    }
    state.tuya.send_commands(&cfg.tuya, &device_id, commands).await
}

#[tauri::command]
async fn tuya_device_spec(state: State<'_, AppState>, device_id: String) -> Result<Value, String> {
    let cfg = state.config.lock().unwrap().clone();
    if lg::is_lg(&device_id) {
        return state.lg.specification(&cfg.lg, &device_id).await;
    }
    state.tuya.specification(&cfg.tuya, &device_id).await
}

#[tauri::command]
async fn tuya_scenes(state: State<'_, AppState>) -> Result<Vec<Value>, String> {
    let cfg = state.config.lock().unwrap().clone();
    if cfg.tuya.access_id.is_empty() {
        return Ok(Vec::new());
    }
    state.tuya.scenes(&cfg.tuya).await
}

#[tauri::command]
async fn tuya_scene_run(state: State<'_, AppState>, home: String, scene: String) -> Result<(), String> {
    let cfg = state.config.lock().unwrap().clone();
    state.tuya.run_scene(&cfg.tuya, &home, &scene).await
}

#[tauri::command]
async fn tuya_device_status(state: State<'_, AppState>, device_id: String) -> Result<Vec<tuya::DeviceStatus>, String> {
    let cfg = state.config.lock().unwrap().clone();
    if lg::is_lg(&device_id) {
        return state.lg.status(&cfg.lg, &device_id).await;
    }
    state.tuya.status(&cfg.tuya, &device_id).await
}

/// Exclui o aparelho da conta e dos cômodos, com os nomes dados a ele.
#[tauri::command]
async fn device_remove(state: State<'_, AppState>, device_id: String) -> Result<(), String> {
    if lg::is_lg(&device_id) {
        return Err(crate::i18n::t("rs.lgNoRemove"));
    }
    let cfg = state.config.lock().unwrap().tuya.clone();
    state.tuya.remove_device(&cfg, &device_id).await?;
    let mut c = state.config.lock().unwrap();
    for r in c.rooms.iter_mut() {
        r.device_ids.retain(|d| d != &device_id);
        r.device_pos.retain(|k, _| !k.ends_with(&format!(":{device_id}")));
    }
    let prefix = format!("{device_id}/");
    c.device_names.retain(|k, _| k != &device_id && !k.starts_with(&prefix));
    c.save(&state.path)?;
    log::info("tuya", format!("Device {device_id} removed from account"));
    Ok(())
}

#[derive(serde::Serialize)]
struct PairNetworks {
    current: Option<String>,
    networks: Vec<pairing::Network>,
}

#[tauri::command]
async fn pair_networks() -> Result<PairNetworks, String> {
    tauri::async_runtime::spawn_blocking(|| {
        Ok(PairNetworks { current: pairing::current().map(|(s, _)| s), networks: pairing::scan()? })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Pareia um aparelho Tuya em modo AP usando o Wi-Fi do PC. Emite `pair-progress` (texto).
#[tauri::command]
async fn pair_device(app: AppHandle, state: State<'_, AppState>, device_ssid: String, home_ssid: String, home_pass: String, time_zone: String, modern: bool) -> Result<Vec<String>, String> {
    let cfg = state.config.lock().unwrap().tuya.clone();
    let say = {
        let app = app.clone();
        move |m: &str| {
            log::info("pairing", m.to_string());
            let _ = app.emit("pair-progress", m.to_string());
        }
    };
    say(&crate::i18n::t("rs.pairCode"));
    let uid = state.tuya.user_uid(&cfg).await?;
    let (token, full) = state.tuya.pairing_token(&cfg, &uid, &time_zone).await?;
    let say2 = say.clone();
    tauri::async_runtime::spawn_blocking(move || pairing::run(&device_ssid, &home_ssid, &home_pass, &full, modern, |m| say2(m)))
        .await
        .map_err(|e| e.to_string())??;
    say(&crate::i18n::t("rs.pairWait"));
    let start = std::time::Instant::now();
    let mut last_error = None;
    let mut limit = std::time::Duration::from_secs(120);
    while start.elapsed() < limit {
        tokio_sleep(4).await;
        match state.tuya.pairing_result(&cfg, &token).await {
            Ok((ok, _)) if !ok.is_empty() => {
                say(&format!("Pronto: {}", ok.join(", ")));
                return Ok(ok);
            }
            Ok((_, err)) if !err.is_empty() => return Err(crate::i18n::tf("rs.pairTuyaFail", &[("errors", &err.join(", "))])),
            Ok(_) => {
                if last_error.take().is_some() {
                    say(&crate::i18n::t("rs.pairReconnected"));
                }
            }
            Err(e) => {
                if last_error.is_none() {
                    say(&crate::i18n::t("rs.pairWaitingTuya"));
                }
                last_error = Some(e);
                if start.elapsed() + std::time::Duration::from_secs(4) >= limit {
                    limit = std::time::Duration::from_secs(180);
                }
            }
        }
    }
    if let Some(e) = last_error {
        return Err(crate::i18n::tf("rs.pairNotConfirmed", &[("error", &e)]));
    }
    Err(crate::i18n::t("rs.pairNoActivation"))
}

async fn tokio_sleep(secs: u64) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(std::time::Duration::from_secs(secs))).await;
}

#[tauri::command]
fn get_logs() -> Vec<log::Entry> {
    log::entries()
}

#[tauri::command]
fn clear_logs() {
    log::clear();
}

/// Erros e eventos do frontend também vão para o Console.
#[tauri::command]
fn log_frontend(level: String, source: String, msg: String) {
    log::write(&level, &source, msg);
}

#[tauri::command]
fn open_logs_folder() -> Result<(), String> {
    let dir = log::file_dir().ok_or_else(|| crate::i18n::t("rs.logsUnavailable"))?;
    #[cfg(windows)]
    let cmd = "explorer";
    #[cfg(target_os = "macos")]
    let cmd = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let cmd = "xdg-open";
    std::process::Command::new(cmd).arg(dir).spawn().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn tuya_send_command(state: State<'_, AppState>, device_id: String, code: String, value: Value) -> Result<(), String> {
    let cfg = state.config.lock().unwrap().clone();
    if lg::is_lg(&device_id) {
        return state.lg.send_commands(&cfg.lg, &device_id, serde_json::json!([{ "code": code, "value": value }])).await;
    }
    state.tuya.send_command(&cfg.tuya, &device_id, &code, value).await
}

static TRAY_ITEMS: std::sync::OnceLock<(MenuItem<tauri::Wry>, MenuItem<tauri::Wry>)> = std::sync::OnceLock::new();

/// Idioma da interface: vale para as mensagens do backend e o menu da bandeja.
static UI_READY: AtomicBool = AtomicBool::new(false);

/// A interface da janela principal abriu.
#[tauri::command]
fn ui_ready() {
    UI_READY.store(true, Ordering::SeqCst);
    log::info("app", "Interface ready");
}

/// Se a interface não abrir (janela em branco), recarrega até 3 vezes.
fn watch_ui(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        for attempt in 1..=3 {
            tokio_sleep(12).await;
            if UI_READY.load(Ordering::SeqCst) {
                return;
            }
            log::warn("app", format!("Interface did not load, reloading (attempt {attempt}/3)"));
            if let Some(Err(e)) = app.get_webview_window("main").map(|w| w.reload()) {
                log::error("app", format!("Interface reload failed: {e}"));
            }
        }
        tokio_sleep(12).await;
        if !UI_READY.load(Ordering::SeqCst) {
            log::error("app", "Interface did not load after 3 reloads");
        }
    });
}

#[tauri::command]
fn set_ui_language(lang: String) {
    i18n::set_lang(&lang);
    if let Some((show, quit)) = TRAY_ITEMS.get() {
        let _ = show.set_text(i18n::t("rs.trayOpen"));
        let _ = quit.set_text(i18n::t("rs.trayQuit"));
    }
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", crate::i18n::t("rs.trayOpen"), true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", crate::i18n::t("rs.trayQuit"), true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;
    let _ = TRAY_ITEMS.set((show.clone(), quit.clone()));
    TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().unwrap().clone())
        .tooltip("WinSmartHome")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id.as_ref() {
            "show" => show_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Precisa ser o primeiro plugin: abrir de novo só mostra a janela que já existe.
        // Duas cópias disputariam microfone, atalho e Whisper, e executariam cada comando em dobro.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            log::info("app", "Second launch blocked: already running");
            if !args.iter().any(|a| a == "--minimized") {
                show_main(app);
            }
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec!["--minimized"])))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        on_hotkey(app);
                    }
                })
                .build(),
        )
        .setup(|app| {
            let (dirs, path_notes) = paths::init(app.handle());
            log::init(app.handle(), dirs.logs.clone());
            log::info("app", format!("WinSmartHome {} started", env!("CARGO_PKG_VERSION")));
            paths::log_layout(&path_notes);
            let dir = dirs.config.clone();
            std::fs::create_dir_all(&dir)?;
            let path = dir.join("config.json");
            let config = AppConfig::load(&path);
            if let Err(e) = register_hotkey(app.handle(), &config.hotkey) {
                log::error("app", e);
            }
            engines::IDLE_MINUTES.store(config.idle_minutes.max(1), std::sync::atomic::Ordering::Relaxed);
            engines::ECONOMY.store(config.economy_mode, std::sync::atomic::Ordering::Relaxed);
            let start_minimized = config.start_minimized;
            apply_autostart(app.handle(), config.autostart);
            let voice_dir = dirs.voice.clone();
            // Whisper órfão de execução anterior (antes do Job Object) ocupa ~500 MB
            proc_guard::kill_stale(&voice::whisper_pid_file(&voice_dir), "whisper-server.exe");
            // Ollama instalado: deixa o servidor pronto em segundo plano
            tauri::async_runtime::spawn(async {
                if ollama::exe().is_some() {
                    if let Err(e) = ollama::ensure_running().await {
                        log::warn("ollama", e);
                    }
                }
            });
            app.manage(AppState {
                config: Mutex::new(config),
                path,
                tuya: tuya::TuyaClient::new(),
                lg: lg::LgClient::new(),
                voice_dir,
                voice: Mutex::new(None),
                hints: Arc::new(Mutex::new(String::new())),
                installing: AtomicBool::new(false),
            });
            if let Err(e) = apply_voice(app.handle()) {
                log::error("voice", e);
            }
            // Voz ativa por padrão: baixa o que faltar em segundo plano
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = ensure_voice(handle).await {
                    log::error("voice", format!("Voice install failed: {e}"));
                }
            });
            scheduler::init(app.handle(), dir.clone());
            resources::snapshot_soon("startup");
            resources::start_periodic();
            updater::start(app.handle());
            build_tray(app)?;
            watch_ui(app.handle().clone());
            let autostarted = std::env::args().any(|a| a == "--minimized");
            if start_minimized || autostarted {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.hide();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Fechar = minimizar para a bandeja
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![ui_ready, set_ui_language, ask_ollama, scheduler::schedule_list, scheduler::schedule_add, scheduler::schedule_cancel, scheduler::schedule_snooze, scheduler::schedule_pending, scheduler::schedule_dismiss, scheduler::schedule_notify, scheduler::schedule_alert_fit, engines::engine_states, set_idle_minutes, ollama::ollama_warm, ollama::ollama_status, ollama::ollama_start, ollama::ollama_install, ollama::ollama_uninstall, ollama::ollama_pull, ollama::ollama_delete, get_config, save_config, tuya_list_devices, tuya_send_command, tuya_send_commands, tuya_device_spec, tuya_device_status, tuya_scenes, tuya_scene_run, pc::pc_media, pc::pc_open, pc::pc_power, pc::geo_locate, pair_networks, pair_device, device_remove, device_rename, get_logs, clear_logs, log_frontend, open_logs_folder, voice_status, voice_ensure, voice_set_hints, voice_listen_now, ai::ai_key_status, ai::ai_set_key, ai::ai_ask, ai::ai_complete, ai::ai_models, ai::ai_test, weather::weather_get, news::news_headlines, tts::tts_status, tts::tts_install, tts::tts_remove, tts::tts_speak, tts::tts_stop, tts::tts_warm, updater::update_status, updater::update_check_now, updater::update_install, updater::update_versions])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar WinSmartHome");
}
