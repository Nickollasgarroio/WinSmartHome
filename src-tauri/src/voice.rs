//! Voz offline.
//! - Vosk (leve, sempre ligado) detecta a palavra-chave.
//! - Whisper (whisper.cpp, large-v3-turbo q5) transcreve o comando com alta precisão.
//! - Sem Whisper instalado, o Vosk faz tudo (modo antigo).
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::collections::VecDeque;
use std::ffi::{c_char, c_float, c_int, c_void, CStr, CString};
use std::io::{Cursor, Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const VOSK_LIB_URL: &str = "https://github.com/alphacep/vosk-api/releases/download/v0.3.45/vosk-win64-0.3.45.zip";
const VOSK_MODEL_URL: &str = "https://alphacephei.com/vosk/models/vosk-model-small-pt-0.3.zip";
/// A release "latest" às vezes vem sem binários; os builds ficam nas releases bNNNN.
const WHISPER_RELEASES_API: &str = "https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=20";
const WHISPER_MODEL_URL: &str = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin";

const VOSK_COMMAND_TIMEOUT: Duration = Duration::from_secs(8);
const SILENCE_END: Duration = Duration::from_millis(900);
const MAX_RECORD: Duration = Duration::from_secs(12);
const NO_SPEECH_TIMEOUT: Duration = Duration::from_secs(6);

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
            .map_err(|e| format!("Falha ao carregar Vosk: {e}"))?
            .into();
            #[cfg(not(windows))]
            let lib = libloading::Library::new(&path).map_err(|e| format!("Falha ao carregar Vosk: {e}"))?;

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
                return Err("Modelo de voz inválido — reinstale em Configurações.".into());
            }
            let rec = rec_new(model, sample_rate);
            if rec.is_null() {
                model_free(model);
                return Err("Falha ao criar o reconhecedor de voz.".into());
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
    child: Child,
    port: u16,
    http: reqwest::blocking::Client,
    ready: bool,
}

impl Whisper {
    fn start(base: &Path, variant: &str, language: &str) -> Result<Self, String> {
        let dir = whisper_bin_dir(base, variant);
        let model = whisper_dir(base).join("model.bin");
        let port = TcpListener::bind("127.0.0.1:0")
            .and_then(|l| l.local_addr())
            .map(|a| a.port())
            .map_err(|e| e.to_string())?;
        let threads = if variant == "cuda" { 4 } else { std::thread::available_parallelism().map(|n| n.get().min(8)).unwrap_or(4) };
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
        let child = cmd.spawn().map_err(|e| format!("Falha ao iniciar o Whisper: {e}"))?;
        let http = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(60))
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Self { child, port, http, ready: false })
    }

    fn wait_ready(&mut self) -> Result<(), String> {
        if self.ready {
            return Ok(());
        }
        let deadline = Instant::now() + Duration::from_secs(90);
        while Instant::now() < deadline {
            if let Ok(Some(st)) = self.child.try_wait() {
                return Err(format!("O Whisper encerrou inesperadamente ({st})."));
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
                return Ok(());
            }
            std::thread::sleep(Duration::from_millis(300));
        }
        Err("O Whisper demorou demais para carregar.".into())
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
    thread: Option<JoinHandle<()>>,
}

impl VoiceHandle {
    pub fn listen_now(&self) {
        self.listen_now.store(true, Ordering::SeqCst);
    }
}

impl Drop for VoiceHandle {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

fn emit_state(app: &AppHandle, s: &str) {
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
    let dev = cpal::default_host().default_input_device().ok_or("Nenhum microfone encontrado.")?;
    let cfg = dev.default_input_config().map_err(|e| format!("Microfone indisponível: {e}"))?;
    let ch = cfg.channels() as usize;
    let rate = cfg.sample_rate();
    let (tx, rx) = mpsc::channel::<Vec<i16>>();
    let err = |e| eprintln!("microfone: {e}");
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
        f => return Err(format!("Formato de áudio não suportado: {f:?}")),
    }
    .map_err(|e| format!("Falha ao abrir o microfone: {e}"))?;
    let vosk = Vosk::load(base, rate as f32)?;
    stream.play().map_err(|e| format!("Falha ao iniciar o microfone: {e}"))?;
    Ok((stream, vosk, rx, rate))
}

/// Inicia a escuta numa thread dedicada (stream do cpal e Vosk não são Send).
pub fn start(app: AppHandle, base: PathBuf, opts: VoiceOptions, on_wake: impl Fn(&AppHandle) + Send + 'static) -> Result<VoiceHandle, String> {
    let stop = Arc::new(AtomicBool::new(false));
    let listen_now = Arc::new(AtomicBool::new(false));
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    let (s2, l2) = (stop.clone(), listen_now.clone());
    let wakes: Vec<Vec<char>> = opts
        .wake_words
        .iter()
        .map(|w| norm(w.trim()).chars().collect::<Vec<char>>())
        .filter(|w| !w.is_empty())
        .collect();

    let thread = std::thread::spawn(move || {
        let (_stream, mut vosk, rx, rate) = match open_mic(&base) {
            Ok(v) => { let _ = ready_tx.send(Ok(())); v }
            Err(e) => { let _ = ready_tx.send(Err(e)); return; }
        };
        // O Whisper carrega o modelo em segundo plano enquanto o app fica ouvindo.
        let variant = usable_variant(&base, &opts.gpu);
        let mut whisper = variant.and_then(|v| Whisper::start(&base, v, &opts.language).map_err(|e| eprintln!("{e}")).ok());
        // Com GPU o Whisper também procura a palavra-chave em cada frase falada: reconhece
        // palavras que o Vosk (só português) não conhece, como "Windows" ou "Jarvis".
        let whisper_wake = whisper.is_some() && variant == Some("cuda");

        emit_state(&app, "idle");
        let preroll_len = (rate as f32 * 1.5) as usize;
        let mut preroll: VecDeque<i16> = VecDeque::with_capacity(preroll_len);
        let mut mode = Mode::Wake;
        let mut partial = String::new();
        let mut last_partial = String::new();
        let mut floor = 300f32;
        let mut last_level = Instant::now();

        while !s2.load(Ordering::SeqCst) {
            if l2.swap(false, Ordering::SeqCst) {
                vosk.reset();
                mode = if whisper.is_some() { fresh_record(false, Vec::new()) } else { Mode::VoskCommand(Instant::now()) };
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
                    Mode::Wake => {
                        floor = floor * 0.98 + level.min(floor * 4.0) * 0.02;
                        preroll.extend(&samples);
                        while preroll.len() > preroll_len {
                            preroll.pop_front();
                        }
                        let fin = vosk.feed(&samples, &mut partial);
                        if let Some(f) = fin.as_ref().filter(|f| !f.is_empty()) {
                            let _ = app.emit("voice-heard", f);
                        }
                        let heard = fin.clone().unwrap_or_else(|| partial.clone());
                        if heard != last_partial && after_wake(&heard, &wakes).is_some() {
                            on_wake(&app);
                            emit_state(&app, "listening");
                            if whisper.is_some() {
                                mode = fresh_record(true, preroll.drain(..).collect());
                                vosk.reset();
                            } else {
                                let cmd = fin.and_then(|t| after_wake(&t, &wakes)).unwrap_or_default();
                                if cmd.is_empty() {
                                    mode = Mode::VoskCommand(Instant::now());
                                } else {
                                    let _ = app.emit("voice-command", cmd);
                                    emit_state(&app, "idle");
                                }
                            }
                        }
                        last_partial = heard;
                        // Começou a falar: grava a frase para o Whisper conferir a palavra-chave
                        if whisper_wake && matches!(mode, Mode::Wake) && level > (floor * 3.0).max(400.0) {
                            let now = Instant::now();
                            mode = Mode::Record { start: now, last_voice: now, had_speech: true, from_wake: false, check_wake: true, buf: preroll.drain(..).collect() };
                        }
                    }
                    Mode::VoskCommand(_) => match vosk.feed(&samples, &mut partial) {
                        Some(t) if !t.is_empty() => {
                            let cmd = after_wake(&t, &wakes).unwrap_or(t);
                            if !cmd.is_empty() {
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
                        let text = whisper.as_mut().unwrap().transcribe(to_wav_16k(&buf, rate), &opts.language, &prompt).unwrap_or_default();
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
                    let result = whisper.as_mut().unwrap().transcribe(to_wav_16k(&buf, rate), &opts.language, &prompt);
                    while rx.try_recv().is_ok() {} // descarta o áudio acumulado durante a transcrição
                    vosk.reset();
                    partial.clear();
                    last_partial.clear();
                    match result {
                        Ok(text) => {
                            let cmd = after_wake(&text, &wakes).unwrap_or(text);
                            if !cmd.is_empty() {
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

    match ready_rx.recv_timeout(Duration::from_secs(30)) {
        Ok(Ok(())) => Ok(VoiceHandle { stop, listen_now, thread: Some(thread) }),
        Ok(Err(e)) => { let _ = thread.join(); Err(e) }
        Err(_) => Err("Tempo esgotado ao iniciar a voz.".into()),
    }
}

// ---------- Instalação ----------
fn progress(app: &AppHandle, stage: &str, pct: u64) {
    let _ = app.emit("voice-install", serde_json::json!({ "stage": stage, "pct": pct }));
}

async fn download_with<F: FnMut(&[u8]) -> Result<(), String>>(app: &AppHandle, http: &reqwest::Client, url: &str, stage: &str, mut sink: F) -> Result<(), String> {
    let mut res = http.get(url).send().await.map_err(|e| format!("Falha no download: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("Falha no download ({}): {url}", res.status()));
    }
    let total = res.content_length().unwrap_or(0);
    let (mut got, mut last) = (0u64, u64::MAX);
    while let Some(chunk) = res.chunk().await.map_err(|e| format!("Falha no download: {e}"))? {
        sink(&chunk)?;
        got += chunk.len() as u64;
        let pct = if total > 0 { got * 100 / total } else { 0 };
        if pct != last {
            last = pct;
            progress(app, stage, pct);
        }
    }
    Ok(())
}

async fn download(app: &AppHandle, http: &reqwest::Client, url: &str, stage: &str) -> Result<Vec<u8>, String> {
    let mut buf = Vec::new();
    download_with(app, http, url, stage, |c| { buf.extend_from_slice(c); Ok(()) }).await?;
    Ok(buf)
}

async fn download_to_file(app: &AppHandle, http: &reqwest::Client, url: &str, dest: &Path, stage: &str) -> Result<(), String> {
    let tmp = dest.with_extension("part");
    let mut f = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
    download_with(app, http, url, stage, |c| f.write_all(c).map_err(|e| e.to_string())).await?;
    drop(f);
    std::fs::rename(&tmp, dest).map_err(|e| e.to_string())
}

/// Extrai o zip removendo a pasta raiz. `flat` = só arquivos, sem subpastas.
fn extract(bytes: &[u8], dest: &Path, flat: bool) -> Result<(), String> {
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

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().user_agent("WinSmartHome").build().map_err(|e| e.to_string())
}

/// Vosk: motor + modelo pt pequeno (~40 MB) — usado para a palavra-chave.
pub async fn install(app: &AppHandle, base: &Path) -> Result<(), String> {
    if !cfg!(windows) {
        return Err("Instalação automática disponível só no Windows por enquanto.".into());
    }
    let http = http_client()?;
    let lib = download(app, &http, VOSK_LIB_URL, "Motor de voz").await?;
    extract(&lib, &lib_dir(base), true)?;
    let model = download(app, &http, VOSK_MODEL_URL, "Modelo de palavra-chave").await?;
    let mdir = model_dir(base);
    let _ = std::fs::remove_dir_all(&mdir);
    extract(&model, &mdir, false)?;
    std::fs::write(mdir.join(".ok"), "").map_err(|e| e.to_string())?;
    progress(app, "Concluído", 100);
    Ok(())
}

/// Whisper: whisper-server (build mais recente do whisper.cpp) + large-v3-turbo q5_0 (~550 MB).
/// `variant` "cuda" baixa o pacote com CUDA 12 (~700 MB, já inclui as DLLs do CUDA).
pub async fn install_whisper(app: &AppHandle, base: &Path, variant: &str) -> Result<(), String> {
    if !cfg!(windows) {
        return Err("Instalação automática disponível só no Windows por enquanto.".into());
    }
    let http = http_client()?;
    let dir = whisper_bin_dir(base, variant);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(dir.join(".ok"));

    progress(app, "Procurando versão do Whisper", 0);
    let releases: serde_json::Value = http
        .get(WHISPER_RELEASES_API)
        .send()
        .await
        .map_err(|e| format!("GitHub: {e}"))?
        .json()
        .await
        .map_err(|e| format!("GitHub: {e}"))?;
    let wanted = |n: &str| {
        if variant == "cuda" {
            n.ends_with("x64.zip") && (n.contains("cuda-12") || n.contains("cublas-12"))
        } else {
            n == "whisper-bin-x64.zip"
        }
    };
    let url = releases
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|r| r["assets"].as_array().cloned().unwrap_or_default())
        .find(|a| wanted(a["name"].as_str().unwrap_or_default()))
        .and_then(|a| a["browser_download_url"].as_str().map(String::from))
        .ok_or("Não encontrei o pacote do Whisper para Windows no GitHub.")?;

    let stage = if variant == "cuda" { "Motor Whisper (placa de vídeo)" } else { "Motor Whisper" };
    let zip = download(app, &http, &url, stage).await?;
    extract(&zip, &dir, true)?;
    drop(zip);
    if !dir.join(WHISPER_SERVER).exists() {
        return Err("O pacote do Whisper não contém o whisper-server.".into());
    }
    let model = whisper_dir(base).join("model.bin");
    if !model.exists() {
        download_to_file(app, &http, WHISPER_MODEL_URL, &model, "Modelo Whisper turbo").await?;
    }
    std::fs::write(dir.join(".ok"), "").map_err(|e| e.to_string())?;
    progress(app, "Concluído", 100);
    Ok(())
}
