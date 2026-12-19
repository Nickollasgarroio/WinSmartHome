import { useEffect, useState } from "react";
import { Check, Cpu, Download, ExternalLink, Keyboard, Mic, Power, Settings2 } from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { OllamaManager } from "../components/OllamaManager";
import { api, AppConfig, InstallProgress, LANGUAGES, REGIONS, VoiceStatus } from "../lib/api";

type Tab = "voice" | "ai" | "tuya" | "general";
const LG_COUNTRIES: Record<string, string> = {
  BR: "Brasil", PT: "Portugal", US: "Estados Unidos", AR: "Argentina", CL: "Chile", CO: "Colômbia", MX: "México", PE: "Peru",
  UY: "Uruguai", PY: "Paraguai", CA: "Canadá", ES: "Espanha", FR: "França", DE: "Alemanha", IT: "Itália", GB: "Reino Unido",
};
const TABS: { id: Tab; label: string; icon: typeof Mic }[] = [
  { id: "voice", label: "Voz", icon: Mic },
  { id: "tuya", label: "Contas", icon: Cpu },
  { id: "ai", label: "IA", icon: Cpu },
  { id: "general", label: "Geral", icon: Settings2 },
];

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
const WAKE_PRESETS = ["assistente", "windows", "win", "computador", "jarvis", "casa", "sistema", "alfred"];

const VARIANT_LABEL = { cuda: "placa de vídeo (CUDA)", cpu: "processador (CPU)" };

export function Settings({ onSaved, install, guided, complete }: { guided: boolean; complete: () => void; onSaved: () => void; install: InstallProgress | null }) {
  const [tab, setTab] = useState<Tab>(guided ? "tuya" : "voice");
  const steps: Tab[] = ["tuya", "voice", "ai", "general"];
  const step = steps.indexOf(tab);
  const [model, setModel] = useState(localStorage.ollamaModel || "");
  const [saving, setSaving] = useState(false);
  const [cfg, setCfg] = useState<AppConfig | null>(null);
  const [recording, setRecording] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [voice, setVoice] = useState<VoiceStatus | null>(null);
  const [newWord, setNewWord] = useState("");
  const [custom, setCustom] = useState(false);
  const [heard, setHeard] = useState("");

  const refreshVoice = () => api.voiceStatus().then(setVoice);

  useEffect(() => {
    api.getConfig().then(setCfg);
    refreshVoice();
    const subs = [
      listen<string>("voice-heard", (e) => setHeard(e.payload)),
      listen("voice-install-done", () => refreshVoice()),
      listen("voice-state", () => refreshVoice()),
    ];
    return () => subs.forEach((p) => p.then((f) => f()));
  }, []);

  if (!cfg) return null;
  const setTuya = (k: keyof AppConfig["tuya"], v: string) => setCfg({ ...cfg, tuya: { ...cfg.tuya, [k]: v } });

  async function save() {
    try {
      setSaving(true);
      await api.saveConfig(cfg!);
      localStorage.ollamaModel = model.trim();
      if (guided) { complete(); onSaved(); return; }
      const devs = await api.listDevices().catch(() => null);
      setMsg({ ok: true, text: devs ? `Salvo! Tuya conectada com ${devs.length} dispositivos.` : "Salvo!" });
      refreshVoice();
    } catch (e) {
      setSaving(false);
      return setMsg({ ok: false, text: String(e) });
    }
    setSaving(false);
    onSaved();
  }

  const missing = voice && (!voice.installed || voice.whisper_variant !== voice.preferred_variant);

  return (
    <section className="settings">
      {guided && <div className="actions">
        <strong>Configuração inicial · {step + 1} de 4 · {TABS.find(t => t.id === tab)?.label}</strong>
        <button className="btn" disabled={saving} onClick={complete}>Pular sem salvar</button>
      </div>}
      <div className="tabs" style={guided ? { display: "none" } : undefined}>
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
            <Icon size={16} /> {label}
          </button>
        ))}
      </div>

      {tab === "ai" && <div className="panel">
        <h3>Ollama · opcional</h3>
        <OllamaManager model={model} setModel={(m) => { setModel(m); localStorage.ollamaModel = m; }} />
        <p>O Ollama recebe o pedido e os nomes das luzes e cômodos com iluminação. Confirme a sugestão antes de aplicar. Sem modelo selecionado, a IA fica desativada. Os comandos de dispositivos, a hora e a data continuam disponíveis.</p>
      </div>}
      {tab === "voice" && (
        <>
          <div className="panel">
            <h3>Reconhecimento de voz</h3>
            <p className="hint">Tudo offline: o áudio nunca sai do seu PC. Diga uma palavra-chave seguida do comando, ex: <b>"{cfg.wake_words[0] || "assistente"}, acenda a luz da sala"</b>.</p>
            {voice?.installed && (
              <span className="ok-line">
                <Check size={16} /> Palavra-chave pronta
                {voice.whisper_variant ? ` · Whisper turbo no ${VARIANT_LABEL[voice.whisper_variant]}` : " · Whisper ainda não instalado"}
                {voice.running ? " · ouvindo" : ""}
              </span>
            )}
            {(install || voice?.installing) && (
              <>
                <span className="hint">{install ? `${install.stage}… ${install.pct}%` : "Preparando…"}</span>
                <div className="progress"><i style={{ width: `${install?.pct ?? 0}%` }} /></div>
              </>
            )}
            {missing && !voice?.installing && !install && (
              <button className="btn ghost" onClick={() => api.voiceEnsure().catch((e) => setMsg({ ok: false, text: String(e) }))}>
                <Download size={16} /> Baixar o que falta
              </button>
            )}
            <label className="check">
              <input type="checkbox" checked={cfg.voice_enabled} onChange={(e) => setCfg({ ...cfg, voice_enabled: e.target.checked })} />
              Ficar ouvindo as palavras-chave
            </label>
            <label>
              Processamento do Whisper
              <select value={cfg.gpu} onChange={(e) => setCfg({ ...cfg, gpu: e.target.value })}>
                <option value="auto">Automático ({voice?.cuda_available ? "NVIDIA detectada → placa de vídeo" : "sem NVIDIA → processador"})</option>
                <option value="cuda" disabled={!voice?.cuda_available}>Placa de vídeo NVIDIA (CUDA), mais rápido, ~700 MB extra</option>
                <option value="cpu">Processador (CPU), ~8 MB extra</option>
              </select>
            </label>
            <label>
              Idioma da transcrição
              <select value={cfg.language} onChange={(e) => setCfg({ ...cfg, language: e.target.value })}>
                {Object.entries(LANGUAGES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <p className="hint">Os comandos funcionam em português, inglês, espanhol, francês, alemão e italiano. Para misturar idiomas, use "Detectar automaticamente".</p>
          </div>

          <div className="panel">
            <h3>Palavra-chave</h3>
            <div className="wake-add">
              {(() => {
                const cur = cfg.wake_words[0] || "assistente";
                const opts = WAKE_PRESETS.includes(cur) ? WAKE_PRESETS : [cur, ...WAKE_PRESETS];
                return (
                  <select value={custom ? "__custom" : cur} onChange={(e) => {
                    const w = e.target.value;
                    if (w === "__custom") return setCustom(true);
                    setCustom(false);
                    setCfg({ ...cfg, wake_words: [w] });
                  }}>
                    {opts.map((w) => <option key={w} value={w}>{w}</option>)}
                    <option value="__custom">Personalizada…</option>
                  </select>
                );
              })()}
              {custom && (
                <form onSubmit={(e) => {
                  e.preventDefault();
                  const w = newWord.trim().toLowerCase();
                  if (w) setCfg({ ...cfg, wake_words: [w] });
                  setNewWord("");
                  setCustom(false);
                }}>
                  <input className="chip-input" autoFocus value={newWord} onChange={(e) => setNewWord(e.target.value)} placeholder="digite a palavra" />
                  <button className="chip add" type="submit" aria-label="Usar"><Check size={14} /></button>
                </form>
              )}
            </div>
            <p className="hint">
              {voice?.whisper_variant === "cuda"
                ? "Com a placa de vídeo, o Whisper confere a palavra-chave: funciona em qualquer idioma (Windows, Jarvis…). "
                : "Sem placa de vídeo, o detector só conhece português. "}
              Se alguma não dispara, veja como o detector escuta você e adicione essa grafia:
              <br />Ouvi: <b className="heard">{heard || "nada ainda"}</b>
            </p>
            <label className="check">
              <input type="checkbox" checked={cfg.show_on_wake} onChange={(e) => setCfg({ ...cfg, show_on_wake: e.target.checked })} />
              Mostrar card flutuante quando o app estiver fechado ou minimizado
            </label>
            <label className="field">
              <span>Tempo do card após o comando: <b>{(cfg.card_hold_secs ?? 1).toFixed(1)} s</b></span>
              <input type="range" min={0} max={5} step={0.5} value={cfg.card_hold_secs ?? 1}
                onChange={(e) => setCfg({ ...cfg, card_hold_secs: Number(e.target.value) })} />
            </label>
          </div>
        </>
      )}

      {tab === "tuya" && (
        <>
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
          <h3>LG ThinQ</h3>
          <p className="hint">
            Para ar-condicionado e outros aparelhos LG cadastrados no app <b>LG ThinQ</b>. Entre em{" "}
            <a href="https://connect-pat.lgthinq.com" target="_blank">connect-pat.lgthinq.com <ExternalLink size={12} /></a> com a sua conta LG,
            clique em <b>Create new token</b>, marque todas as permissões e cole o token aqui.
          </p>
          <label>Token pessoal (PAT)<input type="password" value={cfg.lg.token} onChange={(e) => setCfg({ ...cfg, lg: { ...cfg.lg, token: e.target.value.trim() } })} /></label>
          <label>
            País da conta LG
            <select value={cfg.lg.country || "BR"} onChange={(e) => setCfg({ ...cfg, lg: { ...cfg.lg, country: e.target.value } })}>
              {Object.entries(LG_COUNTRIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        </div>
        </>
      )}

      {tab === "general" && (
        <div className="panel">
          <h3>Atalho e inicialização</h3>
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
            <input type="checkbox" checked={cfg.autostart} onChange={(e) => setCfg({ ...cfg, autostart: e.target.checked })} />
            <Power size={15} /> Iniciar com o Windows (abre minimizado na bandeja, já ouvindo)
          </label>
          <label className="check">
            <input type="checkbox" checked={cfg.start_minimized} onChange={(e) => setCfg({ ...cfg, start_minimized: e.target.checked })} />
            Sempre iniciar minimizado na bandeja
          </label>
        </div>
      )}

      <div className="actions">
        {msg && <span className={msg.ok ? "ok" : "err"}>{msg.ok && <Check size={16} />} {msg.text}</span>}
        {guided && step > 0 && <button className="btn" disabled={saving} onClick={() => setTab(steps[step - 1])}>Voltar</button>}
        {guided && step < steps.length - 1
          ? <button className="btn primary" onClick={() => setTab(steps[step + 1])}>Continuar</button>
          : <button className="btn primary" disabled={saving} onClick={save}>{guided ? "Salvar e concluir" : "Salvar"}</button>}
      </div>
    </section>
  );
}
