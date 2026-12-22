//! Conector LG ThinQ (API oficial "ThinQ Connect", token pessoal gerado em connect-pat.lgthinq.com).
//!
//! Os aparelhos LG são expostos no mesmo formato dos da Tuya (códigos `switch`, `temp_set`,
//! `mode`…), assim o resto do app (painel, voz, cômodos) funciona sem saber de onde vieram.
//! Os ids recebem o prefixo `lg:`.

use crate::config::LgConfig;
use crate::tuya::{Device, DeviceStatus};
use reqwest::Method;
use serde_json::{json, Value};

pub const PREFIX: &str = "lg:";
/// Chave pública do ThinQ Connect (a mesma para todos os clientes; o que identifica a conta é o token).
const API_KEY: &str = "v6GFvkweNo7DK7yD3ylIZ9w52aKBU0eJ7wLXkSR3";

const AMERICAS: &[&str] = &["BR", "US", "CA", "MX", "AR", "CL", "CO", "PE", "UY", "PY", "BO", "EC", "VE", "CR", "PA", "GT", "DO", "PR"];
const EUROPE: &[&str] = &[
    "PT", "ES", "FR", "DE", "IT", "GB", "IE", "NL", "BE", "LU", "CH", "AT", "PL", "CZ", "SK", "HU", "RO", "BG", "GR", "SE", "NO",
    "DK", "FI", "EE", "LV", "LT", "SI", "HR", "RS", "UA", "TR", "IL", "AE", "SA", "EG", "ZA", "NG", "MA", "KE",
];

pub fn is_lg(id: &str) -> bool {
    id.starts_with(PREFIX)
}

fn region(country: &str) -> &'static str {
    let c = country.to_uppercase();
    if AMERICAS.contains(&c.as_str()) {
        "aic"
    } else if EUROPE.contains(&c.as_str()) {
        "eic"
    } else {
        "kic"
    }
}

pub struct LgClient {
    http: reqwest::Client,
}

impl LgClient {
    pub fn new() -> Self {
        Self { http: reqwest::Client::builder().timeout(std::time::Duration::from_secs(15)).build().unwrap() }
    }

    async fn call(&self, cfg: &LgConfig, method: Method, path: &str, body: Option<Value>) -> Result<Value, String> {
        if cfg.token.trim().is_empty() {
            return Err(crate::i18n::t("rs.lgNotConfigured"));
        }
        let country = if cfg.country.is_empty() { "BR" } else { &cfg.country };
        let url = format!("https://api-{}.lgthinq.com{path}", region(country));
        let msg_id = uuid::Uuid::new_v4().simple().to_string()[..22].to_string();
        let mut req = self
            .http
            .request(method.clone(), &url)
            .bearer_auth(cfg.token.trim())
            .header("x-country", country.to_uppercase())
            .header("x-message-id", msg_id)
            .header("x-client-id", &cfg.client_id)
            .header("x-api-key", API_KEY)
            .header("x-service-phase", "OP");
        if let Some(b) = body {
            req = req.header("x-conditional-control", "true").json(&b);
        }
        let res = req.send().await.map_err(|e| crate::i18n::tf("rs.lgOffline", &[("error", &e)]))?;
        let status = res.status();
        let v: Value = res.json().await.unwrap_or(Value::Null);
        if !status.is_success() {
            let code = v["error"]["code"].as_str().unwrap_or_default();
            let unknown = crate::i18n::t("rs.unknownError");
            let msg = v["error"]["message"].as_str().unwrap_or(&unknown);
            let hint = match code {
                "1218" | "1219" => crate::i18n::t("rs.lgTokenHint"),
                "1222" | "2304" | "1306" => crate::i18n::t("rs.lgDeviceOfflineHint"),
                _ => String::new(),
            };
            let err = format!("LG ThinQ {status} {code}: {msg}{hint}");
            crate::log::warn("lg", format!("{} {path}: {err}", method));
            return Err(err);
        }
        Ok(v["response"].clone())
    }

    pub async fn list_devices(&self, cfg: &LgConfig) -> Result<Vec<Device>, String> {
        let list = self.call(cfg, Method::GET, "/devices", None).await?;
        let mut out = Vec::new();
        for d in list.as_array().cloned().unwrap_or_default() {
            let id = d["deviceId"].as_str().unwrap_or_default().to_string();
            let info = &d["deviceInfo"];
            let kind = info["deviceType"].as_str().unwrap_or_default();
            let (online, status) = match self.call(cfg, Method::GET, &format!("/devices/{id}/state"), None).await {
                Ok(s) => (true, map_status(kind, &s)),
                Err(_) => (false, Vec::new()),
            };
            out.push(Device {
                id: format!("{PREFIX}{id}"),
                name: info["alias"].as_str().map(String::from).unwrap_or_else(|| crate::i18n::t("rs.lgDevice")),
                original_name: None,
                key_names: Default::default(),
                online,
                category: category(kind).into(),
                icon: String::new(),
                product_name: format!("LG {}", info["modelName"].as_str().unwrap_or(kind)),
                status,
            });
        }
        crate::log::info("lg", format!("{} LG devices loaded", out.len()));
        Ok(out)
    }

    pub async fn status(&self, cfg: &LgConfig, device_id: &str) -> Result<Vec<DeviceStatus>, String> {
        let id = device_id.trim_start_matches(PREFIX);
        let s = self.call(cfg, Method::GET, &format!("/devices/{id}/state"), None).await?;
        Ok(map_status("DEVICE_AIR_CONDITIONER", &s))
    }

    /// Especificação no formato Tuya, a partir do perfil do aparelho.
    pub async fn specification(&self, cfg: &LgConfig, device_id: &str) -> Result<Value, String> {
        let id = device_id.trim_start_matches(PREFIX);
        let p = self.call(cfg, Method::GET, &format!("/devices/{id}/profile"), None).await?;
        let prop = if p["property"].is_array() { p["property"][0].clone() } else { p["property"].clone() };
        let writable = |v: &Value| -> Vec<String> {
            let w = &v["value"]["w"];
            let list = if w.is_array() { w } else { &v["value"]["r"] };
            list.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
        };
        let mut fns = vec![json!({ "code": "switch", "type": "Boolean", "values": {} })];
        let t = temp_obj(&prop);
        let tr = &t["targetTemperature"]["value"];
        let tr = if tr["w"].is_object() { &tr["w"] } else { tr };
        fns.push(json!({ "code": "temp_set", "type": "Integer", "values": {
            "min": tr["min"].as_f64().unwrap_or(18.0), "max": tr["max"].as_f64().unwrap_or(30.0),
            "step": tr["step"].as_f64().unwrap_or(1.0), "scale": 0, "unit": "°C" } }));
        let modes = writable(&prop["airConJobMode"]["currentJobMode"]);
        if !modes.is_empty() {
            fns.push(json!({ "code": "mode", "type": "Enum", "values": { "range": modes } }));
        }
        let fan = writable(&prop["airFlow"]["windStrength"]);
        if !fan.is_empty() {
            fns.push(json!({ "code": "fan_speed_enum", "type": "Enum", "values": { "range": fan } }));
        }
        if prop["windDirection"]["rotateUpDown"]["mode"].as_array().is_some_and(|m| m.iter().any(|x| x == "w")) {
            fns.push(json!({ "code": "swing", "type": "Boolean", "values": {} }));
        }
        crate::log::info("lg", format!("LG profile read: {} controls", fns.len()));
        Ok(json!({ "category": "kt", "functions": fns, "status": [] }))
    }

    /// Recebe comandos no formato Tuya (`[{code, value}]`) e traduz para o ThinQ.
    ///
    /// O ThinQ recusa comandos fora de hora (2302: estado atual, 2304: desligado), então:
    /// lê o estado antes, liga primeiro, pula o que já está igual e espera o aparelho
    /// aceitar a mudança de energia antes de ajustar modo, temperatura e ventilação.
    pub async fn send_commands(&self, cfg: &LgConfig, device_id: &str, commands: Value) -> Result<(), String> {
        let id = device_id.trim_start_matches(PREFIX);
        let path = format!("/devices/{id}/control");
        let state = self.call(cfg, Method::GET, &format!("/devices/{id}/state"), None).await.unwrap_or(Value::Null);
        let mut on = state["operation"]["airConOperationMode"].as_str().map(|m| m == "POWER_ON");
        let mut job = state["airConJobMode"]["currentJobMode"].as_str().unwrap_or_default().to_string();

        let order = |code: &str| match code {
            "switch" => 0,
            "mode" => 1,
            "temp_set" => 2,
            "fan_speed_enum" => 3,
            _ => 4,
        };
        let mut cmds = commands.as_array().cloned().unwrap_or_default();
        cmds.sort_by_key(|c| order(c["code"].as_str().unwrap_or_default()));
        let turn_off = cmds.iter().any(|c| c["code"] == "switch" && c["value"] == false);
        crate::log::info("lg", format!("Sending {} command(s) to LG device (power on: {on:?}, mode: {job})", cmds.len()));

        for c in cmds {
            let code = c["code"].as_str().unwrap_or_default();
            let v = &c["value"];
            if code != "switch" && turn_off {
                continue; // desligando: ajustes extras seriam recusados
            }
            if code != "switch" && on == Some(false) {
                crate::log::info("lg", "LG device is off, turning it on before adjusting");
                self.control(cfg, &path, json!({ "operation": { "airConOperationMode": "POWER_ON" } })).await?;
                on = Some(true);
                wait_ms(2500).await;
            }
            match code {
                "switch" => {
                    let want = v.as_bool().unwrap_or(false);
                    if on == Some(want) {
                        crate::log::info("lg", format!("LG power already {}, skipped", if want { "on" } else { "off" }));
                        continue;
                    }
                    let mode = if want { "POWER_ON" } else { "POWER_OFF" };
                    self.control(cfg, &path, json!({ "operation": { "airConOperationMode": mode } })).await?;
                    on = Some(want);
                    if want {
                        wait_ms(2500).await;
                    }
                }
                "mode" => {
                    let m = v.as_str().unwrap_or_default();
                    if m == job {
                        continue;
                    }
                    self.control(cfg, &path, json!({ "airConJobMode": { "currentJobMode": m } })).await?;
                    job = m.to_string();
                }
                "temp_set" => {
                    if job == "FAN" {
                        crate::log::warn("lg", "Target temperature ignored: LG device is in fan mode");
                        continue;
                    }
                    let t = (v.as_f64().unwrap_or(22.0) * 2.0).round() / 2.0;
                    let tries = [
                        json!({ "temperature": { "targetTemperature": t, "unit": "C" } }),
                        json!({ "temperature": { "coolTargetTemperature": t, "unit": "C" } }),
                        json!({ "temperatureInUnits": { "targetTemperatureC": t, "unit": "C" } }),
                    ];
                    let mut last = Ok(());
                    for body in tries {
                        last = self.control(cfg, &path, body).await;
                        if last.is_ok() {
                            break;
                        }
                    }
                    last?;
                }
                "fan_speed_enum" => self.control(cfg, &path, json!({ "airFlow": { "windStrength": v } })).await?,
                "swing" => self.control(cfg, &path, json!({ "windDirection": { "rotateUpDown": v.as_bool().unwrap_or(false) } })).await?,
                other => crate::log::warn("lg", format!("Command \"{other}\" not supported on LG devices")),
            }
        }
        crate::log::info("lg", "LG commands finished");
        Ok(())
    }

    /// Envia um comando; se o aparelho ainda está mudando de estado (2302), tenta de novo uma vez.
    async fn control(&self, cfg: &LgConfig, path: &str, body: Value) -> Result<(), String> {
        crate::log::debug("lg", format!("POST control {body}"));
        match self.call(cfg, Method::POST, path, Some(body.clone())).await {
            Err(e) if e.contains(" 2302") => {
                crate::log::warn("lg", "LG device busy (2302), retrying in 2 s");
                wait_ms(2000).await;
                self.call(cfg, Method::POST, path, Some(body)).await.map(|_| ())
            }
            r => r.map(|_| ()),
        }
    }
}

fn category(kind: &str) -> &'static str {
    match kind {
        "DEVICE_AIR_CONDITIONER" | "DEVICE_SYSTEM_BOILER" => "kt",
        "DEVICE_AIR_PURIFIER" | "DEVICE_AIR_PURIFIER_FAN" => "kj",
        "DEVICE_DEHUMIDIFIER" => "cs",
        "DEVICE_HUMIDIFIER" => "jsq",
        "DEVICE_CEILING_FAN" => "fs",
        "DEVICE_ROBOT_CLEANER" => "sd",
        _ => "lg",
    }
}

/// `temperature` vem como objeto ou como lista por unidade, conforme o modelo.
fn temp_obj(v: &Value) -> Value {
    for key in ["temperature", "temperatureInUnits"] {
        match &v[key] {
            Value::Array(a) => {
                if let Some(c) = a.iter().find(|x| x["unit"] == "C").or(a.first()) {
                    return c.clone();
                }
            }
            Value::Object(_) => return v[key].clone(),
            _ => {}
        }
    }
    Value::Null
}

fn map_status(kind: &str, s: &Value) -> Vec<DeviceStatus> {
    let mut out = Vec::new();
    let mut push = |code: &str, value: Value| {
        if !value.is_null() {
            out.push(DeviceStatus { code: code.into(), value });
        }
    };
    if let Some(op) = s["operation"]["airConOperationMode"].as_str() {
        push("switch", json!(op == "POWER_ON"));
    } else if kind == "DEVICE_AIR_CONDITIONER" {
        push("switch", json!(false));
    }
    let t = temp_obj(s);
    let num = |k: &str| t[k].as_f64().or_else(|| t[format!("{k}C")].as_f64());
    if let Some(v) = num("targetTemperature") {
        push("temp_set", json!(v.round() as i64));
    }
    if let Some(v) = num("currentTemperature") {
        push("temp_current", json!(v.round() as i64));
    }
    push("mode", s["airConJobMode"]["currentJobMode"].clone());
    push("fan_speed_enum", s["airFlow"]["windStrength"].clone());
    push("swing", s["windDirection"]["rotateUpDown"].clone());
    out
}

/// Pausa sem travar o runtime (o aparelho precisa de um tempo após ligar).
async fn wait_ms(ms: u64) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(std::time::Duration::from_millis(ms))).await;
}
