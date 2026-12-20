//! Pastas de dados do app.
//! Instalado pelo instalador: tudo fica em `<pasta de instalação>\data` (config, logs, voice,
//! ollama\app, ollama\models, downloads, temp), criada pelo instalador (installer-hooks.nsh).
//! Sem essa pasta (modo dev) ou sem permissão de escrita, valem as pastas padrão do Tauri
//! (AppData) e as do próprio Ollama, como antes.
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use tauri::{AppHandle, Manager};

pub struct Dirs {
    /// Raiz das pastas do app (data da instalação ou AppData)
    pub root: PathBuf,
    /// true quando usa a estrutura da pasta de instalação
    pub installed: bool,
    pub config: PathBuf,
    pub logs: PathBuf,
    pub voice: PathBuf,
    /// Pasta do programa Ollama instalado pelo app (None: pasta padrão do instalador do Ollama)
    pub ollama_app: Option<PathBuf>,
    /// Pasta dos modelos do Ollama (None: padrão do Ollama, %USERPROFILE%\.ollama\models)
    pub ollama_models: Option<PathBuf>,
    pub downloads: PathBuf,
    pub temp: PathBuf,
}

static DIRS: OnceLock<Dirs> = OnceLock::new();

/// Pastas resolvidas em `init`; antes disso (não deve ocorrer) cai nas pastas temporárias.
pub fn get() -> &'static Dirs {
    DIRS.get_or_init(|| fallback_temp())
}

fn fallback_temp() -> Dirs {
    let t = std::env::temp_dir().join("WinSmartHome");
    Dirs {
        root: t.clone(),
        installed: false,
        config: t.join("config"),
        logs: t.join("logs"),
        voice: t.join("voice"),
        ollama_app: None,
        ollama_models: None,
        downloads: t.join("downloads"),
        temp: t.join("temp"),
    }
}

fn writable(dir: &Path) -> bool {
    let probe = dir.join(".write-test");
    let ok = std::fs::write(&probe, b"ok").is_ok();
    let _ = std::fs::remove_file(&probe);
    ok
}

fn installed_root() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let data = exe.parent()?.join("data");
    (data.is_dir() && writable(&data)).then_some(data)
}

fn has_files(dir: &Path) -> bool {
    std::fs::read_dir(dir).map(|mut r| r.next().is_some()).unwrap_or(false)
}

/// Resolve as pastas e migra os dados das pastas antigas (AppData) na primeira execução instalada.
/// Chamado antes do log existir: devolve mensagens para registrar depois.
pub fn init(app: &AppHandle) -> (&'static Dirs, Vec<String>) {
    let mut notes = Vec::new();
    let p = app.path();
    let legacy_config = p.app_config_dir().ok();
    let legacy_logs = p.app_log_dir().ok();
    let legacy_voice = p.app_data_dir().ok().map(|d| d.join("voice"));
    let dirs = match installed_root() {
        Some(root) => {
            let config = root.join("config");
            let mut voice = root.join("voice");
            let _ = std::fs::create_dir_all(&config);
            // Configuração antiga: copia os arquivos (config.json, rotinas) uma única vez
            if let Some(old) = legacy_config.as_ref().filter(|o| o.is_dir()) {
                if !config.join("config.json").exists() {
                    for e in std::fs::read_dir(old).into_iter().flatten().flatten() {
                        if e.path().is_file() {
                            let _ = std::fs::copy(e.path(), config.join(e.file_name()));
                        }
                    }
                    notes.push(format!("Migrated settings from {}", old.display()));
                }
            }
            // Voz antiga: move para a nova pasta; se não der (outro disco), segue usando a antiga
            if let Some(old) = legacy_voice.as_ref().filter(|o| has_files(o)) {
                if !has_files(&voice) {
                    let _ = std::fs::remove_dir(&voice);
                    match std::fs::rename(old, &voice) {
                        Ok(()) => notes.push(format!("Moved voice files from {}", old.display())),
                        Err(e) => {
                            notes.push(format!("Could not move voice files ({e}); using {}", old.display()));
                            voice = old.clone();
                        }
                    }
                }
            }
            // Modelos já baixados na pasta padrão do Ollama continuam lá para não baixar de novo
            let new_models = root.join("ollama").join("models");
            let old_models = std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".ollama").join("models"));
            let ollama_models = match old_models {
                Some(old) if has_files(&old.join("manifests")) && !has_files(&new_models.join("manifests")) => {
                    notes.push(format!("Keeping existing Ollama models at {}", old.display()));
                    None
                }
                _ => Some(new_models),
            };
            Dirs {
                installed: true,
                config,
                logs: root.join("logs"),
                voice,
                ollama_app: Some(root.join("ollama").join("app")),
                ollama_models,
                downloads: root.join("downloads"),
                temp: root.join("temp"),
                root,
            }
        }
        None => {
            let base = p.app_data_dir().unwrap_or_else(|_| fallback_temp().root);
            Dirs {
                installed: false,
                config: legacy_config.unwrap_or_else(|| base.join("config")),
                logs: legacy_logs.unwrap_or_else(|| base.join("logs")),
                voice: legacy_voice.unwrap_or_else(|| base.join("voice")),
                ollama_app: None,
                ollama_models: None,
                downloads: base.join("downloads"),
                temp: base.join("temp"),
                root: base,
            }
        }
    };
    for d in [&dirs.config, &dirs.logs, &dirs.voice, &dirs.downloads, &dirs.temp] {
        let _ = std::fs::create_dir_all(d);
    }
    for d in [&dirs.ollama_app, &dirs.ollama_models].into_iter().flatten() {
        let _ = std::fs::create_dir_all(d);
    }
    let _ = DIRS.set(dirs);
    (get(), notes)
}

/// Registra no log onde cada coisa fica (sem dados sensíveis).
pub fn log_layout(notes: &[String]) {
    let d = get();
    crate::log::info("paths", format!(
        "Data layout: {} (root {}), config {}, logs {}, voice {}, ollama app {}, ollama models {}, downloads {}",
        if d.installed { "install folder" } else { "AppData (dev or not writable)" },
        d.root.display(),
        d.config.display(),
        d.logs.display(),
        d.voice.display(),
        d.ollama_app.as_ref().map(|p| p.display().to_string()).unwrap_or_else(|| "default".into()),
        d.ollama_models.as_ref().map(|p| p.display().to_string()).unwrap_or_else(|| "default".into()),
        d.downloads.display(),
    ));
    for n in notes {
        crate::log::info("paths", n.clone());
    }
}
