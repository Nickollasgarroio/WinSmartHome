//! Log central do app: guarda as últimas entradas em memória (aba Console), grava em arquivo
//! (pasta de logs do app) e emite o evento `log` para o frontend em tempo real.
use serde::Serialize;
use std::collections::VecDeque;
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

const MAX_ENTRIES: usize = 2000;
const MAX_FILE_BYTES: u64 = 5 * 1024 * 1024;

#[derive(Serialize, Clone)]
pub struct Entry {
    /// Unix ms
    pub ts: u64,
    /// "debug" | "info" | "warn" | "error"
    pub level: String,
    /// Área do app: "voz", "tuya", "download", "app", "ui"…
    pub source: String,
    pub msg: String,
}

struct Logger {
    entries: Mutex<VecDeque<Entry>>,
    file: PathBuf,
    app: AppHandle,
}

static LOGGER: OnceLock<Logger> = OnceLock::new();

pub fn init(app: &AppHandle, dir: PathBuf) {
    let _ = std::fs::create_dir_all(&dir);
    let file = dir.join("winsmarthome.log");
    // Rotação simples: arquivo grande vira .old
    if std::fs::metadata(&file).map(|m| m.len() > MAX_FILE_BYTES).unwrap_or(false) {
        let _ = std::fs::rename(&file, dir.join("winsmarthome.old.log"));
    }
    let _ = LOGGER.set(Logger { entries: Mutex::new(VecDeque::new()), file, app: app.clone() });
}

pub fn write(level: &str, source: &str, msg: impl Into<String>) {
    let entry = Entry {
        ts: SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0),
        level: level.into(),
        source: source.into(),
        msg: msg.into(),
    };
    #[cfg(debug_assertions)]
    eprintln!("[{}] {}: {}", entry.level, entry.source, entry.msg);
    let Some(l) = LOGGER.get() else { return };
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&l.file) {
        let _ = writeln!(f, "{} [{}] {}: {}", entry.ts, entry.level.to_uppercase(), entry.source, entry.msg);
    }
    let _ = l.app.emit("log", &entry);
    let mut e = l.entries.lock().unwrap();
    e.push_back(entry);
    while e.len() > MAX_ENTRIES {
        e.pop_front();
    }
}

pub fn entries() -> Vec<Entry> {
    LOGGER.get().map(|l| l.entries.lock().unwrap().iter().cloned().collect()).unwrap_or_default()
}

pub fn clear() {
    if let Some(l) = LOGGER.get() {
        l.entries.lock().unwrap().clear();
    }
}

pub fn file_dir() -> Option<PathBuf> {
    LOGGER.get().and_then(|l| l.file.parent().map(PathBuf::from))
}

pub fn info(source: &str, msg: impl Into<String>) { write("info", source, msg) }
pub fn warn(source: &str, msg: impl Into<String>) { write("warn", source, msg) }
pub fn error(source: &str, msg: impl Into<String>) { write("error", source, msg) }
pub fn debug(source: &str, msg: impl Into<String>) { write("debug", source, msg) }
