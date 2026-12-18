mod config;
mod tuya;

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
    Ok(())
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
            app.manage(AppState { config: Mutex::new(config), path, tuya: tuya::TuyaClient::new() });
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
        .invoke_handler(tauri::generate_handler![get_config, save_config, tuya_list_devices, tuya_send_command])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar WinSmartHome");
}
