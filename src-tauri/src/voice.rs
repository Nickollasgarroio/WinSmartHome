//! Reconhecimento de voz offline com Vosk (carregado em runtime) + microfone via cpal.
//! Fluxo: escuta contínua → palavra-chave → próxima frase vira comando (evento `voice-command`).
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::ffi::{c_char, c_float, c_int, c_void, CStr, CString};
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const LIB_URL: &str = "https://github.com/alphacep/vosk-api/releases/download/v0.3.45/vosk-win64-0.3.45.zip";
const MODEL_URL: &str = "https://alphacephei.com/vosk/models/vosk-model-small-pt-0.3.zip";
const COMMAND_TIMEOUT: Duration = Duration::from_secs(8);

#[cfg(windows)]
const LIB_NAME: &str = "libvosk.dll";
#[cfg(target_os = "macos")]
const LIB_NAME: &str = "libvosk.dylib";
#[cfg(all(unix, not(target_os = "macos")))]
const LIB_NAME: &str = "libvosk.so";

pub fn lib_dir(base: &Path) -> PathBuf { base.join("lib") }
pub fn model_dir(base: &Path) -> PathBuf { base.join("model") }

pub fn is_installed(base: &Path) -> bool {
    lib_dir(base).join(LIB_NAME).exists() && model_dir(base).join(".ok").exists()
}

// ---------- FFI ----------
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
            Ok(Self { _lib: lib, model, rec, model_free, rec_free, accept, result, partial })
        }
    }

    /// Retorna Some(texto final) quando uma frase termina, senão None (e `partial` é atualizado).
    fn feed(&mut self, samples: &[i16], partial: &mut String) -> Option<String> {
        unsafe {
            let done = (self.accept)(self.rec, samples.as_ptr(), samples.len() as c_int) == 1;
            let json = CStr::from_ptr(if done { (self.result)(self.rec) } else { (self.partial)(self.rec) });
            let v: serde_json::Value = serde_json::from_slice(json.to_bytes()).unwrap_or_default();
            if done {
                Some(v["text"].as_str().unwrap_or_default().trim().to_string())
            } else {
                *partial = v["partial"].as_str().unwrap_or_default().trim().to_string();
                None
            }
        }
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

/// Remove tudo até a palavra-chave (inclusive). None se ela não aparece.
fn after_wake(text: &str, wake: &str) -> Option<String> {
    let t = norm(text);
    if wake.is_empty() {
        return None;
    }
    let idx = t.find(wake)?;
    // `norm` preserva a contagem de chars, então dá pra cortar por chars
    let start = t[..idx].chars().count() + wake.chars().count();
    Some(text.chars().skip(start).collect::<String>().trim().to_string())
}

// ---------- Engine ----------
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

/// Inicia a escuta em uma thread dedicada (stream do cpal e Vosk não são Send).
pub fn start(app: AppHandle, base: PathBuf, wake_word: String, on_wake: impl Fn(&AppHandle) + Send + 'static) -> Result<VoiceHandle, String> {
    let stop = Arc::new(AtomicBool::new(false));
    let listen_now = Arc::new(AtomicBool::new(false));
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    let (s2, l2) = (stop.clone(), listen_now.clone());
    let wake = norm(wake_word.trim());

    let thread = std::thread::spawn(move || {
        let setup = || -> Result<(cpal::Stream, Vosk, mpsc::Receiver<Vec<i16>>), String> {
            let dev = cpal::default_host().default_input_device().ok_or("Nenhum microfone encontrado.")?;
            let cfg = dev.default_input_config().map_err(|e| format!("Microfone indisponível: {e}"))?;
            let ch = cfg.channels() as usize;
            let rate = cfg.sample_rate() as f32;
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
            let vosk = Vosk::load(&base, rate)?;
            stream.play().map_err(|e| format!("Falha ao iniciar o microfone: {e}"))?;
            Ok((stream, vosk, rx))
        };

        let (_stream, mut vosk, rx) = match setup() {
            Ok(v) => { let _ = ready_tx.send(Ok(())); v }
            Err(e) => { let _ = ready_tx.send(Err(e)); return; }
        };

        emit_state(&app, "idle");
        let mut command_since: Option<Instant> = None;
        let mut partial = String::new();
        let mut last_partial = String::new();

        while !s2.load(Ordering::SeqCst) {
            if l2.swap(false, Ordering::SeqCst) {
                command_since = Some(Instant::now());
                emit_state(&app, "listening");
            }
            let Ok(samples) = rx.recv_timeout(Duration::from_millis(100)) else {
                if command_since.is_some_and(|t| t.elapsed() > COMMAND_TIMEOUT) {
                    command_since = None;
                    emit_state(&app, "idle");
                }
                continue;
            };

            match vosk.feed(&samples, &mut partial) {
                None => {
                    if partial == last_partial { continue; }
                    last_partial = partial.clone();
                    if command_since.is_none() && !wake.is_empty() && norm(&partial).contains(&wake) {
                        command_since = Some(Instant::now());
                        on_wake(&app);
                        emit_state(&app, "listening");
                    }
                    if command_since.is_some() {
                        let shown = after_wake(&partial, &wake).unwrap_or_else(|| partial.clone());
                        let _ = app.emit("voice-partial", shown);
                    }
                }
                Some(text) => {
                    last_partial.clear();
                    if text.is_empty() { continue; }
                    let cmd = after_wake(&text, &wake);
                    match (command_since, cmd) {
                        // palavra-chave + comando na mesma frase, ou frase seguinte ao "listening"
                        (_, Some(c)) if !c.is_empty() => {
                            if command_since.is_none() { on_wake(&app); }
                            let _ = app.emit("voice-command", c);
                            command_since = None;
                            emit_state(&app, "idle");
                        }
                        (_, Some(_)) => {
                            // só a palavra-chave: aguarda o comando
                            command_since = Some(Instant::now());
                            emit_state(&app, "listening");
                        }
                        (Some(_), None) => {
                            let _ = app.emit("voice-command", text);
                            command_since = None;
                            emit_state(&app, "idle");
                        }
                        (None, None) => {}
                    }
                }
            }
        }
        emit_state(&app, "off");
    });

    match ready_rx.recv_timeout(Duration::from_secs(30)) {
        Ok(Ok(())) => Ok(VoiceHandle { stop, listen_now, thread: Some(thread) }),
        Ok(Err(e)) => { let _ = thread.join(); Err(e) }
        Err(_) => Err("Tempo esgotado ao iniciar a voz.".into()),
    }
}

// ---------- Instalação ----------
async fn download(app: &AppHandle, url: &str, stage: &str) -> Result<Vec<u8>, String> {
    let mut res = reqwest::get(url).await.map_err(|e| format!("Falha no download: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("Falha no download ({}): {url}", res.status()));
    }
    let total = res.content_length().unwrap_or(0);
    let mut buf = Vec::with_capacity(total as usize);
    let mut last = 0u64;
    while let Some(chunk) = res.chunk().await.map_err(|e| format!("Falha no download: {e}"))? {
        buf.extend_from_slice(&chunk);
        let pct = if total > 0 { buf.len() as u64 * 100 / total } else { 0 };
        if pct != last {
            last = pct;
            let _ = app.emit("voice-install", serde_json::json!({ "stage": stage, "pct": pct }));
        }
    }
    Ok(buf)
}

/// Extrai o zip removendo a pasta raiz. `flat` = só arquivos, sem subpastas.
fn extract(bytes: &[u8], dest: &Path, flat: bool) -> Result<(), String> {
    let mut ar = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    for i in 0..ar.len() {
        let mut f = ar.by_index(i).map_err(|e| e.to_string())?;
        let Some(p) = f.enclosed_name() else { continue };
        let rel: PathBuf = if flat { p.file_name().map(PathBuf::from).unwrap_or_default() } else { p.components().skip(1).collect() };
        if rel.as_os_str().is_empty() || f.is_dir() { continue; }
        let out = dest.join(rel);
        if let Some(parent) = out.parent() { std::fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
        let mut data = Vec::new();
        f.read_to_end(&mut data).map_err(|e| e.to_string())?;
        std::fs::write(&out, data).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub async fn install(app: &AppHandle, base: &Path) -> Result<(), String> {
    if !cfg!(windows) {
        return Err("Instalação automática disponível só no Windows por enquanto.".into());
    }
    let lib = download(app, LIB_URL, "Motor de voz").await?;
    extract(&lib, &lib_dir(base), true)?;
    let model = download(app, MODEL_URL, "Modelo português").await?;
    let mdir = model_dir(base);
    let _ = std::fs::remove_dir_all(&mdir);
    extract(&model, &mdir, false)?;
    std::fs::write(mdir.join(".ok"), "").map_err(|e| e.to_string())?;
    let _ = app.emit("voice-install", serde_json::json!({ "stage": "Concluído", "pct": 100 }));
    Ok(())
}
