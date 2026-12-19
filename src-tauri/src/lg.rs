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
            return Err("LG ThinQ não configurada.".into());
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
        let res = req.send().await.map_err(|e| format!("LG ThinQ: sem conexão ({e})"))?;
        let status = res.status();
        let v: Value = res.json().await.unwrap_or(Value::Null);
        if !status.is_success() {
            let code = v["error"]["code"].as_str().unwrap_or_default();
            let msg = v["error"]["message"].as_str().unwrap_or("erro desconhecido");
            let hint = match code {
                "1218" | "1219" => " (token inválido ou expirado, gere outro em connect-pat.lgthinq.com)",
                "1222" | "2304" | "1306" => " (aparelho sem conexão com a LG: confira o Wi-Fi dele no app LG ThinQ)",
                _ => "",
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
                name: info["alias"].as_str().unwrap_or("Aparelho LG").into(),
                online,
                category: category(kind).into(),
                icon: String::new(),
                product_name: format!("LG {}", info["modelName"].as_str().unwrap_or(kind)),
                status,
            });
        }
        crate::log::info("lg", format!("{} aparelhos LG carregados", out.len()));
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
        Ok(json!({ "category": "kt", "functions": fns, "status": [] }))
    }

    /// Recebe comandos no formato Tuya (`[{code, value}]`) e traduz para o ThinQ.
    pub async fn send_commands(&self, cfg: &LgConfig, device_id: &str, commands: Value) -> Result<(), String> {
        let id = device_id.trim_start_matches(PREFIX);
        for c in commands.as_array().cloned().unwrap_or_default() {
            let v = &c["value"];
            let body = match c["code"].as_str().unwrap_or_default() {
                "switch" => json!({ "operation": { "airConOperationMode": if v.as_bool().unwrap_or(false) { "POWER_ON" } else { "POWER_OFF" } } }),
                "temp_set" => json!({ "temperature": { "targetTemperature": v.as_f64().unwrap_or(22.0), "unit": "C" } }),
                "mode" => json!({ "airConJobMode": { "currentJobMode": v } }),
                "fan_speed_enum" => json!({ "airFlow": { "windStrength": v } }),
                other => {
                    crate::log::warn("lg", format!("Comando \"{other}\" não suportado em aparelhos LG"));
                    continue;
                }
            };
            let path = format!("/devices/{id}/control");
            if let Err(e) = self.call(cfg, Method::POST, &path, Some(body.clone())).await {
                // Alguns modelos usam `temperatureInUnits` no lugar de `temperature`
                if c["code"] == "temp_set" {
                    let alt = json!({ "temperatureInUnits": { "targetTemperatureC": v.as_f64().unwrap_or(22.0), "unit": "C" } });
                    self.call(cfg, Method::POST, &path, Some(alt)).await?;
                } else {
                    return Err(e);
                }
            }
        }
        Ok(())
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
    out
}
