import { useEffect, useState } from "react";
import { Check, ExternalLink, Keyboard } from "lucide-react";
import { api, AppConfig, REGIONS } from "../lib/api";

/** Converte um KeyboardEvent no formato de atalho do Tauri (ex: CommandOrControl+Shift+Space). */
function toAccelerator(e: React.KeyboardEvent): string | null {
  const key = e.key;
  if (["Control", "Shift", "Alt", "Meta"].includes(key)) return null;
  const mods = [e.ctrlKey && "CommandOrControl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter(Boolean);
  if (!mods.length) return null;
  const main = key === " " ? "Space" : key.length === 1 ? key.toUpperCase() : key;
  return [...mods, main].join("+");
}

const pretty = (hk: string) => hk.replace("CommandOrControl", "Ctrl").replace(/\+/g, " + ");

export function Settings({ onSaved }: { onSaved: () => void }) {
  const [cfg, setCfg] = useState<AppConfig | null>(null);
  const [recording, setRecording] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => { api.getConfig().then(setCfg); }, []);
  if (!cfg) return null;

  const setTuya = (k: keyof AppConfig["tuya"], v: string) => setCfg({ ...cfg, tuya: { ...cfg.tuya, [k]: v } });

  async function save() {
    try {
      await api.saveConfig(cfg!);
      const devs = await api.listDevices();
      setMsg({ ok: true, text: `Salvo! Conectado à Tuya com ${devs.length} dispositivos.` });
    } catch (e) {
      setMsg({ ok: false, text: String(e) });
    }
    onSaved();
  }

  return (
    <section className="settings">
      <div className="panel">
        <h3>Tuya Cloud</h3>
        <p className="hint">
          Crie um projeto em <a href="https://platform.tuya.com" target="_blank">platform.tuya.com <ExternalLink size={12} /></a> → Cloud → Development,
          vincule sua conta Smart Life em <b>Devices → Link App Account</b> e copie Access ID e Access Secret da aba Overview.
        </p>
        <label>Access ID / Client ID<input value={cfg.tuya.access_id} onChange={(e) => setTuya("access_id", e.target.value.trim())} /></label>
        <label>Access Secret<input type="password" value={cfg.tuya.access_secret} onChange={(e) => setTuya("access_secret", e.target.value.trim())} /></label>
        <label>
          Data center
          <select value={cfg.tuya.region} onChange={(e) => setTuya("region", e.target.value)}>
            {Object.entries(REGIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
      </div>

      <div className="panel">
        <h3>Geral</h3>
        <label>
          Atalho para abrir
          <button className={`hotkey ${recording ? "rec" : ""}`} onClick={() => setRecording(true)} onBlur={() => setRecording(false)}
            onKeyDown={(e) => {
              if (!recording) return;
              e.preventDefault();
              if (e.key === "Escape") return setRecording(false);
              const acc = toAccelerator(e);
              if (acc) { setCfg({ ...cfg, hotkey: acc }); setRecording(false); }
            }}>
            <Keyboard size={16} /> {recording ? "Pressione a combinação…" : pretty(cfg.hotkey) || "Nenhum"}
          </button>
        </label>
        <label className="check">
          <input type="checkbox" checked={cfg.start_minimized} onChange={(e) => setCfg({ ...cfg, start_minimized: e.target.checked })} />
          Iniciar minimizado na bandeja
        </label>
      </div>

      <div className="actions">
        {msg && <span className={msg.ok ? "ok" : "err"}>{msg.ok && <Check size={16} />} {msg.text}</span>}
        <button className="btn primary" onClick={save}>Salvar e testar conexão</button>
      </div>
    </section>
  );
}
