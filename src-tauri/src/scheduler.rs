//! Timers, alarmes e lembretes. Salvos em schedule.json (sobrevivem ao reinício do app);
//! uma thread confere a cada segundo o que venceu, avisa a interface e mostra uma
//! notificação do Windows.
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

#[derive(Serialize, Deserialize, Clone)]
pub struct Item {
    pub id: String,
    /// "timer" | "alarm" | "reminder"
    pub kind: String,
    /// Texto do lembrete ou descrição ("Timer de 5 minutos")
    pub label: String,
    /// Quando dispara (ms desde 1970)
    pub due: u64,
    /// Duração total do timer em ms (0 para alarme e lembrete)
    pub duration: u64,
    /// Título da notificação, já traduzido pela interface
    #[serde(default)]
    pub title: String,
}

struct Store {
    items: Vec<Item>,
    path: PathBuf,
}

fn store() -> &'static Mutex<Option<Store>> {
    static S: OnceLock<Mutex<Option<Store>>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(None))
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn save(s: &Store) {
    match serde_json::to_string_pretty(&s.items) {
        Ok(j) => {
            if let Err(e) = std::fs::write(&s.path, j) {
                crate::log::error("schedule", format!("Failed to save schedule: {e}"));
            }
        }
        Err(e) => crate::log::error("schedule", format!("Failed to serialize schedule: {e}")),
    }
}

fn changed(app: &AppHandle, items: &[Item]) {
    let _ = app.emit("schedule-changed", items.to_vec());
}

fn fmt_left(ms: u64) -> String {
    let s = ms / 1000;
    if s >= 3600 { format!("{}h{:02}min", s / 3600, (s % 3600) / 60) } else if s >= 60 { format!("{} min {} s", s / 60, s % 60) } else { format!("{s} s") }
}

/// Carrega os agendamentos e inicia a verificação periódica.
pub fn init(app: &AppHandle, dir: PathBuf) {
    let path = dir.join("schedule.json");
    let items: Vec<Item> = std::fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    crate::log::info("schedule", format!("{} scheduled item(s) loaded", items.len()));
    *store().lock().unwrap() = Some(Store { items, path });
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(1));
        let due: Vec<Item> = {
            let mut g = store().lock().unwrap();
            let Some(s) = g.as_mut() else { continue };
            let now = now_ms();
            let (due, keep): (Vec<Item>, Vec<Item>) = s.items.drain(..).partition(|i| i.due <= now);
            s.items = keep;
            if !due.is_empty() {
                save(s);
                changed(&app, &s.items);
            }
            due
        };
        for item in due {
            fire(&app, &item);
        }
    });
}

fn fire(app: &AppHandle, item: &Item) {
    let late = now_ms().saturating_sub(item.due);
    crate::log::info("schedule", format!("Fired {} \"{}\" ({} ms late)", item.kind, item.label, late));
    // Ação em aparelho: a janela principal executa o comando (roda mesmo oculta) e avisa o resultado
    if item.kind == "action" {
        let _ = app.emit_to("main", "schedule-action", item.clone());
        return;
    }
    if let Err(e) = app.notification().builder().title(if item.title.is_empty() { "WinSmartHome" } else { &item.title }).body(&item.label).show() {
        crate::log::warn("schedule", format!("Windows notification failed: {e}"));
    }
    // App à vista: alerta dentro da janela principal. Minimizado ou na bandeja: janelinha
    // própria no canto inferior direito, acima da barra de tarefas, sempre no topo.
    let main_visible = app.get_webview_window("main")
        .map(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false))
        .unwrap_or(false);
    if main_visible {
        let _ = app.emit_to("main", "schedule-fired", item.clone());
        return;
    }
    let count = {
        let mut p = pending().lock().unwrap();
        p.push(item.clone());
        p.len()
    };
    crate::log::info("schedule", format!("Showing alert window ({count} pending)"));
    show_alert(app, 20.0 + 150.0 * count.clamp(1, 3) as f64);
    let _ = app.emit_to("alert", "schedule-fired", item.clone());
}

/// Itens disparados com o app minimizado, ainda sem resposta na janelinha.
fn pending() -> &'static Mutex<Vec<Item>> {
    static P: OnceLock<Mutex<Vec<Item>>> = OnceLock::new();
    P.get_or_init(|| Mutex::new(Vec::new()))
}

/// `height`: altura lógica da janela (a interface informa a medida real com `schedule_alert_fit`).
fn show_alert(app: &AppHandle, height: f64) {
    let Some(w) = app.get_webview_window("alert") else { return };
    let Ok(Some(m)) = w.current_monitor().or_else(|_| w.primary_monitor()) else { return };
    let scale = m.scale_factor();
    let max = m.work_area().size.height as f64 / scale - 32.0;
    let size = tauri::PhysicalSize::new((420.0 * scale) as u32, (height.clamp(60.0, max) * scale) as u32);
    let _ = w.set_size(size);
    let area = m.work_area();
    let margin = (16.0 * scale) as i32;
    let x = area.position.x + area.size.width as i32 - size.width as i32 - margin;
    let y = area.position.y + area.size.height as i32 - size.height as i32 - margin;
    let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
    let _ = w.set_always_on_top(true);
    let _ = w.show();
}

#[tauri::command]
pub fn schedule_pending() -> Vec<Item> {
    pending().lock().unwrap().clone()
}

/// Item respondido na janelinha (Parar ou Adiar). Sem pendentes, ela some.
#[tauri::command]
pub fn schedule_dismiss(app: AppHandle, id: String) {
    let left = {
        let mut p = pending().lock().unwrap();
        p.retain(|i| i.id != id);
        p.len()
    };
    crate::log::info("schedule", format!("Alert dismissed ({left} pending)"));
    if left == 0 {
        if let Some(w) = app.get_webview_window("alert") {
            let _ = w.hide();
        }
    }
}

/// A janelinha mede os cartões e pede a altura exata (ancorada no canto inferior direito).
#[tauri::command]
pub fn schedule_alert_fit(app: AppHandle, height: f64) {
    if !pending().lock().unwrap().is_empty() {
        show_alert(&app, height);
    }
}

#[tauri::command]
pub fn schedule_list() -> Vec<Item> {
    store().lock().unwrap().as_ref().map(|s| s.items.clone()).unwrap_or_default()
}

#[tauri::command]
pub fn schedule_add(app: AppHandle, kind: String, label: String, title: String, due: u64, duration: u64) -> Result<Item, String> {
    if !["timer", "alarm", "reminder", "action"].contains(&kind.as_str()) {
        return Err(crate::i18n::t("rs.scheduleBadType"));
    }
    let item = Item { id: uuid::Uuid::new_v4().to_string(), kind, label, title, due, duration };
    let mut g = store().lock().unwrap();
    let s = g.as_mut().ok_or_else(|| crate::i18n::t("rs.schedulerNotStarted"))?;
    crate::log::info("schedule", format!("Added {} \"{}\" in {}", item.kind, item.label, fmt_left(item.due.saturating_sub(now_ms()))));
    s.items.push(item.clone());
    s.items.sort_by_key(|i| i.due);
    save(s);
    changed(&app, &s.items);
    Ok(item)
}

/// Cancela pelo id; com `kind`, cancela todos desse tipo; sem nenhum, cancela tudo.
#[tauri::command]
pub fn schedule_cancel(app: AppHandle, id: Option<String>, kind: Option<String>) -> usize {
    let mut g = store().lock().unwrap();
    let Some(s) = g.as_mut() else { return 0 };
    let before = s.items.len();
    s.items.retain(|i| match (&id, &kind) {
        (Some(id), _) => &i.id != id,
        (None, Some(k)) => &i.kind != k,
        (None, None) => false,
    });
    let n = before - s.items.len();
    crate::log::info("schedule", format!("Cancelled {n} item(s)"));
    save(s);
    changed(&app, &s.items);
    n
}

/// Adia um item já disparado: recria com o mesmo texto daqui a `minutes`.
#[tauri::command]
pub fn schedule_snooze(app: AppHandle, item: Item, minutes: u64) -> Result<Item, String> {
    crate::log::info("schedule", format!("Snoozed \"{}\" for {minutes} min", item.label));
    let ms = minutes * 60_000;
    schedule_add(app, item.kind, item.label, item.title, now_ms() + ms, if item.duration > 0 { ms } else { 0 })
}

/// Notificação do Windows pedida pela interface (resultado de uma ação agendada).
#[tauri::command]
pub fn schedule_notify(app: AppHandle, title: String, body: String) {
    if let Err(e) = app.notification().builder().title(&title).body(&body).show() {
        crate::log::warn("schedule", format!("Windows notification failed: {e}"));
    }
}
