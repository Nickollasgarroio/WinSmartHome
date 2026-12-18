mod config;
mod tuya;
mod voice;

use config::AppConfig;
use serde_json::Value;
use std::{path::PathBuf, sync::Mutex};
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
    voice_dir: PathBuf,
    voice: Mutex<Option<voice::VoiceHandle>>,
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
        gs.register(hotkey).map_err(|e| format!("Atalho inválido ou em uso ({hotkey}): {e}"))?;
    }
    Ok(())
}

/// (Re)inicia ou para a escuta conforme a config.
fn apply_voice(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let cfg = state.config.lock().unwrap().clone();
    let mut slot = state.voice.lock().unwrap();
    *slot = None; // para a engine anterior
    if !cfg.voice_enabled || !voice::is_installed(&state.voice_dir) {
        let _ = app.emit("voice-state", "off");
        return Ok(());
    }
    let show = cfg.show_on_wake;
    let handle = voice::start(app.clone(), state.voice_dir.clone(), cfg.wake_word, move |app| {
        if show {
            show_main(app);
        }
    })?;
    *slot = Some(handle);
    Ok(())
}

#[derive(serde::Serialize)]
struct VoiceStatus {
    installed: bool,
    running: bool,
}

#[tauri::command]
fn voice_status(state: State<AppState>) -> VoiceStatus {
    VoiceStatus { installed: voice::is_installed(&state.voice_dir), running: state.voice.lock().unwrap().is_some() }
}

#[tauri::command]
async fn voice_install(app: AppHandle) -> Result<(), String> {
    let dir = app.state::<AppState>().voice_dir.clone();
    *app.state::<AppState>().voice.lock().unwrap() = None;
    voice::install(&app, &dir).await?;
    apply_voice(&app)
}

/// Botão de microfone: a próxima frase vira comando (inicia a engine se preciso).
#[tauri::command]
fn voice_listen_now(app: AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    if !voice::is_installed(&state.voice_dir) {
        return Err("Instale o reconhecimento de voz em Configurações.".into());
    }
    if state.voice.lock().unwrap().is_none() {
        let cfg = state.config.lock().unwrap().clone();
        let h = voice::start(app.clone(), state.voice_dir.clone(), cfg.wake_word, |_| {})?;
        *state.voice.lock().unwrap() = Some(h);
    }
    if let Some(h) = state.voice.lock().unwrap().as_ref() {
        h.listen_now();
    }
    Ok(())
}

#[tauri::command]
fn get_config(state: State<AppState>) -> AppConfig {
    state.config.lock().unwrap().clone()
}

#[tauri::command]
fn save_config(app: AppHandle, state: State<AppState>, config: AppConfig) -> Result<(), String> {
    register_hotkey(&app, &config.hotkey)?;
    config.save(&state.path)?;
    state.tuya.reset_token();
    *state.config.lock().unwrap() = config;
    apply_voice(&app)
}

#[tauri::command]
async fn tuya_list_devices(state: State<'_, AppState>) -> Result<Vec<tuya::Device>, String> {
    let cfg = state.config.lock().unwrap().tuya.clone();
    state.tuya.list_devices(&cfg).await
}

#[tauri::command]
async fn tuya_send_command(state: State<'_, AppState>, device_id: String, code: String, value: Value) -> Result<(), String> {
    let cfg = state.config.lock().unwrap().tuya.clone();
    state.tuya.send_command(&cfg, &device_id, &code, value).await
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Abrir WinSmartHome", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;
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
            let dir = app.path().app_config_dir()?;
            std::fs::create_dir_all(&dir)?;
            let path = dir.join("config.json");
            let config = AppConfig::load(&path);
            if let Err(e) = register_hotkey(app.handle(), &config.hotkey) {
                eprintln!("{e}");
            }
            let start_minimized = config.start_minimized;
            let voice_dir = app.path().app_data_dir()?.join("voice");
            app.manage(AppState {
                config: Mutex::new(config),
                path,
                tuya: tuya::TuyaClient::new(),
                voice_dir,
                voice: Mutex::new(None),
            });
            if let Err(e) = apply_voice(app.handle()) {
                eprintln!("voz: {e}");
            }
            build_tray(app)?;
            if start_minimized {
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
        .invoke_handler(tauri::generate_handler![get_config, save_config, tuya_list_devices, tuya_send_command, voice_status, voice_install, voice_listen_now])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar WinSmartHome");
}
