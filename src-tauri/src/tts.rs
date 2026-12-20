//! Resposta falada com Piper (TTS neural, offline). Motor (~20 MB) e vozes (~60 MB cada,
//! por idioma e gênero) baixados sob demanda pelo downloads.json. Cada fala roda um
//! piper.exe curto que grava um WAV; a interface toca o áudio.
use crate::downloads;
use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager};

/// Vozes no manifesto (chaves piper_voice_{lang}_{gender}); a primeira de cada idioma é a padrão.
const VOICES: &[(&str, &str)] = &[
    ("pt", "male"),
    ("en", "female"), ("en", "male"),
    ("es", "male"), ("es", "female"),
    ("fr", "female"), ("fr", "male"),
    ("de", "male"), ("de", "female"),
    ("it", "female"),
    ("ru", "female"), ("ru", "male"),
    ("zh", "female"),
];
static INSTALLING: AtomicBool = AtomicBool::new(false);

fn dir(base: &Path) -> PathBuf { base.join("piper") }
fn exe(base: &Path) -> PathBuf { dir(base).join("piper.exe") }
fn voice_model(base: &Path, id: &str) -> PathBuf { dir(base).join("voices").join(format!("{id}.onnx")) }
fn voice_config(base: &Path, id: &str) -> PathBuf { dir(base).join("voices").join(format!("{id}.onnx.json")) }

/// "pt-BR", "pt" ou "auto" viram um idioma com voz; sem voz própria cai no inglês.
fn lang_of(l: &str) -> &'static str {
    let l = l.to_lowercase();
    VOICES.iter().map(|v| v.0).find(|x| l.starts_with(x)).unwrap_or("en")
}

fn genders(lang: &str) -> Vec<&'static str> { VOICES.iter().filter(|v| v.0 == lang).map(|v| v.1).collect() }

/// Id da voz ("pt_male"): o gênero pedido, ou o padrão do idioma se ele não tiver esse gênero.
fn voice_id(lang: &str, gender: &str) -> String {
    let g = genders(lang);
    let g = g.iter().find(|x| **x == gender).or(g.first()).copied().unwrap_or("female");
    format!("{lang}_{g}")
}

/// Versão anterior guardava uma voz por idioma ("pt.onnx"): vira a voz padrão do idioma.
fn migrate(base: &Path, lang: &str) {
    let old = dir(base).join("voices").join(format!("{lang}.onnx"));
    if old.exists() {
        let id = voice_id(lang, "");
        let _ = std::fs::rename(&old, voice_model(base, &id));
        let _ = std::fs::rename(old.with_extension("onnx.json"), voice_config(base, &id));
        crate::log::info("tts", format!("Migrated voice {lang} to {id}"));
    }
}

fn engine_installed(base: &Path) -> bool { exe(base).exists() && dir(base).join(".ok").exists() }
fn voice_installed(base: &Path, id: &str) -> bool { voice_model(base, id).exists() && config_ok(&voice_config(base, id)) }

/// O piper.exe 2023 trava (0xc0000409) com configurações novas, cujos fonemas têm
/// mais de um caractere. Só aceita a configuração em que cada fonema é um caractere.
fn config_ok(path: &Path) -> bool {
    let Ok(text) = std::fs::read_to_string(path) else { return false };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else { return false };
    v["phoneme_id_map"].as_object().is_some_and(|m| m.keys().all(|k| k.chars().count() == 1))
}

fn base(app: &AppHandle) -> PathBuf { app.state::<crate::AppState>().voice_dir.clone() }

#[derive(Serialize)]
pub struct TtsStatus {
    lang: String,
    /// Gênero efetivo (o pedido, se o idioma tiver)
    gender: String,
    /// Gêneros disponíveis no idioma
    genders: Vec<&'static str>,
    engine: bool,
    voice: bool,
    installing: bool,
    size_mb: u64,
}

fn dir_size(p: &Path) -> u64 {
    std::fs::read_dir(p).map(|rd| rd.flatten().map(|e| {
        let path = e.path();
        if path.is_dir() { dir_size(&path) } else { e.metadata().map(|m| m.len()).unwrap_or(0) }
    }).sum()).unwrap_or(0)
}

#[tauri::command]
pub fn tts_status(app: AppHandle, lang: String, gender: String) -> TtsStatus {
    let (b, l) = (base(&app), lang_of(&lang));
    migrate(&b, l);
    let id = voice_id(l, &gender);
    TtsStatus {
        lang: l.into(),
        gender: id[l.len() + 1..].into(),
        genders: genders(l),
        engine: engine_installed(&b),
        voice: voice_installed(&b, &id),
        installing: INSTALLING.load(Ordering::SeqCst),
        size_mb: dir_size(&dir(&b)) / 1_048_576,
    }
}

async fn install(app: &AppHandle, b: &Path, id: &str) -> Result<(), String> {
    if !cfg!(windows) {
        return Err(crate::i18n::t("rs.windowsOnly"));
    }
    if !engine_installed(b) {
        crate::log::info("tts", "Installing Piper engine");
        let zip = downloads::bytes(app, "piper_windows", &crate::i18n::t("rs.piperEngine")).await?;
        let d = dir(b);
        crate::voice::extract(&zip, &d, false)?;
        if !exe(b).exists() {
            return Err(crate::i18n::t("rs.piperNoExe"));
        }
        std::fs::write(d.join(".ok"), "").map_err(|e| e.to_string())?;
        crate::log::info("tts", "Piper engine installed");
    }
    if !voice_installed(b, id) {
        crate::log::info("tts", format!("Installing Piper voice: {id}"));
        std::fs::create_dir_all(dir(b).join("voices")).map_err(|e| e.to_string())?;
        if !config_ok(&voice_config(b, id)) {
            downloads::to_file(app, &format!("piper_voice_{id}_config"), &voice_config(b, id), &crate::i18n::t("rs.voiceConfig")).await?;
            if !config_ok(&voice_config(b, id)) {
                let _ = std::fs::remove_file(voice_config(b, id));
                return Err(crate::i18n::t("rs.voiceConfigBad"));
            }
        }
        if !voice_model(b, id).exists() {
            downloads::to_file(app, &format!("piper_voice_{id}"), &voice_model(b, id), &crate::i18n::t("rs.spokenVoice")).await?;
        }
        crate::log::info("tts", format!("Piper voice installed: {id}"));
    }
    downloads::progress(app, &crate::i18n::t("rs.done"), 100);
    Ok(())
}

/// Baixa o motor e a voz do idioma e gênero, com progresso no rodapé (eventos voice-install).
#[tauri::command]
pub async fn tts_install(app: AppHandle, lang: String, gender: String) -> Result<(), String> {
    if INSTALLING.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    let l = lang_of(&lang);
    migrate(&base(&app), l);
    let id = voice_id(l, &gender);
    let res = install(&app, &base(&app), &id).await;
    INSTALLING.store(false, Ordering::SeqCst);
    if let Err(e) = &res {
        crate::log::error("tts", format!("Piper install failed ({id}): {e}"));
    }
    let _ = app.emit("voice-install-done", res.clone().err());
    res
}

/// Apaga o motor e todas as vozes (resposta falada desativada não ocupa espaço).
#[tauri::command]
pub fn tts_remove(app: AppHandle) -> Result<(), String> {
    if INSTALLING.load(Ordering::SeqCst) {
        return Err(crate::i18n::t("rs.waitVoiceDownload"));
    }
    *SERVER.lock().unwrap_or_else(|e| e.into_inner()) = None;
    let d = dir(&base(&app));
    let mb = dir_size(&d) / 1_048_576;
    if d.exists() {
        std::fs::remove_dir_all(&d).map_err(|e| {
            crate::log::error("tts", format!("Failed to remove Piper files: {e}"));
            crate::i18n::tf("rs.removeVoiceFail", &[("error", &e)])
        })?;
    }
    crate::log::info("tts", format!("Piper engine and voices removed ({mb} MB freed)"));
    Ok(())
}

/// Piper aberto com a voz carregada: carregar a voz custa ~1 s, gerar a frase ~0,2 s.
/// Lê uma frase por linha no stdin e responde no stdout o caminho do WAV gerado.
/// É reaberto ao trocar voz ou velocidade e fechado após IDLE sem uso.
struct Server {
    child: std::process::Child,
    stdin: std::process::ChildStdin,
    stdout: std::io::BufReader<std::process::ChildStdout>,
    key: (String, u32),
    last_used: std::time::Instant,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        crate::log::info("tts", format!("Piper process stopped ({})", self.key.0));
    }
}

static SERVER: std::sync::Mutex<Option<Server>> = std::sync::Mutex::new(None);
const IDLE: std::time::Duration = std::time::Duration::from_secs(300);

fn out_dir() -> PathBuf { crate::paths::get().temp.join("tts") }

fn clamp_speed(speed: f32) -> f32 { if speed.is_finite() { speed.clamp(0.5, 2.0) } else { 1.0 } }

fn spawn_server(b: &Path, id: &str, speed: f32) -> Result<Server, String> {
    let started = std::time::Instant::now();
    std::fs::create_dir_all(out_dir()).map_err(|e| e.to_string())?;
    let mut child = crate::proc_guard::hidden(exe(b))
        .current_dir(dir(b))
        .arg("-m").arg(voice_model(b, id))
        .arg("-c").arg(voice_config(b, id))
        .arg("--output_dir").arg(out_dir())
        .arg("--length_scale").arg(format!("{:.3}", 1.0 / speed))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| crate::i18n::tf("rs.piperStartFail", &[("error", &e)]))?;
    crate::proc_guard::attach(&child);
    let stdin = child.stdin.take().ok_or("Piper sem stdin")?;
    let stdout = std::io::BufReader::new(child.stdout.take().ok_or("Piper sem stdout")?);
    crate::log::info("tts", format!("Piper process started ({id}, speed {speed:.2}, pid {}) in {} ms", child.id(), started.elapsed().as_millis()));
    start_idle_watch();
    Ok(Server { child, stdin, stdout, key: (id.into(), (speed * 100.0).round() as u32), last_used: std::time::Instant::now() })
}

/// Fecha o Piper parado há mais de IDLE (libera ~100 MB de RAM).
fn start_idle_watch() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        std::thread::spawn(|| loop {
            std::thread::sleep(std::time::Duration::from_secs(30));
            let mut g = SERVER.lock().unwrap_or_else(|e| e.into_inner());
            if g.as_ref().is_some_and(|s| s.last_used.elapsed() > IDLE) {
                crate::log::info("tts", "Piper idle, closing");
                *g = None;
            }
        });
    });
}

/// Garante o Piper aberto com esta voz e velocidade.
fn ensure_server<'a>(g: &'a mut Option<Server>, b: &Path, id: &str, speed: f32) -> Result<&'a mut Server, String> {
    if !engine_installed(b) || !voice_installed(b, id) {
        return Err(crate::i18n::t("rs.voiceNotInstalled"));
    }
    let key = (id.to_string(), (speed * 100.0).round() as u32);
    if let Some(s) = g.as_ref() {
        if s.key == key {
            crate::log::debug("tts", format!("Reusing Piper process ({id}, speed {speed:.2})"));
        } else {
            crate::log::info("tts", format!("Voice or speed changed ({} x{:.2} to {id} x{speed:.2}), restarting Piper", s.key.0, s.key.1 as f32 / 100.0));
        }
    }
    if g.as_ref().is_none_or(|s| s.key != key) {
        *g = None;
        *g = Some(spawn_server(b, id, speed)?);
    }
    Ok(g.as_mut().unwrap())
}

fn generate(s: &mut Server, text: &str) -> Result<Vec<u8>, String> {
    use std::io::BufRead;
    // Uma linha só: o Piper sintetiza cada linha da entrada
    let line = text.replace(['\r', '\n'], " ");
    crate::log::debug("tts", format!("Sending text to Piper ({} chars)", line.chars().count()));
    s.stdin.write_all(line.as_bytes()).and_then(|_| s.stdin.write_all(b"\n")).and_then(|_| s.stdin.flush()).map_err(|e| e.to_string())?;
    let mut out = String::new();
    loop {
        out.clear();
        if s.stdout.read_line(&mut out).map_err(|e| e.to_string())? == 0 {
            return Err(crate::i18n::t("rs.piperNoSpeech"));
        }
        let path = out.trim();
        if path.to_ascii_lowercase().ends_with(".wav") {
            let wav = std::fs::read(path).map_err(|e| crate::i18n::tf("rs.piperNoAudio", &[("error", &e)]));
            let _ = std::fs::remove_file(path);
            return wav;
        }
    }
}

/// `speed` 1.0 = normal; maior fala mais rápido (Piper usa length_scale = 1/speed).
fn synth(b: &Path, id: &str, text: &str, speed: f32) -> Result<Vec<u8>, String> {
    let speed = clamp_speed(speed);
    let started = std::time::Instant::now();
    let mut g = SERVER.lock().unwrap_or_else(|e| e.into_inner());
    let mut res = generate(ensure_server(&mut g, b, id, speed)?, text);
    if res.is_err() {
        // Processo morreu ou travou a saída: reabre uma vez
        crate::log::warn("tts", format!("Piper process failed, restarting: {}", res.as_ref().err().unwrap()));
        *g = None;
        res = generate(ensure_server(&mut g, b, id, speed)?, text);
    }
    if let Some(s) = g.as_mut() {
        s.last_used = std::time::Instant::now();
    }
    match &res {
        Ok(wav) => crate::log::info("tts", format!("Speech generated in {} ms ({} chars, {} KB)", started.elapsed().as_millis(), text.chars().count(), wav.len() / 1024)),
        Err(e) => {
            *g = None;
            crate::log::error("tts", format!("Speech failed: {e}"));
        }
    }
    res
}

/// Abre o Piper com a voz antes da resposta ficar pronta (chamado ao começar a ouvir um comando).
#[tauri::command]
pub async fn tts_warm(app: AppHandle, lang: String, gender: String, speed: f32) -> Result<(), String> {
    let (b, l) = (base(&app), lang_of(&lang));
    migrate(&b, l);
    let id = voice_id(l, &gender);
    crate::log::info("tts", format!("Warm-up requested ({id})"));
    tauri::async_runtime::spawn_blocking(move || {
        let mut g = SERVER.lock().unwrap_or_else(|e| e.into_inner());
        ensure_server(&mut g, &b, &id, clamp_speed(speed)).map(|s| s.last_used = std::time::Instant::now())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------- Reprodução ----------
// O áudio toca pelo Windows (PlaySound), não pela interface: o WebView2 bloqueia áudio
// sem clique do usuário (a resposta a um comando de voz ficava muda) e a janela pode
// estar minimizada na bandeja.

/// WAV em reprodução: precisa continuar vivo enquanto o PlaySound assíncrono toca.
static PLAYING: std::sync::Mutex<Option<Vec<u8>>> = std::sync::Mutex::new(None);
/// Muda a cada parada: fala que terminar de gerar depois disso não toca.
static STOP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Fim previsto da fala em reprodução (ms desde a época Unix); 0 = em silêncio.
static PLAY_UNTIL: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// O alto-falante está tocando a fala (com 300 ms de folga para o eco da sala).
pub fn is_speaking() -> bool {
    now_ms() < PLAY_UNTIL.load(Ordering::SeqCst) + 300
}

/// O usuário começou a falar por cima: para a fala e avisa a interface.
pub fn barge_in(app: &AppHandle, reason: &str) {
    if !is_speaking() {
        return;
    }
    STOP_SEQ.fetch_add(1, Ordering::SeqCst);
    stop_playback();
    crate::log::info("tts", format!("Playback interrupted by the user ({reason})"));
    let _ = app.emit("tts-interrupted", ());
}

/// Duração em ms pelo cabeçalho do WAV (PCM).
fn wav_ms(wav: &[u8]) -> u64 {
    if wav.len() < 44 || &wav[0..4] != b"RIFF" {
        return 0;
    }
    let byte_rate = u32::from_le_bytes([wav[28], wav[29], wav[30], wav[31]]) as u64;
    if byte_rate == 0 { 0 } else { (wav.len() as u64 - 44) * 1000 / byte_rate }
}

#[cfg(windows)]
fn play(wav: Vec<u8>) -> Result<(), String> {
    use windows_sys::Win32::Media::Audio::{PlaySoundW, SND_ASYNC, SND_MEMORY, SND_NODEFAULT};
    let mut g = PLAYING.lock().unwrap_or_else(|e| e.into_inner());
    unsafe { PlaySoundW(std::ptr::null(), std::ptr::null_mut(), 0) };
    *g = Some(wav);
    let ptr = g.as_ref().unwrap().as_ptr() as *const u16;
    let ok = unsafe { PlaySoundW(ptr, std::ptr::null_mut(), SND_MEMORY | SND_ASYNC | SND_NODEFAULT) };
    if ok == 0 {
        *g = None;
        return Err(crate::i18n::t("rs.playbackFail"));
    }
    Ok(())
}

#[cfg(not(windows))]
fn play(_wav: Vec<u8>) -> Result<(), String> { Err(crate::i18n::t("rs.windowsOnly")) }

fn stop_playback() {
    #[cfg(windows)]
    unsafe {
        windows_sys::Win32::Media::Audio::PlaySoundW(std::ptr::null(), std::ptr::null_mut(), 0);
    }
    *PLAYING.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

/// Gera a fala e toca no alto-falante. Devolve a duração em ms (0 se foi parada antes de tocar).
#[tauri::command]
pub async fn tts_speak(app: AppHandle, lang: String, gender: String, speed: f32, text: String) -> Result<u64, String> {
    let (b, l) = (base(&app), lang_of(&lang));
    migrate(&b, l);
    let id = voice_id(l, &gender);
    let seq = STOP_SEQ.load(Ordering::SeqCst);
    crate::log::info("tts", format!("Speech requested ({id}, speed {:.2}, {} chars)", clamp_speed(speed), text.chars().count()));
    let wav = tauri::async_runtime::spawn_blocking(move || synth(&b, &id, &text, speed)).await.map_err(|e| e.to_string())??;
    if STOP_SEQ.load(Ordering::SeqCst) != seq {
        crate::log::info("tts", "Speech discarded: stopped while generating");
        return Ok(0);
    }
    let ms = wav_ms(&wav);
    play(wav).inspect_err(|e| crate::log::error("tts", format!("Playback failed: {e}")))?;
    crate::log::info("tts", format!("Playback started ({ms} ms of audio)"));
    Ok(ms)
}

/// Para a fala em reprodução e descarta a que ainda está sendo gerada.
#[tauri::command]
pub fn tts_stop() {
    STOP_SEQ.fetch_add(1, Ordering::SeqCst);
    stop_playback();
    crate::log::info("tts", "Playback stopped");
}
