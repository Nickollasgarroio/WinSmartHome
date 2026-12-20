//! Estado dos modelos pesados (Whisper, Ollama) para o anel do orbe.
//! Cada mudança é registrada no log e emitida como "engine"; `engine_states` devolve
//! o último estado de cada um (a interface pode abrir depois dos eventos).
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

/// Minutos sem uso até liberar Whisper e Ollama (configurável, padrão 30).
pub static IDLE_MINUTES: AtomicU32 = AtomicU32::new(30);
/// Modo econômico: modelos menores e liberação mais cedo.
pub static ECONOMY: AtomicBool = AtomicBool::new(false);

pub fn economy() -> bool {
    ECONOMY.load(Ordering::Relaxed)
}

/// Segundos sem uso até liberar. No modo econômico, no máximo 1 min (Whisper) e 5 min (Ollama).
pub fn idle_secs(name: &str) -> u64 {
    let m = IDLE_MINUTES.load(Ordering::Relaxed) as u64;
    if economy() {
        if name == "whisper" { 60 } else { m.min(5) * 60 }
    } else {
        m * 60
    }
}

fn states() -> &'static Mutex<HashMap<String, Value>> {
    static S: OnceLock<Mutex<HashMap<String, Value>>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(HashMap::new()))
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// `state`: "loading" | "ready" | "off". `expect_ms`: duração estimada da carga.
pub fn set(app: &AppHandle, name: &str, state: &str, expect_ms: u64) {
    let v = json!({ "name": name, "state": state, "at": now_ms(), "idle_ms": idle_secs(name) * 1000, "expect_ms": expect_ms });
    let changed = states().lock().unwrap().insert(name.to_string(), v.clone()).map(|o| o["state"] != state).unwrap_or(true);
    if changed {
        crate::log::info("engine", format!("{name}: {state}"));
        if state != "loading" {
            crate::resources::snapshot_soon(&format!("{name} {state}"));
        }
    }
    let _ = app.emit("engine", v);
}

#[tauri::command]
pub fn engine_states() -> Vec<Value> {
    states().lock().unwrap().values().cloned().collect()
}
