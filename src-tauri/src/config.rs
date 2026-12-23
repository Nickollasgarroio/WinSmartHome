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

/// LG ThinQ Connect: token pessoal (connect-pat.lgthinq.com) e país da conta.
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
pub struct LgConfig {
    pub token: String,
    /// Código ISO do país, ex: "BR"
    pub country: String,
    /// Identificador deste app junto à LG (gerado uma vez)
    pub client_id: String,
}

/// Cômodo/grupo criado pelo usuário.
#[derive(Serialize, Deserialize, Clone, Default, PartialEq)]
#[serde(default)]
pub struct Room {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub device_ids: Vec<String>,
    /// Posição na planta da aba Casa ("" automática, "none" fora da planta)
    pub spot: String,
    /// Lugar dos aparelhos na planta: "<3d|2d>:<id do aparelho>" -> x e y de 0 a 1
    pub device_pos: std::collections::HashMap<String, [f64; 2]>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct AppConfig {
    pub tuya: TuyaConfig,
    pub lg: LgConfig,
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
    /// Segundos que o card fica na tela depois de executar o comando
    pub card_hold_secs: f32,
    pub rooms: Vec<Room>,
    /// Falar as respostas do assistente com o Piper (offline)
    pub tts_enabled: bool,
    /// Gênero da voz: "female" | "male" (o idioma sem esse gênero usa a voz padrão)
    pub tts_gender: String,
    /// Velocidade da fala: 1.0 = normal
    pub tts_speed: f32,
    /// IA: "ollama" (local, padrão) | "gemini" | "groq" | "openai" | "anthropic"
    pub ai_provider: String,
    /// Modelo escolhido por provedor de nuvem (o do Ollama fica na interface)
    pub ai_models: std::collections::BTreeMap<String, String>,
    /// Cidade do clima; vazio = localização automática pelo IP
    pub weather_city: String,
    /// Feeds RSS de notícias; vazio = Google Notícias no idioma do app
    pub news_feeds: Vec<String>,
    /// Modo econômico: modelos menores e liberação mais cedo (menos RAM e GPU)
    pub economy_mode: bool,
    /// Minutos sem uso até liberar Whisper e Ollama da memória
    pub idle_minutes: u32,
    /// Atualizar sozinho pelas releases do GitHub (verifica, baixa e instala em segundo plano)
    pub auto_update: bool,
    /// Nomes dados pelo usuário: "<id>" para o aparelho, "<id>/<código>" para uma tecla
    pub device_names: std::collections::HashMap<String, String>,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            tuya: TuyaConfig { region: "us".into(), ..Default::default() },
            lg: LgConfig { country: "BR".into(), ..Default::default() },
            hotkey: "CommandOrControl+Shift+Space".into(),
            start_minimized: true,
            voice_enabled: true,
            wake_words: vec!["assistente".into()],
            language: "pt".into(),
            gpu: "auto".into(),
            autostart: true,
            card_hold_secs: 1.0,
            rooms: Vec::new(),
            show_on_wake: true,
            tts_enabled: true,
            tts_gender: "female".into(),
            tts_speed: 1.0,
            ai_provider: "ollama".into(),
            ai_models: Default::default(),
            weather_city: String::new(),
            news_feeds: Vec::new(),
            economy_mode: false,
            idle_minutes: 30,
            auto_update: true,
            device_names: Default::default(),
        }
    }
}

impl AppConfig {
    pub fn load(path: &Path) -> Self {
        std::fs::read_to_string(path)
            .ok()
            .and_then(|s| serde_json::from_str::<Self>(&s).ok())
            .map(|mut c| {
                if c.lg.country.is_empty() {
                    c.lg.country = "BR".into();
                }
                c
            })
            .unwrap_or_default()
            .with_client_id()
    }

    fn with_client_id(mut self) -> Self {
        if self.lg.client_id.is_empty() {
            self.lg.client_id = format!("winsmarthome-{}", uuid::Uuid::new_v4().simple());
        }
        self
    }

    pub fn save(&self, path: &Path) -> Result<(), String> {
        let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        std::fs::write(path, json).map_err(|e| crate::i18n::tf("rs.saveConfigFail", &[("error", &e)]))
    }
}
