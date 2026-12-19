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
    pub band24: bool,
    /// Parece a rede de pareamento de um aparelho Tuya/Smart Life
    pub device: bool,
}

const DEVICE_PREFIXES: &[&str] = &["smartlife", "sl-", "tuya", "smart life", "smart_life", "ty_", "smartbulb", "smartplug", "smartswitch"];

fn netsh(args: &[&str]) -> Result<String, String> {
    // Só comandos fixos passam pelo cmd. Nunca interpolar nomes de rede no shell.
    let mut cmd = match args {
        ["wlan", "show", "interfaces"] | ["wlan", "show", "networks", "mode=bssid"] => {
            let mut c = Command::new("cmd.exe");
            c.args(["/d", "/c", &format!("chcp 65001 >nul && netsh {}", args.join(" "))]);
            c
        }
        _ => {
            let mut c = Command::new("netsh");
            c.args(args);
            c
        }
    };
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
    line.split_once(':').map(|(_, v)| v.strip_prefix(' ').unwrap_or(v).to_string())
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
    Ok(parse_networks(&text))
}

fn parse_networks(text: &str) -> Vec<Network> {
    let mut out: Vec<Network> = Vec::new();
    let mut index = None;
    for line in text.lines() {
        let key = line.split(':').next().unwrap_or_default().trim().to_lowercase();
        if key.starts_with("ssid ") {
            index = None;
            let ssid = value_after_colon(line).unwrap_or_default();
            if ssid.is_empty() || ssid.contains('\u{fffd}') { continue; }
            let low = ssid.to_lowercase();
            index = Some(out.iter().position(|n| n.ssid == ssid).unwrap_or_else(|| {
                out.push(Network {
                    device: DEVICE_PREFIXES.iter().any(|p| low.starts_with(p)),
                    ssid, signal: 0, open: false, band24: false,
                });
                out.len() - 1
            }));
        } else if let Some(i) = index {
            let n = &mut out[i];
            let value = value_after_colon(line).unwrap_or_default();
            let v = value.trim().to_lowercase();
            if key.starts_with("auth") || key.starts_with("autentica") {
                n.open = v == "abrir" || v.starts_with("open") || v.starts_with("abert");
            } else if key == "signal" || key == "sinal" {
                n.signal = n.signal.max(v.trim_end_matches('%').trim().parse().unwrap_or(0));
            } else if key == "band" || key == "banda" {
                n.band24 |= v.starts_with("2,4") || v.starts_with("2.4");
            }
        }
    }
    out.sort_by(|a, b| b.device.cmp(&a.device).then(b.signal.cmp(&a.signal)));
    out
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&apos;")
}

/// Conecta numa rede aberta (a do aparelho) criando um perfil temporário.
fn connect_open(ssid: &str, profile: &str) -> Result<(), String> {
    let x = xml_escape(ssid);
    let xml = format!(
        r#"<?xml version="1.0"?>
<WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1">
  <name>{profile}</name>
  <SSIDConfig><SSID><name>{x}</name></SSID></SSIDConfig>
  <connectionType>ESS</connectionType>
  <connectionMode>manual</connectionMode>
  <MSM><security><authEncryption><authentication>open</authentication><encryption>none</encryption><useOneX>false</useOneX></authEncryption></security></MSM>
</WLANProfile>"#
    );
    let file = std::env::temp_dir().join(format!("{profile}.xml"));
    std::fs::write(&file, xml).map_err(|e| e.to_string())?;
    let r = netsh(&["wlan", "add", "profile", &format!("filename={}", file.display()), "user=current"]);
    let _ = std::fs::remove_file(&file);
    r?;
    netsh(&["wlan", "connect", &format!("name={profile}"), &format!("ssid={ssid}")])?;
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

fn reconnect(original: Option<&(String, String)>, temp: &str) -> Result<(), String> {
    let _ = netsh(&["wlan", "delete", "profile", &format!("name={temp}")]);
    let Some((ssid, profile)) = original else { return Ok(()); };
    if current().is_some_and(|(s, _)| s == *ssid) { return Ok(()); }
    netsh(&["wlan", "connect", &format!("name={profile}")])
        .map_err(|_| "Reconecte o PC ao Wi-Fi original e atualize a lista para conferir o pareamento.")?;
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(20) {
        if current().is_some_and(|(s, _)| s == *ssid) { return Ok(()); }
        std::thread::sleep(Duration::from_millis(500));
    }
    Err("O PC não voltou à rede original. Reconecte e atualize a lista para conferir o pareamento.".into())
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

fn config_packet(home_ssid: &str, home_pass: &str, token: &str) -> Vec<u8> {
    let payload = serde_json::json!({ "ssid": home_ssid, "passwd": home_pass, "token": token }).to_string();
    frame(payload.as_bytes())
}

fn send_config(modern: bool, device_ssid: &str, home_ssid: &str, home_pass: &str, token: &str) -> Result<(), String> {
    let pkt = config_packet(home_ssid, home_pass, token);
    // Aguarda DHCP. Nunca enviar a senha pelo broadcast global ou pela rota padrão do PC.
    let start = Instant::now();
    let (sock, dst) = loop {
        let mut route = None;
        for subnet in [175, 176] {
            let dst = std::net::Ipv4Addr::new(192, 168, subnet, 1);
            let probe = UdpSocket::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
            if probe.connect((dst, 6669)).is_err() { continue; }
            if let Ok(std::net::SocketAddr::V4(addr)) = probe.local_addr() {
                if addr.ip().octets()[..3] == dst.octets()[..3] {
                    route = Some((UdpSocket::bind((*addr.ip(), 0)).map_err(|e| e.to_string())?, dst));
                    break;
                }
            }
        }
        if let Some(route) = route { break route; }
        if start.elapsed() > Duration::from_secs(12) {
            return Err("O PC não recebeu um IP na rede AP esperada da Tuya. Tente o modo AP novamente ou use o Smart Life.".into());
        }
        std::thread::sleep(Duration::from_millis(500));
    };
    if modern {
        use std::io::Write;
        use std::process::Stdio;
        if !current().is_some_and(|(s, _)| s == device_ssid) {
            return Err("O PC perdeu a conexão com o aparelho.".into());
        }
        let local = sock.local_addr().map_err(|e| e.to_string())?.ip();
        let python = std::path::PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or("LOCALAPPDATA indisponível")?)
            .join("Python/pythoncore-3.14-64/python.exe");
        let mut cmd = Command::new(python);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let mut child = cmd.args(["-I", "-c", include_str!("tuya_ap.py"), &local.to_string(), &dst.to_string()])
            .stdin(Stdio::piped()).stderr(Stdio::null()).spawn()
            .map_err(|_| "O modo experimental exige Python 3.14 com cryptography.")?;
        let data = serde_json::json!({"ssid":home_ssid,"passwd":home_pass,"token":token});
        let written = child.stdin.take().unwrap().write_all(data.to_string().as_bytes());
        let status = child.wait().map_err(|e| e.to_string())?;
        written.map_err(|_| "Não foi possível iniciar o cliente AP.")?;
        return match status.code() {
            Some(0) => Ok(()),
            Some(11) => Err("O aparelho respondeu, mas não encontrou a rede escolhida. Verifique o sinal de 2,4 GHz.".into()),
            Some(12) => Err("O aparelho rejeitou a solicitação AP.".into()),
            Some(13) => Ok(()), // AP pode desligar antes da resposta. Confirmar na nuvem.
            Some(10) => Err("Sem resposta TuyaOpen válida. Confira se o modelo suporta AP sem PIN.".into()),
            _ => Err("Cliente AP indisponível. Confira Python 3.14, TLS-PSK e cryptography.".into()),
        };
    }
    sock.set_broadcast(true).map_err(|e| e.to_string())?;
    let mut sent = false;
    for _ in 0..5 {
        if !current().is_some_and(|(s, _)| s == device_ssid) { break; }
        for ip in [dst, std::net::Ipv4Addr::BROADCAST] {
            sent |= sock.send_to(&pkt, (ip, 6669)).is_ok();
        }
        std::thread::sleep(Duration::from_millis(400));
    }
    if !sent { return Err("Não foi possível enviar a configuração ao aparelho. Verifique a conexão com a rede dele.".into()); }
    Ok(())
}

/// Etapas 2 a 4 (bloqueante). `progress` recebe mensagens para a tela.
pub fn run(device_ssid: &str, home_ssid: &str, home_pass: &str, token: &str, modern: bool, progress: impl Fn(&str)) -> Result<(), String> {
    let original = current();
    if device_ssid == home_ssid || original.as_ref().is_some_and(|(s, _)| s == device_ssid) {
        return Err("Conecte o PC à rede da casa e escolha uma rede diferente para o aparelho.".into());
    }
    let networks = scan()?;
    if !networks.iter().any(|n| n.open && n.ssid == device_ssid) ||
       !networks.iter().any(|n| n.ssid == home_ssid) {
        return Err("Uma das redes não está mais disponível. Atualize a lista e confira as duas redes.".into());
    }
    let temp = format!("WinSmartHome-{}", uuid::Uuid::new_v4());
    progress("Entrando na rede do aparelho…");
    let sent = connect_open(device_ssid, &temp).and_then(|_| {
        progress(if modern { "Consultando as redes vistas pelo aparelho via TLS…" } else { "Enviando o Wi-Fi pelo modo antigo…" });
        send_config(modern, device_ssid, home_ssid, home_pass, token)
    });
    progress("Restaurando a conexão original do PC…");
    reconnect(original.as_ref(), &temp)?;
    sent
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pairing_fake_lamp_receives_wifi_packet() {
        let lamp = UdpSocket::bind("127.0.0.1:0").unwrap();
        lamp.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        let pc = UdpSocket::bind("127.0.0.1:0").unwrap();
        let packet = config_packet(" Café: teste ", "teste fictício", "teste");
        pc.send_to(&packet, lamp.local_addr().unwrap()).unwrap();
        let mut buf = [0; 1024];
        let n = lamp.recv(&mut buf).unwrap();
        assert_eq!(&buf[..4], &[0, 0, 0x55, 0xaa]);
        assert_eq!(u32::from_be_bytes(buf[12..16].try_into().unwrap()) as usize, n - 16);
        assert_eq!(&buf[n-4..n], &[0, 0, 0xaa, 0x55]);
        let data: serde_json::Value = serde_json::from_slice(&buf[16..n-8]).unwrap();
        assert_eq!(data["ssid"], " Café: teste ");
        assert_eq!(data["passwd"], "teste fictício");
        assert_eq!(data["token"], "teste");
    }

    #[test]
    fn preserves_ssid_and_ignores_hidden_network() {
        let nets = parse_networks("SSID 1 :  Café: Casa  \n Autenticação : WPA2\n Banda : 2,4 GHz\n Sinal : 73%\nSSID 2 : \n Autenticação : Aberta\n Sinal : 99%\nSSID 3 : SmartLife-1\n Authentication : Open\nSSID 4 :  Café: Casa  \n Signal : 61%");
        assert_eq!(nets.len(), 2);
        assert!(nets[0].device && nets[0].open);
        assert_eq!(nets[1].ssid, " Café: Casa  ");
        assert!(nets[1].band24 && !nets[1].open);
        assert_eq!(nets[1].signal, 73);
    }

    #[test]
    fn recognizes_portuguese_open_ap() {
        let nets = parse_networks("SSID 1 : SmartLife-1\n Autenticação : Abrir\nSSID 2 : Casa\n Autenticação : WPA2-Personal");
        assert!(nets[0].device && nets[0].open);
        assert!(!nets[1].open);
    }

    #[test]
    #[ignore = "requer Wi-Fi no Windows"]
    fn scan_windows() {
        let nets = scan().unwrap();
        assert!(!nets.is_empty());
        println!("Redes de aparelhos disponíveis no seletor: {}", nets.iter().filter(|n| n.device && n.open).count());
        if let Some((ssid, _)) = current() {
            assert!(nets.iter().any(|n| n.ssid == ssid));
        }
    }
}
