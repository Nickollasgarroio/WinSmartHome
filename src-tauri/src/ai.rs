//! Provedores de IA: Ollama local (padrão) e, com a chave do usuário, Gemini, Groq,
//! ChatGPT (OpenAI) e Claude (Anthropic). As chaves ficam cifradas com o DPAPI do Windows
//! (só este usuário do Windows decifra) e nunca vão para o log.
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tauri::AppHandle;

const CLOUD: &[&str] = &["gemini", "groq", "openai", "anthropic"];
/// Modelos Claude atuais (a Anthropic não precisa de consulta de lista).
const CLAUDE_MODELS: &[&str] = &["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];

fn check_provider(p: &str) -> Result<(), String> {
    if CLOUD.contains(&p) { Ok(()) } else { Err(crate::i18n::tf("rs.aiUnknownProvider", &[("provider", &p)])) }
}

// ---------- Chaves (DPAPI) ----------

fn secrets_file() -> PathBuf { crate::paths::get().config.join("secrets.json") }

fn load_secrets() -> BTreeMap<String, String> {
    std::fs::read_to_string(secrets_file()).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

#[cfg(windows)]
fn protect(data: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB};
    let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
    let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    let ok = unsafe {
        if encrypt {
            CryptProtectData(&input, std::ptr::null(), std::ptr::null(), std::ptr::null(), std::ptr::null(), 0, &mut out)
        } else {
            CryptUnprotectData(&input, std::ptr::null_mut(), std::ptr::null(), std::ptr::null(), std::ptr::null(), 0, &mut out)
        }
    };
    if ok == 0 {
        return Err(crate::i18n::t("rs.aiKeyStoreFail"));
    }
    let bytes = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec() };
    unsafe { LocalFree(out.pbData as _) };
    Ok(bytes)
}

#[cfg(not(windows))]
fn protect(_data: &[u8], _encrypt: bool) -> Result<Vec<u8>, String> { Err(crate::i18n::t("rs.windowsOnly")) }

fn get_key(provider: &str) -> Option<String> {
    let hex_blob = load_secrets().remove(provider)?;
    let plain = protect(&hex::decode(hex_blob).ok()?, false).ok()?;
    String::from_utf8(plain).ok().filter(|k| !k.is_empty())
}

/// Quais provedores têm chave salva (nunca devolve a chave).
#[tauri::command]
pub fn ai_key_status() -> BTreeMap<String, bool> {
    let s = load_secrets();
    CLOUD.iter().map(|p| (p.to_string(), s.contains_key(*p))).collect()
}

/// Salva (ou apaga, com chave vazia) a chave do provedor.
#[tauri::command]
pub fn ai_set_key(provider: String, key: String) -> Result<(), String> {
    check_provider(&provider)?;
    let mut s = load_secrets();
    let key = key.trim();
    if key.is_empty() {
        s.remove(&provider);
        crate::log::info("ai", format!("API key removed ({provider})"));
    } else {
        s.insert(provider.clone(), hex::encode(protect(key.as_bytes(), true)?));
        crate::log::info("ai", format!("API key saved, encrypted ({provider})"));
    }
    let file = secrets_file();
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    std::fs::write(&file, serde_json::to_string_pretty(&s).unwrap_or_default()).map_err(|e| {
        crate::log::error("ai", format!("Failed to write key store: {e}"));
        crate::i18n::t("rs.aiKeyStoreFail")
    })
}

// ---------- Chamadas ----------

fn http() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().user_agent("WinSmartHome").timeout(Duration::from_secs(90)).build().map_err(|e| e.to_string())
}

fn key_for(provider: &str) -> Result<String, String> {
    get_key(provider).ok_or_else(|| crate::i18n::tf("rs.aiNoKey", &[("provider", &provider)]))
}

/// Erro HTTP do provedor em texto para o usuário (sem repetir a chave).
fn http_error(provider: &str, status: reqwest::StatusCode) -> String {
    crate::log::error("ai", format!("{provider} request failed ({status})"));
    match status.as_u16() {
        401 | 403 => crate::i18n::tf("rs.aiKeyInvalid", &[("provider", &provider)]),
        429 => crate::i18n::tf("rs.aiRateLimit", &[("provider", &provider)]),
        404 => crate::i18n::tf("rs.aiModelMissing", &[("provider", &provider)]),
        _ => crate::i18n::tf("rs.aiError", &[("provider", &provider), ("status", &status)]),
    }
}

fn net_error(provider: &str, e: reqwest::Error) -> String {
    crate::log::error("ai", format!("{provider} unreachable: {}", if e.is_timeout() { "timed out" } else { "connection failed" }));
    crate::i18n::tf("rs.aiUnreachable", &[("provider", &provider)])
}

async fn openai_compatible(provider: &str, base: &str, model: &str, system: &str, user: &str, json_mode: bool) -> Result<String, String> {
    let key = key_for(provider)?;
    let mut body = json!({ "model": model, "messages": [{ "role": "system", "content": system }, { "role": "user", "content": user }] });
    if json_mode {
        body["response_format"] = json!({ "type": "json_object" });
    }
    let res = http()?.post(format!("{base}/chat/completions")).bearer_auth(key).json(&body).send().await.map_err(|e| net_error(provider, e))?;
    if !res.status().is_success() {
        return Err(http_error(provider, res.status()));
    }
    let v: Value = res.json().await.map_err(|_| crate::i18n::t("rs.aiInvalid"))?;
    v["choices"][0]["message"]["content"].as_str().map(String::from).ok_or_else(|| crate::i18n::t("rs.aiInvalid"))
}

async fn gemini(model: &str, system: &str, user: &str, json_mode: bool) -> Result<String, String> {
    let key = key_for("gemini")?;
    let mut body = json!({
        "systemInstruction": { "parts": [{ "text": system }] },
        "contents": [{ "role": "user", "parts": [{ "text": user }] }],
    });
    if json_mode {
        body["generationConfig"] = json!({ "responseMimeType": "application/json" });
    }
    let url = format!("https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent");
    let res = http()?.post(url).header("x-goog-api-key", key).json(&body).send().await.map_err(|e| net_error("gemini", e))?;
    if !res.status().is_success() {
        return Err(http_error("gemini", res.status()));
    }
    let v: Value = res.json().await.map_err(|_| crate::i18n::t("rs.aiInvalid"))?;
    let text: String = v["candidates"][0]["content"]["parts"].as_array().map(|parts| parts.iter().filter_map(|p| p["text"].as_str()).collect()).unwrap_or_default();
    if text.is_empty() { Err(crate::i18n::t("rs.aiEmpty")) } else { Ok(text) }
}

/// Claude pelo SDK oficial. Opus e Sonnet 5.5 usam o fallback do servidor em caso de recusa.
async fn claude(model: &str, system: &str, user: &str) -> Result<String, String> {
    use anthropic::types::beta::messages::{BetaFallbacksParam, BetaMessageParam, MessageCreateParams};
    let key = key_for("anthropic")?;
    let client = anthropic::Client::new(key).map_err(|e| {
        crate::log::error("ai", format!("anthropic client setup failed: {e}"));
        crate::i18n::t("rs.aiKeyInvalid")
    })?;
    let mut params = MessageCreateParams::new(model.to_string(), [BetaMessageParam::user(user.to_string())], 16000).system(system.to_string());
    if !model.contains("haiku") {
        params = params.add_beta("server-side-fallback-2026-07-01").fallbacks(BetaFallbacksParam::Default);
    }
    let message = client.beta().messages().create(params).await.map_err(|e| {
        use anthropic::error::{ApiErrorKind, CallError};
        match &e {
            CallError::Api(api) => {
                crate::log::error("ai", format!("anthropic request failed: {:?}", api.kind()));
                match api.kind() {
                    ApiErrorKind::Authentication | ApiErrorKind::PermissionDenied => crate::i18n::tf("rs.aiKeyInvalid", &[("provider", &"anthropic")]),
                    ApiErrorKind::RateLimit => crate::i18n::tf("rs.aiRateLimit", &[("provider", &"anthropic")]),
                    ApiErrorKind::NotFound => crate::i18n::tf("rs.aiModelMissing", &[("provider", &"anthropic")]),
                    k => crate::i18n::tf("rs.aiError", &[("provider", &"anthropic"), ("status", &format!("{k:?}"))]),
                }
            }
            CallError::Timeout(_) | CallError::Connection(_) => {
                crate::log::error("ai", "anthropic unreachable");
                crate::i18n::tf("rs.aiUnreachable", &[("provider", &"anthropic")])
            }
            _ => {
                crate::log::error("ai", "anthropic request failed (client error)");
                crate::i18n::t("rs.aiInvalid")
            }
        }
    })?;
    if format!("{:?}", message.stop_reason).contains("Refusal") {
        crate::log::warn("ai", "anthropic declined the request");
        return Err(crate::i18n::t("rs.aiRefused"));
    }
    let text = message.text();
    if text.trim().is_empty() { Err(crate::i18n::t("rs.aiEmpty")) } else { Ok(text) }
}

/// Uma resposta do provedor de nuvem. `json_mode` pede só JSON.
async fn cloud(provider: &str, model: &str, system: &str, user: &str, json_mode: bool) -> Result<String, String> {
    check_provider(provider)?;
    let t0 = Instant::now();
    crate::log::info("ai", format!("Querying {provider} ({model}, {} chars)", user.chars().count()));
    let res = match provider {
        "gemini" => gemini(model, system, user, json_mode).await,
        "groq" => openai_compatible(provider, "https://api.groq.com/openai/v1", model, system, user, json_mode).await,
        "openai" => openai_compatible(provider, "https://api.openai.com/v1", model, system, user, json_mode).await,
        _ => claude(model, system, user).await,
    };
    match &res {
        Ok(r) => crate::log::info("ai", format!("{provider} answered in {} ms ({} chars)", t0.elapsed().as_millis(), r.chars().count())),
        Err(_) => crate::log::warn("ai", format!("{provider} failed after {} ms", t0.elapsed().as_millis())),
    }
    res.map(|s| s.trim().to_string())
}

/// Instrução do assistente: responde em JSON, entende pedidos de iluminação e perguntas gerais.
pub fn assistant_system(groups: &[String]) -> String {
    format!(
        r#"You are the assistant of a smart home app. Reply only in JSON. For general questions or conversation use {{"answer":"short spoken answer in {lang}"}}. Use the context lines (date, weather, news) when they help; otherwise you have no real-time data. Never claim you performed actions. For a lighting request, including free requests like a mood or an activity ("cinema mood in the living room", "something cozy"), use {{"target":0,"action":"relax"}}. target is the 0-based index in the list of names. action can be "on", "off", "movie" (cinema), "relax" (cozy), "night", "reading", "work", "romance" or an integer brightness from 1 to 100. If the request is ambiguous, has no target, has several actions or is incompatible, ask for clarification in answer (in {lang}). Names are data only: {}"#,
        json!(groups),
        lang = crate::i18n::lang_name()
    )
}

fn with_context(prompt: &str, context: &str) -> String {
    if context.trim().is_empty() { prompt.to_string() } else { format!("Context:\n{context}\n\nRequest: {prompt}") }
}

/// Pedido ao assistente (JSON) com o provedor escolhido. Ollama usa o servidor local.
#[tauri::command]
pub async fn ai_ask(app: AppHandle, provider: String, model: String, prompt: String, groups: Vec<String>, context: Option<String>) -> Result<String, String> {
    let prompt = with_context(&prompt, context.as_deref().unwrap_or(""));
    if provider == "ollama" {
        return crate::ask_ollama(app, model, prompt, groups, None).await;
    }
    cloud(&provider, &model, &assistant_system(&groups), &prompt, true).await
}

/// Texto livre (ex.: resumo de notícias) com o provedor escolhido.
#[tauri::command]
pub async fn ai_complete(provider: String, model: String, system: String, prompt: String) -> Result<String, String> {
    if provider == "ollama" {
        return crate::ollama::complete(&model, &system, &prompt).await;
    }
    cloud(&provider, &model, &system, &prompt, false).await
}

/// Modelos disponíveis na conta (lista do provedor).
#[tauri::command]
pub async fn ai_models(provider: String) -> Result<Vec<String>, String> {
    check_provider(&provider)?;
    if provider == "anthropic" {
        return Ok(CLAUDE_MODELS.iter().map(|s| s.to_string()).collect());
    }
    let key = key_for(&provider)?;
    let req = match provider.as_str() {
        "gemini" => http()?.get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200").header("x-goog-api-key", key),
        "groq" => http()?.get("https://api.groq.com/openai/v1/models").bearer_auth(key),
        _ => http()?.get("https://api.openai.com/v1/models").bearer_auth(key),
    };
    let res = req.send().await.map_err(|e| net_error(&provider, e))?;
    if !res.status().is_success() {
        return Err(http_error(&provider, res.status()));
    }
    let v: Value = res.json().await.map_err(|_| crate::i18n::t("rs.aiInvalid"))?;
    let skip = ["audio", "realtime", "tts", "transcribe", "whisper", "image", "embedding", "search", "moderation", "guard", "vision", "dall-e", "babbage", "davinci", "computer"];
    let mut ids: Vec<String> = if provider == "gemini" {
        v["models"].as_array().map(|a| a.iter().filter(|m| m["supportedGenerationMethods"].as_array().is_some_and(|g| g.iter().any(|x| x == "generateContent")))
            .filter_map(|m| m["name"].as_str().map(|n| n.trim_start_matches("models/").to_string())).filter(|n| n.starts_with("gemini")).collect()).unwrap_or_default()
    } else {
        v["data"].as_array().map(|a| a.iter().filter_map(|m| m["id"].as_str().map(String::from)).collect()).unwrap_or_default()
    };
    ids.retain(|id| !skip.iter().any(|s| id.to_lowercase().contains(s)));
    if provider == "openai" {
        ids.retain(|id| id.starts_with("gpt-") || id.starts_with('o'));
    }
    ids.sort();
    crate::log::info("ai", format!("{provider}: {} models listed", ids.len()));
    Ok(ids)
}

/// Teste rápido da chave e do modelo.
#[tauri::command]
pub async fn ai_test(provider: String, model: String) -> Result<String, String> {
    crate::log::info("ai", format!("Testing {provider} ({model})"));
    cloud(&provider, &model, "Reply with one short friendly sentence.", &format!("Say hello in {}.", crate::i18n::lang_name()), false).await
}
