//! Pareamento de aparelhos Tuya pelo Wi-Fi do PC (modo AP, "pisca devagar").
//!
//! 1. A nuvem Tuya gera um token de pareamento para a conta.
//! 2. O PC entra na rede aberta do aparelho (ex: "SmartLife-1A2B").
//! 3. Envia por UDP (porta 6669) o Wi-Fi da casa e o token, no quadro 0x55AA da Tuya.
//! 4. Volta para o Wi-Fi da casa e espera o aparelho aparecer na conta.
//!
//! O Wi-Fi é controlado pelo `netsh wlan` do Windows.

use std::net::UdpSocket;
use std::process::Command;
use std::time::{Duration, Instant};

#[derive(serde::Serialize, Clone)]
pub struct Network {
    pub ssid: String,
    pub signal: u32,
    pub open: bool,
    /// Parece a rede de pareamento de um aparelho Tuya/Smart Life
    pub device: bool,
}

const DEVICE_PREFIXES: &[&str] = &["smartlife", "sl-", "tuya", "smart life", "smart_life", "ty_", "smartbulb", "smartplug", "smartswitch"];

fn netsh(args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new("netsh");
    cmd.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let out = cmd.output().map_err(|e| format!("netsh: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    if !out.status.success() {
        let low = text.to_lowercase();
        if low.contains("location") || low.contains("localiza") {
            return Err("O Windows bloqueou a busca de redes: ative a Localização em Configurações → Privacidade → Localização (e permita apps da área de trabalho).".into());
        }
        return Err(format!("netsh falhou: {}", text.trim()));
    }
    Ok(text)
}

fn value_after_colon(line: &str) -> Option<String> {
    line.split_once(':').map(|(_, v)| v.trim().to_string())
}

/// Rede Wi-Fi atual: (ssid, perfil).
pub fn current() -> Option<(String, String)> {
    let text = netsh(&["wlan", "show", "interfaces"]).ok()?;
    let mut ssid = None;
    let mut profile = None;
    for line in text.lines() {
        let key = line.split(':').next().unwrap_or_default().trim().to_lowercase();
        if key == "ssid" {
            ssid = value_after_colon(line);
        } else if key == "profile" || key == "perfil" {
            profile = value_after_colon(line);
        }
    }
    let ssid = ssid.filter(|s| !s.is_empty())?;
    Some((ssid.clone(), profile.unwrap_or(ssid)))
}

pub fn scan() -> Result<Vec<Network>, String> {
    let text = netsh(&["wlan", "show", "networks", "mode=bssid"])?;
    let mut out: Vec<Network> = Vec::new();
    for line in text.lines() {
        let t = line.trim();
        let key = t.split(':').next().unwrap_or_default().trim().to_lowercase();
        if key.starts_with("ssid ") && !key.contains("bssid") {
            let ssid = value_after_colon(t).unwrap_or_default();
            if ssid.is_empty() {
                continue;
            }
            let low = ssid.to_lowercase();
            out.push(Network { device: DEVICE_PREFIXES.iter().any(|p| low.starts_with(p)), ssid, signal: 0, open: false });
        } else if let Some(n) = out.last_mut() {
            // "Authentication : Open" / "Autenticação : Aberta"
            if key.starts_with("auth") || key.starts_with("autentica") {
                let v = value_after_colon(t).unwrap_or_default().to_lowercase();
                n.open = v.starts_with("open") || v.starts_with("abert");
            } else if key == "signal" || key == "sinal" {
                let v = value_after_colon(t).unwrap_or_default();
                n.signal = n.signal.max(v.trim_end_matches('%').trim().parse().unwrap_or(0));
            }
        }
    }
    out.sort_by(|a, b| b.device.cmp(&a.device).then(b.signal.cmp(&a.signal)));
    Ok(out)
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&apos;")
}

/// Conecta numa rede aberta (a do aparelho) criando um perfil temporário.
fn connect_open(ssid: &str) -> Result<(), String> {
    let x = xml_escape(ssid);
    let xml = format!(
        r#"<?xml version="1.0"?>
<WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1">
  <name>{x}</name>
  <SSIDConfig><SSID><name>{x}</name></SSID></SSIDConfig>
  <connectionType>ESS</connectionType>
  <connectionMode>manual</connectionMode>
  <MSM><security><authEncryption><authentication>open</authentication><encryption>none</encryption><useOneX>false</useOneX></authEncryption></security></MSM>
</WLANProfile>"#
    );
    let file = std::env::temp_dir().join("winsmarthome-pair.xml");
    std::fs::write(&file, xml).map_err(|e| e.to_string())?;
    let r = netsh(&["wlan", "add", "profile", &format!("filename={}", file.display()), "user=current"]);
    let _ = std::fs::remove_file(&file);
    r?;
    netsh(&["wlan", "connect", &format!("name={ssid}"), &format!("ssid={ssid}")])?;
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(20) {
        if current().map(|(s, _)| s == ssid).unwrap_or(false) {
            std::thread::sleep(Duration::from_secs(2)); // espera o IP (DHCP do aparelho)
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    Err(format!("Não consegui entrar na rede \"{ssid}\". Confira se o aparelho está piscando devagar."))
}

fn reconnect(profile: &str, device_ssid: &str) {
    let _ = netsh(&["wlan", "delete", "profile", &format!("name={device_ssid}")]);
    let _ = netsh(&["wlan", "connect", &format!("name={profile}")]);
}

/// Quadro Tuya: 000055AA | seq | cmd | len | payload | crc32 | 0000AA55 (big-endian).
fn frame(payload: &[u8]) -> Vec<u8> {
    let mut m = Vec::with_capacity(payload.len() + 24);
    m.extend_from_slice(&[0, 0, 0x55, 0xAA]);
    m.extend_from_slice(&0u32.to_be_bytes());
    m.extend_from_slice(&1u32.to_be_bytes()); // AP config
    m.extend_from_slice(&((payload.len() + 8) as u32).to_be_bytes());
    m.extend_from_slice(payload);
    let crc = crc32(&m);
    m.extend_from_slice(&crc.to_be_bytes());
    m.extend_from_slice(&[0, 0, 0xAA, 0x55]);
    m
}

fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            crc = if crc & 1 != 0 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    !crc
}

fn send_config(home_ssid: &str, home_pass: &str, token: &str) -> Result<(), String> {
    let payload = serde_json::json!({ "ssid": home_ssid, "passwd": home_pass, "token": token }).to_string();
    let pkt = frame(payload.as_bytes());
    let sock = UdpSocket::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
    sock.set_broadcast(true).map_err(|e| e.to_string())?;
    // Envia algumas vezes, por broadcast e direto aos IPs que a Tuya usa no modo AP
    for _ in 0..5 {
        for dst in ["255.255.255.255:6669", "192.168.176.1:6669", "192.168.175.1:6669"] {
            let _ = sock.send_to(&pkt, dst);
        }
        std::thread::sleep(Duration::from_millis(400));
    }
    Ok(())
}

/// Etapas 2 a 4 (bloqueante). `progress` recebe mensagens para a tela.
pub fn run(device_ssid: &str, home_ssid: &str, home_pass: &str, token: &str, progress: impl Fn(&str)) -> Result<(), String> {
    let (_, home_profile) = current().unwrap_or((home_ssid.to_string(), home_ssid.to_string()));
    progress(&format!("Entrando na rede do aparelho ({device_ssid})…"));
    if let Err(e) = connect_open(device_ssid) {
        reconnect(&home_profile, device_ssid);
        return Err(e);
    }
    progress("Enviando o Wi-Fi da casa para o aparelho…");
    let sent = send_config(home_ssid, home_pass, token);
    std::thread::sleep(Duration::from_secs(2));
    progress(&format!("Voltando para {home_ssid}…"));
    reconnect(&home_profile, device_ssid);
    sent
}
