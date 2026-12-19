use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
pub struct TuyaConfig {
    pub access_id: String,
    pub access_secret: String,
    /// us | eu | weu | eus | cn | in
    pub region: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct AppConfig {
    pub tuya: TuyaConfig,
    pub hotkey: String,
    pub start_minimized: bool,
    pub voice_enabled: bool,
    pub wake_words: Vec<String>,
    /// Idioma do Whisper: "pt", "en", ... ou "auto"
    pub language: String,
    /// Whisper: "auto" (detecta NVIDIA) | "cuda" | "cpu"
    pub gpu: String,
    /// Iniciar junto com o Windows (minimizado na bandeja)
    pub autostart: bool,
    pub show_on_wake: bool,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            tuya: TuyaConfig { region: "us".into(), ..Default::default() },
            hotkey: "CommandOrControl+Shift+Space".into(),
            start_minimized: false,
            voice_enabled: true,
            wake_words: ["assistente", "windows", "win", "computador"].map(String::from).to_vec(),
            language: "pt".into(),
            gpu: "auto".into(),
            autostart: false,
            show_on_wake: true,
        }
    }
}

impl AppConfig {
    pub fn load(path: &Path) -> Self {
        std::fs::read_to_string(path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> Result<(), String> {
        let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        std::fs::write(path, json).map_err(|e| format!("Falha ao salvar config: {e}"))
    }
}
