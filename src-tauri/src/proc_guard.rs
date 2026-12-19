//! Processos auxiliares (Whisper, Ollama) presos ao ciclo de vida do app.
//! Um Job Object do Windows com KILL_ON_JOB_CLOSE encerra os filhos quando o app termina,
//! mesmo em saída abrupta. Um arquivo de PID permite limpar sobras de versões antigas.
use std::path::Path;
use std::process::Child;

#[cfg(windows)]
mod job {
    use std::os::windows::io::AsRawHandle;
    use std::sync::OnceLock;
    use windows_sys::Win32::System::JobObjects::*;

    struct Job(isize);
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    fn job() -> Option<&'static Job> {
        static JOB: OnceLock<Option<Job>> = OnceLock::new();
        JOB.get_or_init(|| unsafe {
            let h = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if h.is_null() {
                return None;
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(
                h,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            Some(Job(h as isize))
        })
        .as_ref()
    }

    pub fn attach(child: &std::process::Child) {
        if let Some(j) = job() {
            unsafe { AssignProcessToJobObject(j.0 as _, child.as_raw_handle() as _) };
        }
    }
}

/// Prende o processo ao app: morre junto quando o app fecha.
pub fn attach(child: &Child) {
    #[cfg(windows)]
    job::attach(child);
}

/// Grava o PID para limpeza futura.
pub fn remember(pid_file: &Path, child: &Child) {
    let _ = std::fs::write(pid_file, child.id().to_string());
}

/// Encerra um processo de execução anterior registrado em `pid_file`, se ainda for `image`.
pub fn kill_stale(pid_file: &Path, image: &str) {
    let Some(pid) = std::fs::read_to_string(pid_file).ok().and_then(|s| s.trim().parse::<u32>().ok()) else { return };
    let _ = std::fs::remove_file(pid_file);
    let out = hidden("tasklist")
        .args(["/FI", &format!("PID eq {pid}"), "/FI", &format!("IMAGENAME eq {image}"), "/NH"])
        .output();
    if out.map(|o| String::from_utf8_lossy(&o.stdout).contains(image)).unwrap_or(false) {
        let _ = hidden("taskkill").args(["/PID", &pid.to_string(), "/F"]).status();
        crate::log::info("app", format!("Processo antigo {image} ({pid}) encerrado"));
    }
}

/// Comando sem janela de console.
pub fn hidden(program: impl AsRef<std::ffi::OsStr>) -> std::process::Command {
    let mut cmd = std::process::Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd
}
