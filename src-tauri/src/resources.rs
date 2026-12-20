//! Registro de uso de RAM e placa de vídeo do app (árvore de processos + Ollama) no log.
//! Roda um PowerShell oculto: a cada 10 min e alguns segundos após cada mudança de modelo ou modo.
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

const SCRIPT: &str = r#"
$ErrorActionPreference='SilentlyContinue'
$all = Get-CimInstance Win32_Process
$tree = @($PID_APP); $added = $true
while ($added) { $added = $false; foreach ($p in $all) { if ($tree -contains $p.ParentProcessId -and -not ($tree -contains $p.ProcessId)) { $tree += $p.ProcessId; $added = $true } } }
$procs = @(Get-Process -Id $tree | Where-Object { $_.Id -ne $PID }) + @(Get-Process ollama* | Where-Object { -not ($tree -contains $_.Id) })
$ids = @{}; $procs | ForEach-Object { $ids[[string]$_.Id] = $_.ProcessName }
$vram = @{}
(Get-Counter '\GPU Process Memory(*)\Dedicated Usage').CounterSamples | ForEach-Object { if ($_.InstanceName -match 'pid_(\d+)_') { $n = $ids[$matches[1]]; if ($n) { $vram[$n] += $_.CookedValue } } }
$gpu = @{}
(Get-Counter '\GPU Engine(*)\Utilization Percentage').CounterSamples | ForEach-Object { if ($_.InstanceName -match 'pid_(\d+)_') { $n = $ids[$matches[1]]; if ($n) { $gpu[$n] += $_.CookedValue } } }
$parts = $procs | Group-Object ProcessName | ForEach-Object {
  $n = $_.Name; $ram = [int](($_.Group | Measure-Object WorkingSet64 -Sum).Sum / 1MB)
  "$n RAM ${ram} MB, VRAM $([int]($vram[$n] / 1MB)) MB, GPU $([math]::Round($gpu[$n], 1))%"
}
$total = [int](($procs | Measure-Object WorkingSet64 -Sum).Sum / 1MB)
$ps = (Invoke-RestMethod -TimeoutSec 2 http://127.0.0.1:11434/api/ps).models
$ollamaVram = [int](($ps | Measure-Object size_vram -Sum).Sum / 1MB)
$loaded = ($ps | ForEach-Object { $_.name }) -join ','
$smi = (nvidia-smi --query-gpu=memory.used,memory.total,utilization.gpu --format=csv,noheader,nounits) -split ',\s*'
$gpuTotal = if ($smi.Count -ge 3) { "placa: $($smi[0]) de $($smi[1]) MB em uso, $($smi[2])% (todos os programas)" } else { "placa: sem nvidia-smi" }
"total RAM $total MB, VRAM WebView $([int](($vram.Values | Measure-Object -Sum).Sum / 1MB)) MB, VRAM Ollama $ollamaVram MB ($loaded) | $gpuTotal | " + ($parts -join ' | ')
"#;

static LAST: AtomicU64 = AtomicU64::new(0);

/// Agenda um registro em alguns segundos (para medir já com o modelo carregado ou liberado).
/// Pedidos seguidos dentro da espera viram um só.
pub fn snapshot_soon(reason: &str) {
    let id = LAST.fetch_add(1, Ordering::SeqCst) + 1;
    let reason = reason.to_string();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(4));
        if LAST.load(Ordering::SeqCst) == id {
            snapshot(&reason);
        }
    });
}

pub fn snapshot(reason: &str) {
    let script = SCRIPT.replace("$PID_APP", &std::process::id().to_string());
    let out = crate::proc_guard::hidden("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output();
    match out {
        Ok(o) => {
            let text = String::from_utf8_lossy(&o.stdout).trim().to_string();
            let mode = if crate::engines::economy() { "economy" } else { "power" };
            crate::log::info("resources", format!("[{mode}, {reason}] {text}"));
        }
        Err(e) => crate::log::warn("resources", format!("Resource snapshot failed: {e}")),
    }
}

/// Registro periódico a cada 10 minutos.
pub fn start_periodic() {
    std::thread::spawn(|| loop {
        std::thread::sleep(Duration::from_secs(600));
        snapshot("periodic");
    });
}
