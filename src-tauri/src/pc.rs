//! Comandos do PC: mídia do Windows (teclas multimídia), volume, abrir apps, bloquear,
//! desligar e reiniciar. A confirmação de desligar/reiniciar fica na interface.

use crate::log;

#[cfg(windows)]
fn key(vk: u16) {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{keybd_event, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP};
    unsafe {
        keybd_event(vk as u8, 0, KEYEVENTF_EXTENDEDKEY, 0);
        keybd_event(vk as u8, 0, KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP, 0);
    }
}
#[cfg(not(windows))]
fn key(_vk: u16) {}

const VK_VOLUME_MUTE: u16 = 0xAD;
const VK_VOLUME_DOWN: u16 = 0xAE;
const VK_VOLUME_UP: u16 = 0xAF;
const VK_MEDIA_NEXT: u16 = 0xB0;
const VK_MEDIA_PREV: u16 = 0xB1;
const VK_MEDIA_STOP: u16 = 0xB2;
const VK_MEDIA_PLAY_PAUSE: u16 = 0xB3;

fn press(vk: u16, times: u32) {
    for _ in 0..times {
        key(vk);
        std::thread::sleep(std::time::Duration::from_millis(8));
    }
}

/// Mídia e volume. `action`: play_pause, next, previous, stop, volume_up, volume_down,
/// volume_set (value 0 a 100), mute (alterna), silent (volume 0).
#[tauri::command]
pub async fn pc_media(action: String, value: Option<u32>) -> Result<(), String> {
    log::info("pc", format!("Media action \"{action}\" {}", value.map(|v| v.to_string()).unwrap_or_default()));
    let steps = value.map(|v| (v.min(100) + 1) / 2).unwrap_or(5);
    let res = tauri::async_runtime::spawn_blocking(move || {
        match action.as_str() {
            "play_pause" => press(VK_MEDIA_PLAY_PAUSE, 1),
            "next" => press(VK_MEDIA_NEXT, 1),
            "previous" => press(VK_MEDIA_PREV, 1),
            "stop" => press(VK_MEDIA_STOP, 1),
            "volume_up" => press(VK_VOLUME_UP, steps),
            "volume_down" => press(VK_VOLUME_DOWN, steps),
            "volume_set" => {
                // Cada tecla muda 2%: zera e sobe até o valor pedido
                press(VK_VOLUME_DOWN, 50);
                press(VK_VOLUME_UP, steps);
            }
            "mute" => press(VK_VOLUME_MUTE, 1),
            "silent" => press(VK_VOLUME_DOWN, 50),
            other => return Err(format!("unknown media action {other}")),
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Err(e) = &res {
        log::error("pc", format!("Media action failed: {e}"));
    }
    res
}

/// Nome falado → comando do Windows.
fn app_target(name: &str) -> String {
    let n = name.trim().to_lowercase();
    let known: &[(&[&str], &str)] = &[
        (&["spotify"], "spotify:"),
        (&["chrome", "google chrome"], "chrome"),
        (&["edge", "microsoft edge", "navegador", "browser"], "msedge"),
        (&["firefox"], "firefox"),
        (&["calculadora", "calculator", "calculadora do windows", "calcolatrice", "rechner", "calculatrice", "калькулятор", "计算器"], "calc"),
        (&["bloco de notas", "notepad", "bloc de notas", "blocco note", "editor", "bloc-notes", "блокнот", "记事本"], "notepad"),
        (&["explorador", "explorer", "arquivos", "files", "explorador de arquivos", "esplora risorse", "explorateur", "проводник"], "explorer"),
        (&["configuracoes", "configurações", "settings", "ajustes", "einstellungen", "impostazioni", "parametres", "paramètres", "настройки", "设置"], "ms-settings:"),
        (&["word"], "winword"),
        (&["excel"], "excel"),
        (&["powerpoint"], "powerpnt"),
        (&["vscode", "vs code", "visual studio code"], "code"),
        (&["discord"], "discord:"),
        (&["steam"], "steam:"),
        (&["whatsapp"], "whatsapp:"),
        (&["paint"], "mspaint"),
        (&["terminal", "prompt", "cmd"], "wt"),
    ];
    for (names, cmd) in known {
        if names.contains(&n.as_str()) {
            return cmd.to_string();
        }
    }
    n
}

#[tauri::command]
pub async fn pc_open(name: String) -> Result<(), String> {
    let target = app_target(&name);
    log::info("pc", format!("Opening app \"{name}\" ({target})"));
    let mut cmd = crate::proc_guard::hidden("cmd");
    cmd.args(["/C", "start", "", &target]);
    match cmd.status() {
        Ok(s) if s.success() => {
            log::info("pc", format!("App \"{name}\" started"));
            Ok(())
        }
        Ok(s) => {
            log::error("pc", format!("Opening \"{name}\" failed with {s}"));
            Err(crate::i18n::tf("rs.pcOpenFail", &[("name", &name)]))
        }
        Err(e) => {
            log::error("pc", format!("Opening \"{name}\" failed: {e}"));
            Err(crate::i18n::tf("rs.pcOpenFail", &[("name", &name)]))
        }
    }
}

/// Bloquear, desligar ou reiniciar. `action`: lock, shutdown, restart, sleep.
#[tauri::command]
pub async fn pc_power(action: String) -> Result<(), String> {
    log::info("pc", format!("Power action \"{action}\""));
    let run = |args: &[&str]| -> Result<(), String> {
        let mut cmd = crate::proc_guard::hidden(args[0]);
        cmd.args(&args[1..]);
        cmd.status().map(|_| ()).map_err(|e| e.to_string())
    };
    let res = match action.as_str() {
        "lock" => run(&["rundll32.exe", "user32.dll,LockWorkStation"]),
        "shutdown" => run(&["shutdown", "/s", "/t", "5"]),
        "restart" => run(&["shutdown", "/r", "/t", "5"]),
        "sleep" => run(&["rundll32.exe", "powrprof.dll,SetSuspendState", "0,1,0"]),
        other => Err(format!("unknown power action {other}")),
    };
    match &res {
        Ok(()) => log::info("pc", format!("Power action \"{action}\" sent")),
        Err(e) => log::error("pc", format!("Power action \"{action}\" failed: {e}")),
    }
    res
}

/// Localização aproximada pelo serviço de localização do Windows (respeita a permissão
/// de privacidade do sistema). Só é chamada quando o usuário clica para autorizar.
/// Devolve (lat, lon) arredondados a 2 casas (~1 km), o bastante para nascer/pôr do sol.
#[tauri::command]
pub async fn geo_locate() -> Result<(f64, f64), String> {
    log::info("pc", "Windows location requested by the user");
    let script = r#"
Add-Type -AssemblyName System.Device
$w = New-Object System.Device.Location.GeoCoordinateWatcher
$w.Start()
$i = 0
while (($w.Status -ne 'Ready') -and ($w.Permission -ne 'Denied') -and ($i -lt 150)) { Start-Sleep -Milliseconds 100; $i++ }
if ($w.Permission -eq 'Denied') { 'DENIED' }
elseif ($w.Position.Location.IsUnknown) { 'UNKNOWN' }
else { $c = [Globalization.CultureInfo]::InvariantCulture; $w.Position.Location.Latitude.ToString($c) + ';' + $w.Position.Location.Longitude.ToString($c) }
$w.Stop()
"#;
    let out = tauri::async_runtime::spawn_blocking(move || {
        let mut cmd = crate::proc_guard::hidden("powershell");
        cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script]);
        cmd.output()
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let res = match text.as_str() {
        "DENIED" => Err(crate::i18n::t("rs.geoDenied")),
        "UNKNOWN" | "" => Err(crate::i18n::t("rs.geoUnknown")),
        t => {
            let mut it = t.split(';').map(|x| x.trim().parse::<f64>());
            match (it.next(), it.next()) {
                (Some(Ok(lat)), Some(Ok(lon))) => Ok(((lat * 100.0).round() / 100.0, (lon * 100.0).round() / 100.0)),
                _ => Err(crate::i18n::t("rs.geoUnknown")),
            }
        }
    };
    match &res {
        Ok(_) => log::info("pc", "Windows location obtained"),
        Err(e) => log::warn("pc", format!("Windows location failed: {e}")),
    }
    res
}
