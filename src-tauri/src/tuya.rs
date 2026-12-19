//! Cliente da Tuya Cloud OpenAPI (assinatura HMAC-SHA256 v2).
use crate::config::TuyaConfig;
use hmac::{Hmac, Mac};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

type HmacSha256 = Hmac<Sha256>;

#[derive(Serialize, Deserialize, Clone)]
pub struct DeviceStatus {
    pub code: String,
    pub value: Value,
}

#[derive(Serialize, Clone)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub online: bool,
    pub category: String,
    pub icon: String,
    pub product_name: String,
    pub status: Vec<DeviceStatus>,
}

pub struct TuyaClient {
    http: reqwest::Client,
    token: Mutex<Option<(String, Instant)>>,
}

fn base_url(region: &str) -> &'static str {
    match region {
        "eu" => "https://openapi.tuyaeu.com",
        "weu" => "https://openapi-weaz.tuyaeu.com",
        "eus" => "https://openapi-ueaz.tuyaus.com",
        "cn" => "https://openapi.tuyacn.com",
        "in" => "https://openapi.tuyain.com",
        _ => "https://openapi.tuyaus.com",
    }
}

fn sign(cfg: &TuyaConfig, token: &str, t: &str, nonce: &str, method: &str, url: &str, body: &str) -> String {
    let body_hash = hex::encode(Sha256::digest(body.as_bytes()));
    let string_to_sign = format!("{method}\n{body_hash}\n\n{url}");
    let msg = format!("{}{token}{t}{nonce}{string_to_sign}", cfg.access_id);
    let mut mac = HmacSha256::new_from_slice(cfg.access_secret.as_bytes()).expect("hmac aceita qualquer chave");
    mac.update(msg.as_bytes());
    hex::encode(mac.finalize().into_bytes()).to_uppercase()
}

impl TuyaClient {
    pub fn new() -> Self {
        Self {
            http: reqwest::Client::builder().timeout(Duration::from_secs(15)).build().expect("http client"),
            token: Mutex::new(None),
        }
    }

    pub fn reset_token(&self) {
        *self.token.lock().unwrap() = None;
    }

    /// `url` = path + query (query em ordem alfabética, exigido pela assinatura).
    async fn raw(&self, cfg: &TuyaConfig, method: Method, url: &str, body: Option<&Value>, token: &str) -> Result<Value, String> {
        if cfg.access_id.is_empty() || cfg.access_secret.is_empty() {
            return Err("Configure Access ID e Secret da Tuya em Configurações.".into());
        }
        let body_str = body.map(|b| b.to_string()).unwrap_or_default();
        let t = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis().to_string();
        let nonce = uuid::Uuid::new_v4().simple().to_string();
        let signature = sign(cfg, token, &t, &nonce, method.as_str(), url, &body_str);

        let mut req = self
            .http
            .request(method, format!("{}{url}", base_url(&cfg.region)))
            .header("client_id", &cfg.access_id)
            .header("sign", signature)
            .header("t", t)
            .header("nonce", nonce)
            .header("sign_method", "HMAC-SHA256")
            .header("lang", "pt");
        if !token.is_empty() {
            req = req.header("access_token", token);
        }
        if body.is_some() {
            req = req.header("Content-Type", "application/json").body(body_str);
        }
        let res: Value = req
            .send()
            .await
            .map_err(|e| {
                crate::log::error("tuya", format!("Sem conexão: {e}"));
                format!("Sem conexão com a Tuya: {e}")
            })?
            .json()
            .await
            .map_err(|e| format!("Resposta inválida da Tuya: {e}"))?;
        if res["success"].as_bool() != Some(true) {
            crate::log::error("tuya", format!("{url} → {} (código {})", res["msg"].as_str().unwrap_or("erro"), res["code"]));
            return Err(format!("Tuya: {} (código {})", res["msg"].as_str().unwrap_or("erro"), res["code"]));
        }
        Ok(res["result"].clone())
    }

    async fn access_token(&self, cfg: &TuyaConfig) -> Result<String, String> {
        if let Some((tk, exp)) = self.token.lock().unwrap().clone() {
            if Instant::now() < exp {
                return Ok(tk);
            }
        }
        let r = self.raw(cfg, Method::GET, "/v1.0/token?grant_type=1", None, "").await?;
        let tk = r["access_token"].as_str().ok_or("Token ausente na resposta")?.to_string();
        let ttl = r["expire_time"].as_u64().unwrap_or(3600).saturating_sub(60);
        *self.token.lock().unwrap() = Some((tk.clone(), Instant::now() + Duration::from_secs(ttl)));
        Ok(tk)
    }

    async fn call(&self, cfg: &TuyaConfig, method: Method, url: &str, body: Option<&Value>) -> Result<Value, String> {
        let tk = self.access_token(cfg).await?;
        match self.raw(cfg, method.clone(), url, body, &tk).await {
            // 1010 = token inválido/expirado: renova uma vez
            Err(e) if e.contains("1010") => {
                self.reset_token();
                let tk = self.access_token(cfg).await?;
                self.raw(cfg, method, url, body, &tk).await
            }
            r => r,
        }
    }

    /// Dispositivos das contas Smart Life / Tuya vinculadas ao projeto cloud.
    pub async fn list_devices(&self, cfg: &TuyaConfig) -> Result<Vec<Device>, String> {
        let mut out = Vec::new();
        let mut last_row_key = String::new();
        loop {
            let url = if last_row_key.is_empty() {
                "/v1.0/iot-01/associated-users/devices?size=100".to_string()
            } else {
                format!("/v1.0/iot-01/associated-users/devices?last_row_key={last_row_key}&size=100")
            };
            let r = self.call(cfg, Method::GET, &url, None).await?;
            for d in r["devices"].as_array().cloned().unwrap_or_default() {
                out.push(Device {
                    id: d["id"].as_str().unwrap_or_default().into(),
                    name: d["name"].as_str().unwrap_or("Sem nome").into(),
                    online: d["online"].as_bool().unwrap_or(false),
                    category: d["category"].as_str().unwrap_or_default().into(),
                    icon: d["icon"].as_str().unwrap_or_default().into(),
                    product_name: d["product_name"].as_str().unwrap_or_default().into(),
                    status: serde_json::from_value(d["status"].clone()).unwrap_or_default(),
                });
            }
            match (r["has_more"].as_bool(), r["last_row_key"].as_str()) {
                (Some(true), Some(k)) if !k.is_empty() => last_row_key = k.to_string(),
                _ => break,
            }
        }
        Ok(out)
    }

    pub async fn send_command(&self, cfg: &TuyaConfig, device_id: &str, code: &str, value: Value) -> Result<(), String> {
        self.send_commands(cfg, device_id, json!([{ "code": code, "value": value }])).await
    }

    /// Vários comandos de uma vez: `[{code, value}, ...]`.
    pub async fn send_commands(&self, cfg: &TuyaConfig, device_id: &str, commands: Value) -> Result<(), String> {
        crate::log::debug("tuya", format!("{device_id} ← {commands}"));
        let body = json!({ "commands": commands });
        self.call(cfg, Method::POST, &format!("/v1.0/iot-03/devices/{device_id}/commands"), Some(&body)).await?;
        Ok(())
    }

    /// Funções suportadas pelo aparelho, com faixas/opções já em JSON:
    /// `[{code, type: "Boolean"|"Integer"|"Enum"|"Json"|..., values: {min,max,scale,step,unit} | {range:[..]} }]`.
    pub async fn specification(&self, cfg: &TuyaConfig, device_id: &str) -> Result<Value, String> {
        let r = self.call(cfg, Method::GET, &format!("/v1.0/iot-03/devices/{device_id}/specification"), None).await?;
        let fix = |list: &Value| -> Vec<Value> {
            list.as_array()
                .cloned()
                .unwrap_or_default()
                .into_iter()
                .map(|mut f| {
                    let parsed = f["values"].as_str().and_then(|s| serde_json::from_str::<Value>(s).ok()).unwrap_or(json!({}));
                    f["values"] = parsed;
                    f
                })
                .collect()
        };
        Ok(json!({ "category": r["category"], "functions": fix(&r["functions"]), "status": fix(&r["status"]) }))
    }

    /// uid do usuário Smart Life vinculado (lido de um aparelho já existente).
    pub async fn user_uid(&self, cfg: &TuyaConfig) -> Result<String, String> {
        let r = self.call(cfg, Method::GET, "/v1.0/iot-01/associated-users/devices?size=1", None).await?;
        let dev = r["devices"].get(0).ok_or("Vincule sua conta Smart Life ao projeto Tuya antes de parear.")?;
        if let Some(uid) = dev["uid"].as_str().filter(|u| !u.is_empty()) {
            return Ok(uid.into());
        }
        let id = dev["id"].as_str().unwrap_or_default();
        let d = self.call(cfg, Method::GET, &format!("/v1.0/devices/{id}"), None).await?;
        d["uid"].as_str().map(String::from).ok_or_else(|| "Não achei o usuário da conta Smart Life.".into())
    }

    /// Token de pareamento (vale 10 min). Devolve o texto que vai para o aparelho: região + token + segredo.
    pub async fn pairing_token(&self, cfg: &TuyaConfig, uid: &str, time_zone: &str) -> Result<(String, String), String> {
        let body = json!({ "uid": uid, "paring_type": "AP", "time_zone_id": time_zone });
        let r = self.call(cfg, Method::POST, "/v1.0/device/paring/token", Some(&body)).await?;
        let token = r["token"].as_str().ok_or("A Tuya não devolveu o token de pareamento.")?.to_string();
        let full = format!("{}{}{}", r["region"].as_str().unwrap_or("AY"), token, r["secret"].as_str().unwrap_or_default());
        Ok((token, full))
    }

    /// Aparelhos que já entraram na conta com este token: (nomes com sucesso, erros).
    pub async fn pairing_result(&self, cfg: &TuyaConfig, token: &str) -> Result<(Vec<String>, Vec<String>), String> {
        let r = self.call(cfg, Method::GET, &format!("/v1.0/device/paring/tokens/{token}"), None).await?;
        let names = |k: &str| -> Vec<String> {
            r[k].as_array().cloned().unwrap_or_default().iter()
                .map(|d| d["name"].as_str().or(d["id"].as_str()).unwrap_or("?").to_string()).collect()
        };
        Ok((names("success"), names("error")))
    }

    pub async fn status(&self, cfg: &TuyaConfig, device_id: &str) -> Result<Vec<DeviceStatus>, String> {
        let r = self.call(cfg, Method::GET, &format!("/v1.0/iot-03/devices/{device_id}/status"), None).await?;
        Ok(serde_json::from_value(r).unwrap_or_default())
    }
}
