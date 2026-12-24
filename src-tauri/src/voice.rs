//! Voz offline.
//! - Vosk (leve, sempre ligado) detecta a palavra-chave.
//! - Whisper (whisper.cpp, large-v3-turbo q5) transcreve o comando com alta precisão.
//! - Sem Whisper instalado, o Vosk faz tudo (modo antigo).
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::collections::VecDeque;
use std::ffi::{c_char, c_float, c_int, c_void, CStr, CString};
use std::io::{Cursor, Read};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};


const VOSK_COMMAND_TIMEOUT: Duration = Duration::from_secs(8);
const SILENCE_END: Duration = Duration::from_millis(1800);
const MAX_RECORD: Duration = Duration::from_secs(20);
const NO_SPEECH_TIMEOUT: Duration = Duration::from_secs(8);

#[cfg(windows)]
const LIB_NAME: &str = "libvosk.dll";
#[cfg(target_os = "macos")]
const LIB_NAME: &str = "libvosk.dylib";
#[cfg(all(unix, not(target_os = "macos")))]
const LIB_NAME: &str = "libvosk.so";

#[cfg(windows)]
const WHISPER_SERVER: &str = "whisper-server.exe";
#[cfg(not(windows))]
const WHISPER_SERVER: &str = "whisper-server";

pub fn lib_dir(base: &Path) -> PathBuf { base.join("lib") }
pub fn model_dir(base: &Path) -> PathBuf { base.join("model") }
pub fn whisper_dir(base: &Path) -> PathBuf { base.join("whisper") }
/// Binários do whisper-server por variante: "cpu" ou "cuda".
/// Modelo leve do modo econômico (~150 MB).
pub fn whisper_base_model(base: &Path) -> PathBuf { whisper_dir(base).join("model-base.bin") }
pub fn whisper_pid_file(base: &Path) -> PathBuf { whisper_dir(base).join("server.pid") }

/// Inicia o Whisper se ainda não estiver carregado.
fn ensure_whisper<'a>(app: &AppHandle, w: &'a mut Option<Whisper>, base: &Path, variant: Option<&str>, language: &str) -> Result<&'a mut Whisper, String> {
    if w.is_none() {
        let v = variant.ok_or_else(|| crate::i18n::t("rs.whisperMissing"))?;
        *w = Some(Whisper::start(app, base, v, language)?);
    }
    Ok(w.as_mut().unwrap())
}

pub fn whisper_bin_dir(base: &Path, variant: &str) -> PathBuf { whisper_dir(base).join(variant) }

/// Há placa NVIDIA com driver (o driver instala nvcuda.dll no System32).
pub fn cuda_available() -> bool {
    #[cfg(windows)]
    {
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        Path::new(&root).join("System32").join("nvcuda.dll").exists()
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// Resolve a preferência de GPU ("auto" | "cuda" | "cpu") para a variante a usar.
pub fn resolve_variant(pref: &str) -> &'static str {
    match pref {
        "cpu" => "cpu",
        "cuda" => "cuda",
        _ if cuda_available() => "cuda",
        _ => "cpu",
    }
}

pub fn is_installed(base: &Path) -> bool {
    lib_dir(base).join(LIB_NAME).exists() && model_dir(base).join(".ok").exists()
}

pub fn whisper_installed(base: &Path, variant: &str) -> bool {
    let d = whisper_bin_dir(base, variant);
    d.join(WHISPER_SERVER).exists() && d.join(".ok").exists() && whisper_dir(base).join("model.bin").exists()
}

/// Variante que dá pra usar agora: a preferida, senão a outra que estiver instalada.
pub fn usable_variant(base: &Path, pref: &str) -> Option<&'static str> {
    let want = resolve_variant(pref);
    let other = if want == "cuda" { "cpu" } else { "cuda" };
    [want, other].into_iter().find(|v| whisper_installed(base, v))
}

// ---------- Vosk (FFI carregado em runtime) ----------
type ModelNew = unsafe extern "C" fn(*const c_char) -> *mut c_void;
type Free = unsafe extern "C" fn(*mut c_void);
type RecNew = unsafe extern "C" fn(*mut c_void, c_float) -> *mut c_void;
type Accept = unsafe extern "C" fn(*mut c_void, *const i16, c_int) -> c_int;
type GetText = unsafe extern "C" fn(*mut c_void) -> *const c_char;
type SetLog = unsafe extern "C" fn(c_int);

struct Vosk {
    _lib: libloading::Library,
    model: *mut c_void,
    rec: *mut c_void,
    model_free: Free,
    rec_free: Free,
    reset: Free,
    accept: Accept,
    result: GetText,
    partial: GetText,
}

impl Vosk {
    fn load(base: &Path, sample_rate: f32) -> Result<Self, String> {
        let path = lib_dir(base).join(LIB_NAME);
        unsafe {
            #[cfg(windows)]
            let lib: libloading::Library = libloading::os::windows::Library::load_with_flags(
                &path,
                libloading::os::windows::LOAD_WITH_ALTERED_SEARCH_PATH,
            )
            .map_err(|e| crate::i18n::tf("rs.voskLoadFail", &[("error", &e)]))?
            .into();
            #[cfg(not(windows))]
            let lib = libloading::Library::new(&path).map_err(|e| crate::i18n::tf("rs.voskLoadFail", &[("error", &e)]))?;

            macro_rules! sym {
                ($t:ty, $n:literal) => {
                    *lib.get::<$t>(concat!($n, "\0").as_bytes()).map_err(|e| format!("Vosk sem {}: {e}", $n))?
                };
            }
            let set_log: SetLog = sym!(SetLog, "vosk_set_log_level");
            let model_new: ModelNew = sym!(ModelNew, "vosk_model_new");
            let rec_new: RecNew = sym!(RecNew, "vosk_recognizer_new");
            let model_free: Free = sym!(Free, "vosk_model_free");
            let rec_free: Free = sym!(Free, "vosk_recognizer_free");
            let reset: Free = sym!(Free, "vosk_recognizer_reset");
            let accept: Accept = sym!(Accept, "vosk_recognizer_accept_waveform_s");
            let result: GetText = sym!(GetText, "vosk_recognizer_result");
            let partial: GetText = sym!(GetText, "vosk_recognizer_partial_result");

            set_log(-1);
            let mpath = CString::new(model_dir(base).to_string_lossy().as_bytes()).unwrap();
            let model = model_new(mpath.as_ptr());
            if model.is_null() {
                return Err(crate::i18n::t("rs.voiceModelBad"));
            }
            let rec = rec_new(model, sample_rate);
            if rec.is_null() {
                model_free(model);
                return Err(crate::i18n::t("rs.recognizerFail"));
            }
            Ok(Self { _lib: lib, model, rec, model_free, rec_free, reset, accept, result, partial })
        }
    }

    /// Some(texto final) quando uma frase termina; senão atualiza `partial`.
    fn feed(&mut self, samples: &[i16], partial: &mut String) -> Option<String> {
        unsafe {
            let done = (self.accept)(self.rec, samples.as_ptr(), samples.len() as c_int) == 1;
            let json = CStr::from_ptr(if done { (self.result)(self.rec) } else { (self.partial)(self.rec) });
            let v: serde_json::Value = serde_json::from_slice(json.to_bytes()).unwrap_or_default();
            if done {
                partial.clear();
                Some(v["text"].as_str().unwrap_or_default().trim().to_string())
            } else {
                *partial = v["partial"].as_str().unwrap_or_default().trim().to_string();
                None
            }
        }
    }

    fn reset(&mut self) {
        unsafe { (self.reset)(self.rec) }
    }
}

impl Drop for Vosk {
    fn drop(&mut self) {
        unsafe {
            (self.rec_free)(self.rec);
            (self.model_free)(self.model);
        }
    }
}

// ---------- Whisper (whisper-server do whisper.cpp como processo filho) ----------
struct Whisper {
    app: AppHandle,
    child: Child,
    port: u16,
    http: reqwest::blocking::Client,
    ready: bool,
}

impl Whisper {
    fn start(app: &AppHandle, base: &Path, variant: &str, language: &str) -> Result<Self, String> {
        let dir = whisper_bin_dir(base, variant);
        let economy = crate::engines::economy() && whisper_base_model(base).exists();
        let model = if economy { whisper_base_model(base) } else { whisper_dir(base).join("model.bin") };
        let expect = match (economy, variant) { (true, _) => 2000, (false, "cuda") => 4000, _ => 6000 };
        crate::engines::set(app, "whisper", "loading", expect);
        let port = TcpListener::bind("127.0.0.1:0")
            .and_then(|l| l.local_addr())
            .map(|a| a.port())
            .map_err(|e| e.to_string())?;
        let max = if crate::engines::economy() { 4 } else { 8 };
        let threads = if variant == "cuda" { if crate::engines::economy() { 2 } else { 4 } } else { std::thread::available_parallelism().map(|n| n.get().min(max)).unwrap_or(4) };
        let mut cmd = Command::new(dir.join(WHISPER_SERVER));
        cmd.current_dir(&dir)
            .arg("-m")
            .arg(&model)
            .args(["--host", "127.0.0.1", "--port", &port.to_string()])
            .args(["-l", language, "-t", &threads.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        crate::log::info("voice", format!("Starting Whisper ({variant}, {} model, {threads} threads, language {language}, port {port})", if economy { "base" } else { "turbo" }));
        let child = cmd.spawn().map_err(|e| {
            crate::log::error("voice", format!("Failed to start Whisper: {e}"));
            crate::i18n::tf("rs.whisperStartFail", &[("error", &e)])
        })?;
        crate::proc_guard::attach(&child);
        crate::proc_guard::remember(&whisper_pid_file(base), &child);
        crate::log::info("voice", format!("Whisper process started (pid {})", child.id()));
        let http = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(60))
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Self { app: app.clone(), child, port, http, ready: false })
    }

    /// Verificação rápida, sem bloquear a escuta.
    fn check_ready(&mut self) -> bool {
        if !self.ready {
            let ok = self.http.get(format!("http://127.0.0.1:{}/", self.port)).timeout(Duration::from_millis(300)).send()
                .map(|r| r.status().is_success()).unwrap_or(false);
            if ok {
                self.ready = true;
                crate::log::info("voice", "Whisper ready");
                crate::engines::set(&self.app, "whisper", "ready", 0);
            }
        }
        self.ready
    }

    fn wait_ready(&mut self) -> Result<(), String> {
        if self.ready {
            return Ok(());
        }
        let t0 = Instant::now();
        let deadline = t0 + Duration::from_secs(90);
        while Instant::now() < deadline {
            if let Ok(Some(st)) = self.child.try_wait() {
                crate::log::error("voice", format!("Whisper exited unexpectedly while loading ({st})"));
                return Err(crate::i18n::tf("rs.whisperCrashed", &[("status", &st)]));
            }
            let ok = self
                .http
                .get(format!("http://127.0.0.1:{}/", self.port))
                .timeout(Duration::from_secs(2))
                .send()
                .map(|r| r.status().is_success())
                .unwrap_or(false);
            if ok {
                self.ready = true;
                crate::log::info("voice", format!("Whisper ready in {} ms", t0.elapsed().as_millis()));
                crate::engines::set(&self.app, "whisper", "ready", 0);
                return Ok(());
            }
            std::thread::sleep(Duration::from_millis(300));
        }
        crate::log::error("voice", "Whisper took more than 90 s to load");
        Err(crate::i18n::t("rs.whisperSlow"))
    }

    fn transcribe(&mut self, wav: Vec<u8>, language: &str, prompt: &str) -> Result<String, String> {
        self.wait_ready()?;
        use reqwest::blocking::multipart::{Form, Part};
        let part = Part::bytes(wav).file_name("cmd.wav").mime_str("audio/wav").map_err(|e| e.to_string())?;
        let form = Form::new()
            .part("file", part)
            .text("response_format", "json")
            .text("temperature", "0.0")
            .text("language", language.to_string())
            .text("prompt", prompt.to_string());
        let v: serde_json::Value = self
            .http
            .post(format!("http://127.0.0.1:{}/inference", self.port))
            .multipart(form)
            .send()
            .map_err(|e| format!("Whisper: {e}"))?
            .json()
            .map_err(|e| format!("Whisper: {e}"))?;
        let text = v["text"].as_str().unwrap_or_default().trim().to_string();
        // [BLANK_AUDIO], (música) etc.
        Ok(if text.starts_with('[') || text.starts_with('(') { String::new() } else { text })
    }
}

impl Drop for Whisper {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        crate::log::info("voice", "Whisper unloaded from memory");
        crate::engines::set(&self.app, "whisper", "off", 0);
    }
}

// ---------- Texto ----------
pub fn norm(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .map(|c| match c {
            'á' | 'à' | 'â' | 'ã' => 'a',
            'é' | 'ê' => 'e',
            'í' => 'i',
            'ó' | 'ô' | 'õ' => 'o',
            'ú' | 'ü' => 'u',
            'ç' => 'c',
            c => c,
        })
        .collect()
}

fn lev(a: &[char], b: &[char]) -> usize {
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.iter().enumerate() {
        let mut cur = vec![i + 1];
        for (j, cb) in b.iter().enumerate() {
            cur.push((prev[j] + (ca != cb) as usize).min(prev[j + 1] + 1).min(cur[j] + 1));
        }
        prev = cur;
    }
    prev[b.len()]
}

/// Procura qualquer palavra-chave (tolerando pequenos erros em palavras longas)
/// e devolve o texto depois dela. None se nenhuma aparece.
fn after_wake(text: &str, wakes: &[Vec<char>]) -> Option<String> {
    let n: Vec<char> = norm(text).chars().collect();
    let orig: Vec<char> = text.chars().collect();
    let orig = if orig.len() == n.len() { orig } else { n.clone() };
    let mut i = 0;
    while i < n.len() {
        if !n[i].is_alphanumeric() {
            i += 1;
            continue;
        }
        let s = i;
        while i < n.len() && n[i].is_alphanumeric() {
            i += 1;
        }
        let tok = &n[s..i];
        let hit = wakes.iter().any(|w| tok == &w[..] || (w.len() >= 5 && lev(tok, w) <= w.len() / 5));
        if hit {
            let rest: String = orig[i..].iter().collect();
            return Some(rest.trim_start_matches(|c: char| !c.is_alphanumeric()).trim().to_string());
        }
    }
    None
}

// ---------- Áudio ----------
fn rms(s: &[i16]) -> f32 {
    if s.is_empty() {
        return 0.0;
    }
    (s.iter().map(|&x| (x as f32) * (x as f32)).sum::<f32>() / s.len() as f32).sqrt()
}

/// Reamostra para 16 kHz mono e gera um WAV PCM16.
fn to_wav_16k(samples: &[i16], rate: u32) -> Vec<u8> {
    let ratio = rate as f64 / 16000.0;
    let n = (samples.len() as f64 / ratio) as usize;
    let out: Vec<i16> = (0..n)
        .map(|i| {
            let pos = i as f64 * ratio;
            let k = pos as usize;
            let frac = pos - k as f64;
            let a = samples[k.min(samples.len() - 1)] as f64;
            let b = samples[(k + 1).min(samples.len() - 1)] as f64;
            (a + (b - a) * frac) as i16
        })
        .collect();
    let data_len = (out.len() * 2) as u32;
    let mut w = Vec::with_capacity(44 + data_len as usize);
    w.extend_from_slice(b"RIFF");
    w.extend_from_slice(&(36 + data_len).to_le_bytes());
    w.extend_from_slice(b"WAVEfmt ");
    w.extend_from_slice(&16u32.to_le_bytes());
    w.extend_from_slice(&1u16.to_le_bytes()); // PCM
    w.extend_from_slice(&1u16.to_le_bytes()); // mono
    w.extend_from_slice(&16000u32.to_le_bytes());
    w.extend_from_slice(&32000u32.to_le_bytes());
    w.extend_from_slice(&2u16.to_le_bytes());
    w.extend_from_slice(&16u16.to_le_bytes());
    w.extend_from_slice(b"data");
    w.extend_from_slice(&data_len.to_le_bytes());
    for s in out {
        w.extend_from_slice(&s.to_le_bytes());
    }
    w
}

// ---------- Engine ----------
pub struct VoiceOptions {
    pub wake_words: Vec<String>,
    pub language: String,
    /// "auto" | "cuda" | "cpu"
    pub gpu: String,
    /// Texto de contexto pro Whisper (nomes dos dispositivos), melhora a precisão.
    pub hints: Arc<Mutex<String>>,
}

pub struct VoiceHandle {
    stop: Arc<AtomicBool>,
    listen_now: Arc<AtomicBool>,
    /// Microfone e modelo abertos
    ready: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl VoiceHandle {
    pub fn listen_now(&self) {
        self.listen_now.store(true, Ordering::SeqCst);
    }

    /// Falso quando a engine não conseguiu abrir ou já terminou.
    pub fn alive(&self) -> bool {
        self.thread.as_ref().is_some_and(|t| !t.is_finished())
    }

    pub fn is_ready(&self) -> bool {
        self.alive() && self.ready.load(Ordering::SeqCst)
    }
}

impl Drop for VoiceHandle {
    fn drop(&mut self) {
        crate::log::info("voice", "Stopping voice engine");
        self.stop.store(true, Ordering::SeqCst);
        // Ainda carregando: não espera, a thread se encerra sozinha ao terminar de abrir
        if !self.ready.load(Ordering::SeqCst) {
            return;
        }
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

fn emit_state(app: &AppHandle, s: &str) {
    static LAST: Mutex<String> = Mutex::new(String::new());
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if *last != s {
        crate::log::info("voice", format!("State: {s}"));
        *last = s.to_string();
    }
    let _ = app.emit("voice-state", s);
}

enum Mode {
    Wake,
    /// Só Vosk: a próxima frase vira comando.
    VoskCommand(Instant),
    /// Gravando para o Whisper.
    /// `check_wake`: frase gravada só para o Whisper procurar a palavra-chave (modo GPU).
    Record { start: Instant, last_voice: Instant, had_speech: bool, from_wake: bool, check_wake: bool, buf: Vec<i16> },
}

fn fresh_record(from_wake: bool, buf: Vec<i16>) -> Mode {
    let now = Instant::now();
    Mode::Record { start: now, last_voice: now, had_speech: from_wake, from_wake, check_wake: false, buf }
}

type Setup = (cpal::Stream, Vosk, mpsc::Receiver<Vec<i16>>, u32);

fn open_mic(base: &Path) -> Result<Setup, String> {
    let t0 = Instant::now();
    let dev = cpal::default_host().default_input_device().ok_or_else(|| crate::i18n::t("rs.noMic"))?;
    let cfg = dev.default_input_config().map_err(|e| crate::i18n::tf("rs.micUnavailable", &[("error", &e)]))?;
    let ch = cfg.channels() as usize;
    let rate = cfg.sample_rate();
    let (tx, rx) = mpsc::channel::<Vec<i16>>();
    let err = |e: cpal::Error| {
        if e.kind() == cpal::ErrorKind::Xrun {
            crate::log::warn("voice", "Microphone audio overrun; some speech may have been lost.");
        } else {
            crate::log::error("voice", format!("Microphone: {e}"));
        }
    };
    let stream = match cfg.sample_format() {
        cpal::SampleFormat::F32 => dev.build_input_stream(
            cfg.config(),
            move |d: &[f32], _: &_| { let _ = tx.send(d.chunks(ch).map(|f| (f[0].clamp(-1.0, 1.0) * 32767.0) as i16).collect()); },
            err, None),
        cpal::SampleFormat::I16 => dev.build_input_stream(
            cfg.config(),
            move |d: &[i16], _: &_| { let _ = tx.send(d.chunks(ch).map(|f| f[0]).collect()); },
            err, None),
        cpal::SampleFormat::U16 => dev.build_input_stream(
            cfg.config(),
            move |d: &[u16], _: &_| { let _ = tx.send(d.chunks(ch).map(|f| (f[0] as i32 - 32768) as i16).collect()); },
            err, None),
        f => return Err(crate::i18n::tf("rs.audioFormat", &[("format", &format!("{f:?}"))])),
    }
    .map_err(|e| crate::i18n::tf("rs.micOpenFail", &[("error", &e)]))?;
    crate::log::debug("voice", format!("Microphone configured in {} ms, loading wake word model", t0.elapsed().as_millis()));
    let t0 = Instant::now();
    let vosk = Vosk::load(base, rate as f32)?;
    crate::log::debug("voice", format!("Wake word model loaded in {} ms", t0.elapsed().as_millis()));
    stream.play().map_err(|e| crate::i18n::tf("rs.micStartFail", &[("error", &e)]))?;
    Ok((stream, vosk, rx, rate))
}

/// Inicia a escuta numa thread dedicada (stream do cpal e Vosk não são Send) e volta na hora:
/// com o disco frio o modelo pode levar dezenas de segundos, e a interface não pode esperar.
/// O resultado chega pelos eventos "voice-state" e "voice-error".
pub fn start(app: AppHandle, base: PathBuf, opts: VoiceOptions, on_wake: impl Fn(&AppHandle) + Send + 'static) -> VoiceHandle {
    let stop = Arc::new(AtomicBool::new(false));
    let listen_now = Arc::new(AtomicBool::new(false));
    let ready = Arc::new(AtomicBool::new(false));
    let (s2, l2, r2) = (stop.clone(), listen_now.clone(), ready.clone());
    let wakes: Vec<Vec<char>> = opts
        .wake_words
        .iter()
        .map(|w| norm(w.trim()).chars().collect::<Vec<char>>())
        .filter(|w| !w.is_empty())
        .collect();

    emit_state(&app, "loading");
    let thread = std::thread::spawn(move || {
        let t0 = Instant::now();
        let opened = open_mic(&base);
        // Desligada ou trocada por outra enquanto carregava: sai sem mexer no estado
        if s2.load(Ordering::SeqCst) {
            crate::log::info("voice", "Voice engine discarded while loading");
            return;
        }
        let (_stream, mut vosk, rx, rate) = match opened {
            Ok(v) => v,
            Err(e) => {
                crate::log::error("voice", format!("Voice engine failed to start: {e}"));
                let _ = app.emit("voice-error", e);
                emit_state(&app, "off");
                return;
            }
        };
        r2.store(true, Ordering::SeqCst);
        crate::log::info("voice", format!("Voice engine ready in {} ms", t0.elapsed().as_millis()));
        // O Whisper carrega o modelo em segundo plano enquanto o app fica ouvindo.
        let variant = usable_variant(&base, &opts.gpu);
        let has_whisper = variant.is_some();
        // Com GPU o Whisper também procura a palavra de ativação em cada frase: reconhece
        // palavras que o Vosk (só português) não conhece, como "Windows" ou "Jarvis".
        // Fica desligado no modo econômico (só o Vosk escuta a palavra de ativação).
        let whisper_wake = variant == Some("cuda") && !crate::engines::economy();
        let mut whisper: Option<Whisper> = None;
        // Carrega ao abrir (exceto no modo econômico) e libera após o tempo sem uso configurado
        if has_whisper && !crate::engines::economy() {
            let _ = ensure_whisper(&app, &mut whisper, &base, variant, &opts.language).map_err(|e| crate::log::error("voice", e));
        }
        let mut whisper_used = Instant::now();
        let mut last_ready_check = Instant::now();
        crate::log::info("voice", format!("Microphone open ({rate} Hz). Whisper: {}", variant.unwrap_or("not installed")));

        emit_state(&app, "idle");
        let preroll_len = (rate as f32 * 1.5) as usize;
        let mut preroll: VecDeque<i16> = VecDeque::with_capacity(preroll_len);
        let mut mode = Mode::Wake;
        let mut partial = String::new();
        let mut last_partial = String::new();
        let mut floor = 300f32;
        let mut last_level = Instant::now();
        // Interrupção (barge-in): nível do eco da própria fala e tempo de voz acima dele
        let mut echo = 0f32;
        let mut loud_ms = 0u32;
        let mut speak_since: Option<Instant> = None;

        while !s2.load(Ordering::SeqCst) {
            if let Some(w) = whisper.as_mut() {
                if !w.ready && last_ready_check.elapsed() > Duration::from_millis(500) {
                    last_ready_check = Instant::now();
                    if w.check_ready() { whisper_used = Instant::now(); }
                }
                if w.ready && matches!(mode, Mode::Wake) && whisper_used.elapsed().as_secs() > crate::engines::idle_secs("whisper") {
                    crate::log::info("voice", "Whisper idle timeout reached");
                    whisper = None;
                }
            }
            if l2.swap(false, Ordering::SeqCst) {
                crate::log::debug("voice", "Manual listening (microphone button)");
                vosk.reset();
                if has_whisper { let _ = ensure_whisper(&app, &mut whisper, &base, variant, &opts.language).map_err(|e| crate::log::error("voice", e)); }
                mode = if has_whisper { fresh_record(false, Vec::new()) } else { Mode::VoskCommand(Instant::now()) };
                emit_state(&app, "listening");
            }

            if let Ok(samples) = rx.recv_timeout(Duration::from_millis(100)) {
                let level = rms(&samples);
                let active = !matches!(mode, Mode::Wake | Mode::Record { check_wake: true, .. });
                // Nível do microfone para o orbe (~20 fps, só enquanto ouve o comando)
                if active && last_level.elapsed() > Duration::from_millis(50) {
                    last_level = Instant::now();
                    let _ = app.emit("voice-level", (level / 6000.0).min(1.0));
                }

                match &mut mode {
                    Mode::Wake if crate::tts::is_speaking() => {
                        // O microfone também capta a fala do alto-falante. O eco tem nível
                        // estável; a voz do usuário, perto do microfone, fica bem acima dele.
                        let since = *speak_since.get_or_insert_with(|| { echo = level; loud_ms = 0; Instant::now() });
                        let chunk_ms = (samples.len() as u64 * 1000 / rate.max(1) as u64) as u32;
                        let limit = (echo * 3.0).max(floor * 5.0).max(1200.0);
                        if since.elapsed() < Duration::from_millis(400) {
                            echo = echo.max(level); // início da fala: aprende o eco
                        } else if level > limit {
                            loud_ms += chunk_ms;
                        } else {
                            echo = echo * 0.9 + level * 0.1;
                            if level < limit * 0.6 { loud_ms = 0; }
                        }
                        preroll.extend(&samples);
                        while preroll.len() > preroll_len {
                            preroll.pop_front();
                        }
                        let fin = vosk.feed(&samples, &mut partial);
                        let heard = fin.unwrap_or_else(|| partial.clone());
                        let wake = heard != last_partial && after_wake(&heard, &wakes).is_some();
                        last_partial = heard;
                        if wake || loud_ms >= 300 {
                            crate::log::info("voice", format!("User spoke over the assistant ({}, level {:.0}, echo {:.0})", if wake { "wake word" } else { "voice" }, level, echo));
                            crate::tts::barge_in(&app, if wake { "wake word" } else { "voice" });
                            speak_since = None;
                            on_wake(&app);
                            emit_state(&app, "listening");
                            vosk.reset();
                            partial.clear();
                            last_partial.clear();
                            mode = if has_whisper {
                                let _ = ensure_whisper(&app, &mut whisper, &base, variant, &opts.language).map_err(|e| crate::log::error("voice", e));
                                fresh_record(true, preroll.drain(..).collect())
                            } else {
                                Mode::VoskCommand(Instant::now())
                            };
                        }
                    }
                    Mode::Wake => {
                        speak_since = None;
                        floor = floor * 0.98 + level.min(floor * 4.0) * 0.02;
                        preroll.extend(&samples);
                        while preroll.len() > preroll_len {
                            preroll.pop_front();
                        }
                        let fin = vosk.feed(&samples, &mut partial);
                        if let Some(f) = fin.as_ref().filter(|f| !f.is_empty()) {
                            crate::log::debug("voice", format!("Vosk heard: \"{f}\""));
                            let _ = app.emit("voice-heard", f);
                        }
                        let heard = fin.clone().unwrap_or_else(|| partial.clone());
                        if heard != last_partial && after_wake(&heard, &wakes).is_some() {
                            crate::log::info("voice", format!("Wake word detected (Vosk): \"{heard}\""));
                            on_wake(&app);
                            emit_state(&app, "listening");
                            if has_whisper {
                                // Carrega enquanto o usuário fala o comando
                                let _ = ensure_whisper(&app, &mut whisper, &base, variant, &opts.language).map_err(|e| crate::log::error("voice", e));
                                mode = fresh_record(true, preroll.drain(..).collect());
                                vosk.reset();
                            } else {
                                let cmd = fin.and_then(|t| after_wake(&t, &wakes)).unwrap_or_default();
                                if cmd.is_empty() {
                                    mode = Mode::VoskCommand(Instant::now());
                                } else {
                                    crate::log::info("voice", format!("Command: \"{cmd}\""));
                                    let _ = app.emit("voice-command", cmd);
                                    emit_state(&app, "idle");
                                }
                            }
                        }
                        last_partial = heard;
                        // Começou a falar: grava a frase para o Whisper conferir a palavra-chave
                        if whisper_wake && whisper.is_some() && matches!(mode, Mode::Wake) && level > (floor * 3.0).max(400.0) {
                            let now = Instant::now();
                            mode = Mode::Record { start: now, last_voice: now, had_speech: true, from_wake: false, check_wake: true, buf: preroll.drain(..).collect() };
                        }
                    }
                    Mode::VoskCommand(_) => match vosk.feed(&samples, &mut partial) {
                        Some(t) if !t.is_empty() => {
                            let cmd = after_wake(&t, &wakes).unwrap_or(t);
                            if !cmd.is_empty() {
                                crate::log::info("voice", format!("Command: \"{cmd}\""));
                                    let _ = app.emit("voice-command", cmd);
                                mode = Mode::Wake;
                                emit_state(&app, "idle");
                            }
                        }
                        Some(_) => {}
                        None => {
                            let shown = after_wake(&partial, &wakes).unwrap_or_else(|| partial.clone());
                            let _ = app.emit("voice-partial", shown);
                        }
                    },
                    Mode::Record { buf, last_voice, had_speech, from_wake, check_wake, .. } => {
                        buf.extend_from_slice(&samples);
                        if *check_wake {
                            // O Vosk ainda pode reconhecer a palavra antes (feedback imediato)
                            let fin = vosk.feed(&samples, &mut partial);
                            let heard = fin.unwrap_or_else(|| partial.clone());
                            if after_wake(&heard, &wakes).is_some() {
                                *check_wake = false;
                                *from_wake = true;
                                on_wake(&app);
                                emit_state(&app, "listening");
                            }
                        }
                        if level > (floor * 3.0).max(400.0) {
                            *last_voice = Instant::now();
                            *had_speech = true;
                        }
                    }
                }
            }

            // Timeouts / fim da gravação
            match &mode {
                Mode::VoskCommand(since) if since.elapsed() > VOSK_COMMAND_TIMEOUT => {
                    mode = Mode::Wake;
                    emit_state(&app, "idle");
                }
                Mode::Record { start, last_voice, had_speech, .. } => {
                    let done = (*had_speech && last_voice.elapsed() > SILENCE_END && start.elapsed() > Duration::from_millis(700))
                        || start.elapsed() > MAX_RECORD
                        || (!*had_speech && start.elapsed() > NO_SPEECH_TIMEOUT);
                    if !done {
                        continue;
                    }
                    let Mode::Record { buf, had_speech, from_wake, check_wake, .. } = std::mem::replace(&mut mode, Mode::Wake) else { unreachable!() };
                    if check_wake {
                        // Frase comum: só vira comando se o Whisper ouvir uma palavra-chave
                        let prompt = format!("{}.", opts.wake_words.join(", "));
                        let t0 = Instant::now();
                        let text = match ensure_whisper(&app, &mut whisper, &base, variant, &opts.language).and_then(|w| w.transcribe(to_wav_16k(&buf, rate), &opts.language, &prompt)) {
                            Ok(t) => t,
                            Err(e) => { crate::log::error("voice", e); String::new() }
                        };
                        crate::log::debug("voice", format!("Whisper (wake word, {} ms): \"{text}\"", t0.elapsed().as_millis()));
                        while rx.try_recv().is_ok() {}
                        vosk.reset();
                        partial.clear();
                        last_partial.clear();
                        if let Some(cmd) = after_wake(&text, &wakes) {
                            on_wake(&app);
                            if cmd.is_empty() {
                                mode = fresh_record(false, Vec::new());
                                emit_state(&app, "listening");
                            } else {
                                emit_state(&app, "listening");
                                crate::log::info("voice", format!("Command: \"{cmd}\""));
                                    let _ = app.emit("voice-command", cmd);
                                emit_state(&app, "idle");
                            }
                        }
                        continue;
                    }
                    let _ = app.emit("voice-level", 0.0);
                    if !had_speech || buf.is_empty() {
                        emit_state(&app, "idle");
                        continue;
                    }
                    emit_state(&app, "transcribing");
                    let prompt = opts.hints.lock().unwrap().clone();
                    let t0 = Instant::now();
                    let result = ensure_whisper(&app, &mut whisper, &base, variant, &opts.language).and_then(|w| w.transcribe(to_wav_16k(&buf, rate), &opts.language, &prompt));
                    // Usou: reinicia o tempo até liberar
                    whisper_used = Instant::now();
                    if whisper.is_some() { crate::engines::set(&app, "whisper", "ready", 0); }
                    match &result {
                        Ok(t) => crate::log::info("voice", format!("Whisper transcribed in {} ms: \"{t}\"", t0.elapsed().as_millis())),
                        Err(e) => crate::log::error("voice", e.clone()),
                    }
                    while rx.try_recv().is_ok() {} // descarta o áudio acumulado durante a transcrição
                    vosk.reset();
                    partial.clear();
                    last_partial.clear();
                    match result {
                        Ok(text) => {
                            let cmd = after_wake(&text, &wakes).unwrap_or(text);
                            if !cmd.is_empty() {
                                crate::log::info("voice", format!("Command: \"{cmd}\""));
                                    let _ = app.emit("voice-command", cmd);
                                emit_state(&app, "idle");
                            } else if from_wake {
                                // Só a palavra-chave: espera o comando
                                mode = fresh_record(false, Vec::new());
                                emit_state(&app, "listening");
                            } else {
                                emit_state(&app, "idle");
                            }
                        }
                        Err(e) => {
                            let _ = app.emit("voice-error", e);
                            emit_state(&app, "idle");
                        }
                    }
                }
                _ => {}
            }
        }
        drop(whisper);
        emit_state(&app, "off");
    });

    VoiceHandle { stop, listen_now, ready, thread: Some(thread) }
}

// ---------- Instalação (fontes em downloads.json) ----------
use crate::downloads;

/// Extrai o zip removendo a pasta raiz. `flat` = só arquivos, sem subpastas.
pub(crate) fn extract(bytes: &[u8], dest: &Path, flat: bool) -> Result<(), String> {
    let mut ar = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    for i in 0..ar.len() {
        let mut f = ar.by_index(i).map_err(|e| e.to_string())?;
        let Some(p) = f.enclosed_name() else { continue };
        let rel: PathBuf = if flat { p.file_name().map(PathBuf::from).unwrap_or_default() } else { p.components().skip(1).collect() };
        if rel.as_os_str().is_empty() || f.is_dir() {
            continue;
        }
        let out = dest.join(rel);
        if let Some(parent) = out.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut data = Vec::new();
        f.read_to_end(&mut data).map_err(|e| e.to_string())?;
        std::fs::write(&out, data).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Vosk: motor + modelo pt pequeno (~40 MB), usado para a palavra-chave.
pub async fn install(app: &AppHandle, base: &Path) -> Result<(), String> {
    if !cfg!(windows) {
        return Err(crate::i18n::t("rs.windowsOnly"));
    }
    crate::log::info("voice", "Installing wake word detector (Vosk)");
    let lib = downloads::bytes(app, "vosk_lib_windows", &crate::i18n::t("rs.voiceEngine")).await?;
    extract(&lib, &lib_dir(base), true)?;
    let model = downloads::bytes(app, "vosk_model_pt", &crate::i18n::t("rs.wakeModel")).await?;
    let mdir = model_dir(base);
    let _ = std::fs::remove_dir_all(&mdir);
    extract(&model, &mdir, false)?;
    std::fs::write(mdir.join(".ok"), "").map_err(|e| e.to_string())?;
    crate::log::info("voice", "Wake word detector installed");
    downloads::progress(app, &crate::i18n::t("rs.done"), 100);
    Ok(())
}

/// Whisper: whisper-server + large-v3-turbo q5_0 (~550 MB).
/// `variant` "cuda" baixa o pacote com CUDA 12 (~700 MB, já inclui as DLLs do CUDA).
pub async fn install_whisper(app: &AppHandle, base: &Path, variant: &str) -> Result<(), String> {
    if !cfg!(windows) {
        return Err(crate::i18n::t("rs.windowsOnly"));
    }
    let dir = whisper_bin_dir(base, variant);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(dir.join(".ok"));

    let (key, stage) = if variant == "cuda" {
        ("whisper_bin_cuda_windows", crate::i18n::t("rs.whisperGpu"))
    } else {
        ("whisper_bin_cpu_windows", crate::i18n::t("rs.whisperEngine"))
    };
    crate::log::info("voice", format!("Installing Whisper ({variant})"));
    downloads::progress(app, &crate::i18n::t("rs.findWhisper"), 0);
    let zip = downloads::bytes(app, key, &stage).await?;
    extract(&zip, &dir, true)?;
    drop(zip);
    if !dir.join(WHISPER_SERVER).exists() {
        return Err(crate::i18n::t("rs.whisperNoServer"));
    }
    let model = whisper_dir(base).join("model.bin");
    if !model.exists() {
        downloads::to_file(app, "whisper_model_turbo", &model, &crate::i18n::t("rs.whisperTurbo")).await?;
    }
    std::fs::write(dir.join(".ok"), "").map_err(|e| e.to_string())?;
    crate::log::info("voice", format!("Whisper installed ({variant})"));
    downloads::progress(app, &crate::i18n::t("rs.done"), 100);
    Ok(())
}

/// Modelo Whisper leve do modo econômico (~150 MB), baixado só quando o modo é ligado.
pub async fn install_whisper_base(app: &AppHandle, base: &Path) -> Result<(), String> {
    let model = whisper_base_model(base);
    if model.exists() {
        return Ok(());
    }
    crate::log::info("voice", "Downloading Whisper base model (economy mode)");
    downloads::to_file(app, "whisper_model_base", &model, &crate::i18n::t("rs.whisperLight")).await?;
    crate::log::info("voice", "Whisper base model installed");
    downloads::progress(app, &crate::i18n::t("rs.done"), 100);
    Ok(())
}
