import { useEffect, useState } from "react";
import { Check, Download, ExternalLink, Keyboard, Mic, Plus, Sparkles, X } from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { api, AppConfig, LANGUAGES, REGIONS, VoiceStatus } from "../lib/api";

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

  const [voice, setVoice] = useState<VoiceStatus | null>(null);
  const [newWord, setNewWord] = useState("");
  const [heard, setHeard] = useState("");
  const [install, setInstall] = useState<{ stage: string; pct: number } | null>(null);

  useEffect(() => {
    api.getConfig().then(setCfg);
    api.voiceStatus().then(setVoice);
    const subs = [
      listen<{ stage: string; pct: number }>("voice-install", (e) => setInstall(e.payload)),
      listen<string>("voice-heard", (e) => setHeard(e.payload)),
    ];
    return () => subs.forEach((p) => p.then((f) => f()));
  }, []);

  async function installVoice(whisper: boolean) {
    setInstall({ stage: "Iniciando", pct: 0 });
    try {
      await (whisper ? api.voiceInstallWhisper() : api.voiceInstall());
      setVoice(await api.voiceStatus());
      setInstall(null);
    } catch (e) {
      setInstall(null);
      setMsg({ ok: false, text: String(e) });
    }
  }
  if (!cfg) return null;

  const setTuya = (k: keyof AppConfig["tuya"], v: string) => setCfg({ ...cfg, tuya: { ...cfg.tuya, [k]: v } });

  async function save() {
    try {
      await api.saveConfig(cfg!);
      const devs = await api.listDevices();
      setMsg({ ok: true, text: `Salvo! Conectado à Tuya com ${devs.length} dispositivos.` });
      setVoice(await api.voiceStatus());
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
        <h3><Mic size={18} /> Voz</h3>
        <p className="hint">
          Tudo offline: o áudio nunca sai do seu PC. Diga uma palavra-chave seguida do comando,
          ex: <b>"{cfg.wake_words[0] || "assistente"}, acenda a luz da sala"</b>.
        </p>

        {voice && !voice.installed && (
          <button className="btn ghost" onClick={() => installVoice(false)} disabled={!!install}>
            <Download size={16} /> 1. Baixar detector de palavra-chave (~40 MB)
          </button>
        )}
        {voice?.installed && !voice.whisper_installed && (
          <button className="btn ghost" onClick={() => installVoice(true)} disabled={!!install}>
            <Sparkles size={16} /> 2. Baixar Whisper turbo — transcrição precisa (~550 MB)
          </button>
        )}
        {install && (
          <>
            <span className="hint">{install.stage}… {install.pct}%</span>
            <div className="progress"><i style={{ width: `${install.pct}%` }} /></div>
          </>
        )}
        {voice?.installed && (
          <span className="ok-line">
            <Check size={16} /> Palavra-chave: Vosk{voice.whisper_installed ? " · Transcrição: Whisper turbo" : " · Transcrição: Vosk (básica)"}
            {voice.running ? " · ouvindo" : ""}
          </span>
        )}

        <label className="check">
          <input type="checkbox" checked={cfg.voice_enabled} onChange={(e) => setCfg({ ...cfg, voice_enabled: e.target.checked })} />
          Ficar ouvindo as palavras-chave
        </label>

        <label>Palavras-chave</label>
        <div className="chips">
          {cfg.wake_words.map((w) => (
            <span key={w} className="chip">
              {w}
              <button onClick={() => setCfg({ ...cfg, wake_words: cfg.wake_words.filter((x) => x !== w) })} aria-label={`Remover ${w}`}><X size={13} /></button>
            </span>
          ))}
          <form onSubmit={(e) => {
            e.preventDefault();
            const w = newWord.trim().toLowerCase();
            if (w && !cfg.wake_words.includes(w)) setCfg({ ...cfg, wake_words: [...cfg.wake_words, w] });
            setNewWord("");
          }}>
            <input className="chip-input" value={newWord} onChange={(e) => setNewWord(e.target.value)} placeholder="nova palavra" />
            <button className="chip add" type="submit" aria-label="Adicionar"><Plus size={14} /></button>
          </form>
        </div>
        <p className="hint">
          Use uma palavra só por item. Se uma palavra não dispara, veja aqui como o detector escuta você e adicione essa grafia:
          <br />Ouvi: <b className="heard">{heard || "—"}</b>
        </p>

        <label>
          Idioma da transcrição
          <select value={cfg.language} onChange={(e) => setCfg({ ...cfg, language: e.target.value })}>
            {Object.entries(LANGUAGES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={cfg.show_on_wake} onChange={(e) => setCfg({ ...cfg, show_on_wake: e.target.checked })} />
          Mostrar card flutuante quando o app estiver fechado ou minimizado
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
