//! Cliente da Tuya Cloud OpenAPI (assinatura HMAC-SHA256 v2).
use crate::config::TuyaConfig;
use hmac::{Hmac, Mac};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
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
    /// Nome vindo da marca, quando o usuário deu outro
    pub original_name: Option<String>,
    /// Nomes dados às teclas (código -> nome)
    pub key_names: HashMap<String, String>,
    pub online: bool,
    pub category: String,
    pub icon: String,
    pub product_name: String,
    pub status: Vec<DeviceStatus>,
}

pub struct TuyaClient {
    http: reqwest::Client,
    last_owner: Mutex<Option<String>>,
    token: Mutex<Option<(String, Instant)>>,
    /// Funções graváveis que só existem no modelo completo (ex: cenas de fitas dreamcolor).
    hidden: Mutex<HashMap<String, HashSet<String>>>,
}

fn base_url(region: &str) -> &str {
    #[cfg(test)]
    if region.strip_prefix("http://127.0.0.1:").is_some_and(|port| port.parse::<u16>().is_ok()) {
        return region;
    }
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
            // Não reutilizar conexões ociosas anteriores à troca de rede do pareamento.
            http: reqwest::Client::builder().pool_idle_timeout(Duration::from_secs(3)).timeout(Duration::from_secs(15)).build().expect("http client"),
            last_owner: Mutex::new(None),
            token: Mutex::new(None),
            hidden: Mutex::new(HashMap::new()),
        }
    }

    pub fn reset_account(&self) {
        self.reset_token();
        *self.last_owner.lock().unwrap() = None;
    }

    pub fn reset_token(&self) {
        *self.token.lock().unwrap() = None;
    }

    /// `url` = path + query (query em ordem alfabética, exigido pela assinatura).
    async fn raw(&self, cfg: &TuyaConfig, method: Method, url: &str, body: Option<&Value>, token: &str) -> Result<Value, String> {
        if cfg.access_id.is_empty() || cfg.access_secret.is_empty() {
            return Err(crate::i18n::t("rs.tuyaConfigure"));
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
                let kind = if e.is_timeout() { "timeout" } else if e.is_connect() { "connection unavailable" } else { "send interrupted" };
                crate::log::warn("tuya", format!("Network failure ({kind})"));
                crate::i18n::t("rs.tuyaOffline")
            })?
            .json()
            .await
            .map_err(|e| crate::i18n::tf("rs.tuyaInvalid", &[("error", &e.without_url())]))?;
        if res["success"].as_bool() != Some(true) {
            crate::log::error("tuya", format!("{} → {} (code {})", url.split("/tokens/").next().unwrap_or_default(), res["msg"].as_str().unwrap_or("error"), res["code"]));
            return Err(crate::i18n::tf("rs.tuyaError", &[("msg", &res["msg"].as_str().map(String::from).unwrap_or_else(|| crate::i18n::t("rs.error"))), ("code", &res["code"])]));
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
        let first = self.call_once(cfg, method.clone(), url, body).await;
        // Repetir apenas leituras com falha de transporte, com nova assinatura.
        if method == Method::GET && first.as_ref().err() == Some(&crate::i18n::t("rs.tuyaOffline")) {
            crate::tokio_sleep(2).await;
            return self.call_once(cfg, method, url, body).await;
        }
        first
    }

    async fn call_once(&self, cfg: &TuyaConfig, method: Method, url: &str, body: Option<&Value>) -> Result<Value, String> {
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
                    name: d["name"].as_str().map(String::from).unwrap_or_else(|| crate::i18n::t("rs.unnamed")),
                    original_name: None,
                    key_names: HashMap::new(),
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
        let hidden = self.hidden.lock().unwrap().get(device_id).cloned().unwrap_or_default();
        let (shadow, normal): (Vec<Value>, Vec<Value>) = commands
            .as_array()
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .partition(|c| c["code"].as_str().is_some_and(|k| hidden.contains(k)));
        if shadow.is_empty() {
            let body = json!({ "commands": commands });
            self.call(cfg, Method::POST, &format!("/v1.0/iot-03/devices/{device_id}/commands"), Some(&body)).await?;
            return Ok(());
        }
        // Funções fora da especificação padrão seguem pelo modelo completo, junto com as demais.
        let mut props = serde_json::Map::new();
        for c in normal.iter().chain(shadow.iter()) {
            if let Some(k) = c["code"].as_str() {
                props.insert(k.to_string(), c["value"].clone());
            }
        }
        let body = json!({ "properties": Value::Object(props).to_string() });
        self.call(cfg, Method::POST, &format!("/v2.0/cloud/thing/{device_id}/shadow/properties/issue"), Some(&body)).await?;
        Ok(())
    }

    /// Propriedades graváveis do modelo completo ausentes da especificação padrão.
    async fn hidden_functions(&self, cfg: &TuyaConfig, device_id: &str, known: &HashSet<String>) -> Vec<Value> {
        let Ok(r) = self.call(cfg, Method::GET, &format!("/v2.0/cloud/thing/{device_id}/model"), None).await else {
            return Vec::new();
        };
        let model: Value = r["model"].as_str().and_then(|s| serde_json::from_str(s).ok()).unwrap_or_default();
        let mut out = Vec::new();
        for svc in model["services"].as_array().into_iter().flatten() {
            for p in svc["properties"].as_array().into_iter().flatten() {
                let code = p["code"].as_str().unwrap_or_default();
                if code.is_empty() || known.contains(code) || !p["accessMode"].as_str().unwrap_or_default().contains('w') {
                    continue;
                }
                let ts = &p["typeSpec"];
                let kind = match ts["type"].as_str().unwrap_or_default() {
                    "bool" => "Boolean",
                    "value" => "Integer",
                    "enum" => "Enum",
                    "raw" => "Raw",
                    _ => "String",
                };
                out.push(json!({ "code": code, "type": kind, "values": ts, "name": p["name"], "hidden": true }));
            }
        }
        out
    }

    /// Valores atuais das funções ocultas, lidos do estado espelhado na nuvem.
    async fn hidden_status(&self, cfg: &TuyaConfig, device_id: &str) -> Vec<DeviceStatus> {
        let hidden = self.hidden.lock().unwrap().get(device_id).cloned().unwrap_or_default();
        if hidden.is_empty() {
            return Vec::new();
        }
        let codes = hidden.iter().cloned().collect::<Vec<_>>().join(",");
        let Ok(r) = self.call(cfg, Method::GET, &format!("/v2.0/cloud/thing/{device_id}/shadow/properties?codes={codes}"), None).await else {
            return Vec::new();
        };
        r["properties"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|p| serde_json::from_value(json!({ "code": p["code"], "value": p["value"] })).ok())
            .collect()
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
        let mut functions = fix(&r["functions"]);
        let known: HashSet<String> = functions.iter().filter_map(|f| f["code"].as_str().map(String::from)).collect();
        let extra = self.hidden_functions(cfg, device_id, &known).await;
        let codes: HashSet<String> = extra.iter().filter_map(|f| f["code"].as_str().map(String::from)).collect();
        self.hidden.lock().unwrap().insert(device_id.to_string(), codes);
        functions.extend(extra);
        Ok(json!({ "category": r["category"], "functions": functions, "status": fix(&r["status"]) }))
    }

    /// Remove o aparelho da conta (ele volta ao modo de pareamento).
    pub async fn remove_device(&self, cfg: &TuyaConfig, device_id: &str) -> Result<(), String> {
        // Depois da exclusão do último aparelho a lista deixa de fornecer o UID.
        let owner = self.call(cfg, Method::GET, &format!("/v1.0/devices/{device_id}"), None).await.ok()
            .and_then(|d| d["uid"].as_str().filter(|u| !u.is_empty()).map(String::from));
        let result = match self.call(cfg, Method::DELETE, &format!("/v1.0/iot-03/devices/{device_id}"), None).await {
            Ok(value) => value,
            Err(_) => self.call(cfg, Method::DELETE, &format!("/v1.0/devices/{device_id}"), None).await?,
        };
        if result.as_bool() == Some(true) {
            *self.last_owner.lock().unwrap() = owner;
            Ok(())
        } else {
            Err(crate::i18n::t("rs.removeNotConfirmed"))
        }
    }

    /// uid do usuário Smart Life vinculado (lido de um aparelho já existente).
    pub async fn user_uid(&self, cfg: &TuyaConfig) -> Result<String, String> {
        let r = self.call(cfg, Method::GET, "/v1.0/iot-01/associated-users/devices?size=1", None).await?;
        let Some(dev) = r["devices"].get(0) else {
            return self.last_owner.lock().unwrap().clone().ok_or_else(||
                crate::i18n::t("rs.accountNotFound"));
        };
        if let Some(uid) = dev["uid"].as_str().filter(|u| !u.is_empty()) {
            return Ok(uid.into());
        }
        let id = dev["id"].as_str().unwrap_or_default();
        let d = self.call(cfg, Method::GET, &format!("/v1.0/devices/{id}"), None).await?;
        d["uid"].as_str().map(String::from).ok_or_else(|| crate::i18n::t("rs.userNotFound"))
    }

    /// Token de pareamento (vale 10 min). Devolve o texto que vai para o aparelho: região + token + segredo.
    pub async fn pairing_token(&self, cfg: &TuyaConfig, uid: &str, time_zone: &str) -> Result<(String, String), String> {
        let body = json!({ "uid": uid, "paring_type": "AP", "time_zone_id": time_zone });
        let r = self.call(cfg, Method::POST, "/v1.0/device/paring/token", Some(&body)).await?;
        let token = r["token"].as_str().ok_or_else(|| crate::i18n::t("rs.noPairToken"))?.to_string();
        let region = r["region"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| crate::i18n::t("rs.noPairRegion"))?;
        let secret = r["secret"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| crate::i18n::t("rs.pairIncomplete"))?;
        let full = format!("{region}{token}{secret}");
        Ok((token, full))
    }

    /// Aparelhos que já entraram na conta com este token: (nomes com sucesso, erros).
    pub async fn pairing_result(&self, cfg: &TuyaConfig, token: &str) -> Result<(Vec<String>, Vec<String>), String> {
        let r = self.call(cfg, Method::GET, &format!("/v1.0/device/paring/tokens/{token}"), None).await?;
        Ok(parse_pairing_result(&r))
    }

    /// Cenas "toque para executar" criadas no Smart Life, de todas as casas da conta.
    pub async fn scenes(&self, cfg: &TuyaConfig) -> Result<Vec<Value>, String> {
        let uid = self.user_uid(cfg).await?;
        let homes = self.call(cfg, Method::GET, &format!("/v1.0/users/{uid}/homes"), None).await?;
        let mut out = Vec::new();
        for h in homes.as_array().cloned().unwrap_or_default() {
            let home = h["home_id"].as_i64().map(|n| n.to_string()).or_else(|| h["home_id"].as_str().map(String::from)).unwrap_or_default();
            if home.is_empty() {
                continue;
            }
            let list = match self.call(cfg, Method::GET, &format!("/v1.1/homes/{home}/scenes"), None).await {
                Ok(v) => v,
                Err(_) => self.call(cfg, Method::GET, &format!("/v1.0/homes/{home}/scenes"), None).await?,
            };
            for sc in list.as_array().cloned().unwrap_or_default() {
                let id = sc["scene_id"].as_str().or(sc["id"].as_str()).unwrap_or_default();
                if id.is_empty() {
                    continue;
                }
                out.push(json!({ "id": id, "home": home, "name": sc["name"].as_str().unwrap_or(id) }));
            }
        }
        crate::log::info("tuya", format!("{} Smart Life scenes loaded", out.len()));
        Ok(out)
    }

    pub async fn run_scene(&self, cfg: &TuyaConfig, home: &str, scene: &str) -> Result<(), String> {
        crate::log::info("tuya", format!("Running Smart Life scene {scene}"));
        let r = self.call(cfg, Method::POST, &format!("/v1.0/homes/{home}/scenes/{scene}/trigger"), Some(&json!({}))).await;
        match &r {
            Ok(_) => crate::log::info("tuya", format!("Smart Life scene {scene} triggered")),
            Err(e) => crate::log::error("tuya", format!("Smart Life scene {scene} failed: {e}")),
        }
        r.map(|_| ())
    }

    pub async fn status(&self, cfg: &TuyaConfig, device_id: &str) -> Result<Vec<DeviceStatus>, String> {
        let r = self.call(cfg, Method::GET, &format!("/v1.0/iot-03/devices/{device_id}/status"), None).await?;
        let mut out: Vec<DeviceStatus> = serde_json::from_value(r).unwrap_or_default();
        out.extend(self.hidden_status(cfg, device_id).await);
        Ok(out)
    }
}

fn parse_pairing_result(result: &Value) -> (Vec<String>, Vec<String>) {
    let devices = result["success"].as_array().into_iter().flatten()
        .map(|d| d["name"].as_str().filter(|n| !n.is_empty())
            .or(d["device_id"].as_str()).or(d["id"].as_str()).map(String::from).unwrap_or_else(|| crate::i18n::t("rs.device")))
        .collect();
    let failures = ["failed", "error"].iter()
        .filter_map(|key| result[*key].as_array()).flatten()
        .map(|d| {
            let msg = d["msg"].as_str().filter(|m| !m.is_empty())
                .or(d["name"].as_str()).or(d.as_str()).map(String::from).unwrap_or_else(|| crate::i18n::t("rs.noDescription"));
            match &d["code"] {
                Value::String(code) => crate::i18n::tf("rs.withCode", &[("msg", &msg), ("code", &code)]),
                Value::Number(code) => crate::i18n::tf("rs.withCode", &[("msg", &msg), ("code", &code)]),
                _ => msg.to_owned(),
            }
        }).collect();
    (devices, failures)
}

#[test]
fn pairing_result_handles_pending_failure_and_success() {
    assert_eq!(parse_pairing_result(&json!({"success":[],"failed":[]})), (vec![], vec![]));
    let failed = json!({"failed":[{"code":"42","msg":"Teste"}]});
    let expected = crate::i18n::tf("rs.withCode", &[("msg", &"Teste"), ("code", &"42")]);
    assert!(expected.contains("Teste") && expected.contains("42"));
    assert_eq!(parse_pairing_result(&failed).1, [expected]);
    assert_eq!(parse_pairing_result(&json!({"success":[{"device_id":"abc"}]})).0, ["abc"]);
}

#[test]
fn pairing_fake_lamp_recovers_after_disconnect() {
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let cfg = TuyaConfig {
        region: format!("http://{}", server.local_addr().unwrap()),
        access_id: "test".into(),
        access_secret: "test".into(),
    };
    let lamp = json!({"id":"lamp-test","name":"Lâmpada virtual","category":"dj","online":true});
    let worker = std::thread::spawn(move || {
        let poll = "GET /v1.0/device/paring/tokens/test";
        let list = "GET /v1.0/iot-01/associated-users/devices?size=100";
        for (request, response) in [
            (list, Some(json!({"devices":[]}))),
            (poll, None),
            (poll, Some(json!({"success":[{"device_id":lamp["id"],"name":lamp["name"]}],"failed":[]}))),
            (list, Some(json!({"devices":[lamp]}))),
        ] {
            let (mut socket, _) = server.accept().unwrap();
            socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut lines = BufReader::new(&socket).lines();
            assert_eq!(lines.next().unwrap().unwrap(), format!("{request} HTTP/1.1"));
            for line in lines {
                if line.unwrap().is_empty() { break; }
            }
            // Derruba a primeira consulta sem responder para testar a recuperação real do cliente.
            let Some(result) = response else { continue; };
            let body = json!({"success":true,"result":result}).to_string();
            write!(socket, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
        }
    });
    tauri::async_runtime::block_on(async {
        let mut client = TuyaClient::new();
        client.http = reqwest::Client::builder().no_proxy().timeout(Duration::from_secs(5)).build().unwrap();
        *client.token.lock().unwrap() = Some(("test".into(), Instant::now() + Duration::from_secs(60)));
        assert!(client.list_devices(&cfg).await.unwrap().is_empty());
        let (names, errors) = client.pairing_result(&cfg, "test").await.unwrap();
        assert!(errors.is_empty());
        assert_eq!(names, ["Lâmpada virtual"]);
        let devices = client.list_devices(&cfg).await.unwrap();
        assert_eq!(devices.len(), 1);
        assert_eq!(devices[0].id, "lamp-test");
        assert_eq!(devices[0].name, names[0]);
        assert!(devices[0].online);
    });
    worker.join().unwrap();
}
