mod config;
mod tuya;
mod voice;

use config::AppConfig;
use serde_json::Value;
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};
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
    hints: Arc<Mutex<String>>,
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

/// Card flutuante acima da taskbar (canto inferior direito da área de trabalho).
fn show_overlay(app: &AppHandle) {
    let Some(w) = app.get_webview_window("overlay") else { return };
    if let Ok(Some(m)) = w.current_monitor().or_else(|_| w.primary_monitor()) {
        let area = m.work_area();
        let size = w.outer_size().unwrap_or(tauri::PhysicalSize::new(380, 460));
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

fn start_voice(app: &AppHandle, wake: bool) -> Result<voice::VoiceHandle, String> {
    let state = app.state::<AppState>();
    let cfg = state.config.lock().unwrap().clone();
    let opts = voice::VoiceOptions { wake_words: cfg.wake_words, language: cfg.language, hints: state.hints.clone() };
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
        let _ = app.emit("voice-state", "off");
        return Ok(());
    }
    *slot = Some(start_voice(app, true)?);
    Ok(())
}

#[derive(serde::Serialize)]
struct VoiceStatus {
    installed: bool,
    whisper_installed: bool,
    running: bool,
}

#[tauri::command]
fn voice_status(state: State<AppState>) -> VoiceStatus {
    VoiceStatus {
        installed: voice::is_installed(&state.voice_dir),
        whisper_installed: voice::whisper_installed(&state.voice_dir),
        running: state.voice.lock().unwrap().is_some(),
    }
}

#[tauri::command]
async fn voice_install(app: AppHandle) -> Result<(), String> {
    let dir = app.state::<AppState>().voice_dir.clone();
    *app.state::<AppState>().voice.lock().unwrap() = None;
    voice::install(&app, &dir).await?;
    apply_voice(&app)
}

#[tauri::command]
async fn voice_install_whisper(app: AppHandle) -> Result<(), String> {
    let dir = app.state::<AppState>().voice_dir.clone();
    *app.state::<AppState>().voice.lock().unwrap() = None;
    let res = voice::install_whisper(&app, &dir).await;
    apply_voice(&app)?;
    res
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
        return Err("Instale o reconhecimento de voz em Configurações.".into());
    }
    if state.voice.lock().unwrap().is_none() {
        let h = start_voice(&app, false)?;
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
                hints: Arc::new(Mutex::new(String::new())),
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
        .invoke_handler(tauri::generate_handler![get_config, save_config, tuya_list_devices, tuya_send_command, voice_status, voice_install, voice_install_whisper, voice_set_hints, voice_listen_now])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar WinSmartHome");
}
