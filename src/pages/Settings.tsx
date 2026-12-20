import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { Check, Cpu, Download, ExternalLink, Keyboard, Mic, Power, Settings2, Square, Trash2, Volume2 } from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { ModeSwitch } from "../components/ModeSwitch";
import { getMode } from "../lib/mode";
import { AiProviders } from "../components/AiProviders";
import { InfoSettings } from "../components/InfoSettings";
import { OllamaManager } from "../components/OllamaManager";
import { UpdateSettings } from "../components/UpdateSettings";
import { api, AppConfig, InstallProgress, regionLabel, REGIONS, VOICE_LANGUAGES, voiceLangLabel, VoiceStatus } from "../lib/api";
import { getLang, getPreference, LANGUAGES, setPreference, systemLang, t, useLang } from "../lib/i18n";
import { onSpeaking, SAMPLE, speak, speechLang, stopSpeaking, ttsInstall, ttsRemove, ttsStatus, TtsStatus } from "../lib/speech";

type Tab = "voice" | "ai" | "speech" | "tuya" | "general";
const LG_COUNTRIES = ["BR", "PT", "US", "AR", "CL", "CO", "MX", "PE", "UY", "PY", "CA", "ES", "FR", "DE", "IT", "GB"];
const countryName = (c: string) => new Intl.DisplayNames([getLang()], { type: "region" }).of(c) ?? c;
const TABS: { id: Tab; label: string; icon: typeof Mic }[] = [
  { id: "voice", label: "set.tab.voice", icon: Mic },
  { id: "tuya", label: "set.tab.accounts", icon: Cpu },
  { id: "ai", label: "set.tab.ai", icon: Cpu },
  { id: "speech", label: "set.tab.speech", icon: Volume2 },
  { id: "general", label: "set.tab.general", icon: Settings2 },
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

const VARIANT_LABEL = { cuda: "set.gpu", cpu: "set.cpu" };

export function Settings({ onSaved, install, guided, complete }: { guided: boolean; complete: () => void; onSaved: () => void; install: InstallProgress | null }) {
  useLang();
  const [pref, setPref] = useState(getPreference());
  const [tab, setTab] = useState<Tab>(guided ? "tuya" : "voice");
  const steps: Tab[] = ["tuya", "voice", "ai", "speech", "general"];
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

  const [tts, setTts] = useState<TtsStatus | null>(null);
  const ttsLang = speechLang(cfg?.language ?? "auto");
  const refreshVoice = () => api.voiceStatus().then(setVoice);
  const ttsGender = cfg?.tts_gender || "female";
  const ttsSpeed = cfg?.tts_speed || 1;
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => { const off = onSpeaking(setSpeaking); return () => { off(); stopSpeaking(); }; }, []);
  const refreshTts = () => ttsStatus(ttsLang, ttsGender).then(setTts).catch(() => {});
  useEffect(() => { refreshTts(); }, [ttsLang, ttsGender]); // eslint-disable-line react-hooks/exhaustive-deps
  const removeTts = () => ttsRemove().then(() => setMsg({ ok: true, text: t("set.ttsRemoved") })).catch((e) => setMsg({ ok: false, text: String(e) })).finally(refreshTts);
  const installTts = (gender = ttsGender) => ttsInstall(ttsLang, gender).catch((e) => setMsg({ ok: false, text: String(e) })).finally(refreshTts);

  useEffect(() => {
    api.getConfig().then(setCfg);
    refreshVoice();
    const subs = [
      listen<string>("voice-heard", (e) => setHeard(e.payload)),
      listen("voice-install-done", () => { refreshVoice(); refreshTts(); }),
      listen("voice-state", () => refreshVoice()),
    ];
    return () => subs.forEach((p) => p.then((f) => f()));
  }, []);

  if (!cfg) return null;
  const setTuya = (k: keyof AppConfig["tuya"], v: string) => setCfg({ ...cfg, tuya: { ...cfg.tuya, [k]: v } });

  async function save() {
    try {
      setSaving(true);
      await api.saveConfig({ ...cfg!, economy_mode: getMode() === "economy" }); // o modo é salvo pela cápsula
      localStorage.ollamaModel = model.trim();
      if (guided) {
        if (cfg!.tts_enabled && tts && !(tts.engine && tts.voice) && !tts.installing) installTts();
        complete(); onSaved(); return;
      }
      const devs = await api.listDevices().catch(() => null);
      setMsg({ ok: true, text: devs ? t("set.savedTuya", { n: devs.length }) : t("set.saved") });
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
        <strong>{t("set.setupStep", { step: step + 1, total: steps.length, tab: t(TABS.find((x) => x.id === tab)?.label ?? "") })}</strong>
        <button className="btn" disabled={saving} onClick={complete}>{t("set.skipNoSave")}</button>
      </div>}
      <div className="tabs" style={guided ? { display: "none" } : undefined}>
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
            <Icon size={16} /> {t(label)}
          </button>
        ))}
      </div>

      {tab === "ai" && <AiProviders cfg={cfg} setCfg={setCfg} guided={guided} ollama={<>
        <h3>{t("set.ollamaTitle")}</h3>
        {guided && <p className="hint">{t("set.ollamaGuided")}</p>}
        <OllamaManager model={model} setModel={(m) => { setModel(m); localStorage.ollamaModel = m; if (m) invoke("ollama_warm", { model: m }).catch(() => {}); }} />
        <p>{t("set.ollamaInfo")}</p>
      </>} />}
      {tab === "speech" && (
          <div className="panel">
            <h3>{t("set.speechTitle")}</h3>
            <p className="hint">{t("set.speechInfo")}</p>
            {tts?.engine && tts.voice && (
              <span className="ok-line"><Check size={16} /> {t("set.voiceReady", { lang: tts.lang })}</span>
            )}
            {tts?.installing && <span className="hint">{t("set.downloadingVoice")}</span>}
            <label className="check">
              <input type="checkbox" checked={!!cfg.tts_enabled} onChange={(e) => {
                setCfg({ ...cfg, tts_enabled: e.target.checked });
                if (e.target.checked && tts && !(tts.engine && tts.voice) && !tts.installing) installTts();
              }} />
              {t("set.speakAnswers")}
            </label>
            <label>
              {t("set.voiceTone")}
              <select value={tts?.gender ?? ttsGender} onChange={async (e) => {
                const gender = e.target.value;
                stopSpeaking();
                setCfg({ ...cfg, tts_gender: gender });
                const st = await ttsStatus(ttsLang, gender).catch(() => null);
                if (cfg.tts_enabled && st && !(st.engine && st.voice) && !st.installing) installTts(gender);
              }}>
                {[["female", t("set.female")], ["male", t("set.male")]].map(([g, label]) => {
                  const ok = !tts || tts.genders.includes(g);
                  return <option key={g} value={g} disabled={!ok}>{label}{ok ? "" : t("set.unavailableLang")}</option>;
                })}
              </select>
            </label>
            <label className="field">
              <span>{t("set.speechSpeed")} <b>{ttsSpeed.toFixed(1)}x</b></span>
              <input type="range" min={0.7} max={2} step={0.1} value={ttsSpeed}
                onChange={(e) => setCfg({ ...cfg, tts_speed: Number(e.target.value) })} />
            </label>
            <div style={{ display: "flex", gap: 8 }}>
              {tts && !(tts.engine && tts.voice) && !tts.installing && (
                <button className="btn ghost" onClick={() => installTts()}><Download size={16} /> {t("set.downloadVoice")}</button>
              )}
              {tts && (tts.engine || tts.voice) && !cfg.tts_enabled && !tts.installing && (
                <button className="btn ghost" onClick={removeTts}><Trash2 size={16} /> {t("set.removeDisk", { mb: tts.size_mb })}</button>
              )}
              {tts?.engine && tts.voice && (
                speaking
                  ? <button className="btn ghost" onClick={stopSpeaking}><Square size={16} /> {t("set.stopSample")}</button>
                  : <button className="btn ghost" onClick={() => speak(SAMPLE[tts.lang] ?? SAMPLE.en, { lang: ttsLang, gender: tts.gender, speed: ttsSpeed }).catch((e) => setMsg({ ok: false, text: String(e) }))}><Volume2 size={16} /> {t("set.playSample")}</button>
              )}
            </div>
          </div>
      )}
      {tab === "voice" && (
        <>
          <div className="panel">
            <h3>{t("set.recognition")}</h3>
            <p className="hint">{t("set.offlineHint")} <b>{t("set.exampleCmd", { word: cfg.wake_words[0] || "assistente" })}</b></p>
            {voice?.installed && (
              <span className="ok-line">
                <Check size={16} /> {t("set.wakeReady")}
                {voice.whisper_variant ? t("set.whisperOn", { variant: t(VARIANT_LABEL[voice.whisper_variant]) }) : t("set.whisperMissing")}
                {voice.running ? t("set.listening") : ""}
              </span>
            )}
            {(install || voice?.installing) && (
              <>
                <span className="hint">{install ? `${install.stage}… ${install.pct}%` : t("set.preparing")} {t("set.progressFooter")}</span>
              </>
            )}
            {missing && !voice?.installing && !install && (
              <button className="btn ghost" onClick={() => api.voiceEnsure().catch((e) => setMsg({ ok: false, text: String(e) }))}>
                <Download size={16} /> {t("set.downloadMissing")}
              </button>
            )}
            <label className="check">
              <input type="checkbox" checked={cfg.voice_enabled} onChange={(e) => setCfg({ ...cfg, voice_enabled: e.target.checked })} />
              {t("set.listenWake")}
            </label>
            <label>
              {t("set.whisperProc")}
              <select value={cfg.gpu} onChange={(e) => setCfg({ ...cfg, gpu: e.target.value })}>
                <option value="auto">{voice?.cuda_available ? t("set.autoNvidia") : t("set.autoNoNvidia")}</option>
                <option value="cuda" disabled={!voice?.cuda_available}>{t("set.optCuda")}</option>
                <option value="cpu">{t("set.optCpu")}</option>
              </select>
            </label>
            <label>
              {t("set.transcriptionLang")}
              <select value={cfg.language} onChange={(e) => setCfg({ ...cfg, language: e.target.value })}>
                {VOICE_LANGUAGES.map((k) => <option key={k} value={k}>{voiceLangLabel(k)}</option>)}
              </select>
            </label>
            <p className="hint">{t("set.commandsLangs")}</p>
          </div>

          <div className="panel">
            <h3>{t("set.wakeWord")}</h3>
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
                    <option value="__custom">{t("set.customWord")}</option>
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
                  <input className="chip-input" autoFocus value={newWord} onChange={(e) => setNewWord(e.target.value)} placeholder={t("set.typeWord")} />
                  <button className="chip add" type="submit" aria-label={t("set.use")}><Check size={14} /></button>
                </form>
              )}
            </div>
            <p className="hint">
              {voice?.whisper_variant === "cuda"
                ? t("set.wakeCuda")
                : t("set.wakeCpu")}
              {t("set.wakeDebug")}
              <br />{t("set.heard")} <b className="heard">{heard || t("set.nothingYet")}</b>
            </p>
            <label className="check">
              <input type="checkbox" checked={cfg.show_on_wake} onChange={(e) => setCfg({ ...cfg, show_on_wake: e.target.checked })} />
              {t("set.showCard")}
            </label>
            <label className="field">
              <span>{t("set.cardTime")} <b>{(cfg.card_hold_secs ?? 1).toFixed(1)} s</b></span>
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
            {t("set.tuyaHelp1")} <a href="https://platform.tuya.com" target="_blank">platform.tuya.com <ExternalLink size={12} /></a> {t("set.tuyaHelp2")}{" "}
            <b>Devices → Link App Account</b> {t("set.tuyaHelp3")}
          </p>
          <label>Access ID / Client ID<input value={cfg.tuya.access_id} onChange={(e) => setTuya("access_id", e.target.value.trim())} /></label>
          <label>Access Secret<input type="password" value={cfg.tuya.access_secret} onChange={(e) => setTuya("access_secret", e.target.value.trim())} /></label>
          <label>
            {t("set.dataCenter")}
            <select value={cfg.tuya.region} onChange={(e) => setTuya("region", e.target.value)}>
              {REGIONS.map((k) => <option key={k} value={k}>{regionLabel(k)}</option>)}
            </select>
          </label>
        </div>
        <div className="panel">
          <h3>LG ThinQ</h3>
          <p className="hint">
            {t("set.lgHelp1")} <b>LG ThinQ</b>{t("set.lgHelp2")}{" "}
            <a href="https://connect-pat.lgthinq.com" target="_blank">connect-pat.lgthinq.com <ExternalLink size={12} /></a> {t("set.lgHelp3")}{" "}
            <b>Create new token</b>{t("set.lgHelp4")}
          </p>
          <label>{t("set.lgToken")}<input type="password" value={cfg.lg.token} onChange={(e) => setCfg({ ...cfg, lg: { ...cfg.lg, token: e.target.value.trim() } })} /></label>
          <label>
            {t("set.lgCountry")}
            <select value={cfg.lg.country || "BR"} onChange={(e) => setCfg({ ...cfg, lg: { ...cfg.lg, country: e.target.value } })}>
              {LG_COUNTRIES.map((k) => <option key={k} value={k}>{countryName(k)}</option>)}
            </select>
          </label>
        </div>
        </>
      )}

      {tab === "general" && (
        <>
        <InfoSettings cfg={cfg} setCfg={setCfg} />
        <div className="panel">
          <h3>{t("set.appLanguage")}</h3>
          <select value={pref} onChange={(e) => { setPref(e.target.value); setPreference(e.target.value); }}>
            <option value="system">{t("set.systemLang", { lang: LANGUAGES.find((l) => l.code === systemLang())?.name ?? "English" })}</option>
            {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
          </select>
          <p className="hint">{t("set.appLanguageHint")}</p>
        </div>
        <div className="panel">
          <h3>{t("set.performance")}</h3>
          {guided && <p>{t("set.perfGuided")}</p>}
          <ModeSwitch />
          <p className="hint"><b>{t("mode.power")}:</b> {t("set.powerHint")}</p>
          <p className="hint"><b>{t("mode.economy")}:</b> {t("set.economyHint")}</p>
          <label>{t("set.releaseAfter")}
            <select value={cfg.idle_minutes} onChange={(e) => {
              const v = Number(e.target.value);
              setCfg({ ...cfg, idle_minutes: v });
              invoke("set_idle_minutes", { minutes: v }).catch(() => {});
            }}>
              {[5, 15, 30, 60, 120].map((m) => <option key={m} value={m}>{m < 60 ? t("set.minutesIdle", { n: m }) : m === 60 ? t("set.hourIdle") : t("set.hoursIdle", { n: m / 60 })}</option>)}
            </select>
          </label>
          <p className="hint">{t("set.orbHint")}</p>
        </div>
        <div className="panel">
          <h3>{t("set.hotkeyTitle")}</h3>
          <label>
            {t("set.hotkey")}
            <button className={`hotkey ${recording ? "rec" : ""}`} onClick={() => setRecording(true)} onBlur={() => setRecording(false)}
              onKeyDown={(e) => {
                if (!recording) return;
                e.preventDefault();
                if (e.key === "Escape") return setRecording(false);
                const acc = toAccelerator(e);
                if (acc) { setCfg({ ...cfg, hotkey: acc }); setRecording(false); }
              }}>
              <Keyboard size={16} /> {recording ? t("set.pressCombo") : pretty(cfg.hotkey) || t("set.none")}
            </button>
          </label>
          <label className="check">
            <input type="checkbox" checked={cfg.autostart} onChange={(e) => setCfg({ ...cfg, autostart: e.target.checked })} />
            <Power size={15} /> {t("set.autostart")}
          </label>
          <label className="check">
            <input type="checkbox" checked={cfg.start_minimized} onChange={(e) => setCfg({ ...cfg, start_minimized: e.target.checked })} />
            {t("set.startMin")}
          </label>
          <UpdateSettings cfg={cfg} setCfg={setCfg} />
        </div>
        </>
      )}

      <div className="actions">
        {msg && <span className={msg.ok ? "ok" : "err"}>{msg.ok && <Check size={16} />} {msg.text}</span>}
        {guided && step > 0 && <button className="btn" disabled={saving} onClick={() => setTab(steps[step - 1])}>{t("common.back")}</button>}
        {guided && (tab === "ai" || tab === "speech") && <button className="btn ghost" onClick={() => setTab(steps[step + 1])}>{t("set.skipStep")}</button>}
        {guided && step < steps.length - 1
          ? <button className="btn primary" onClick={() => setTab(steps[step + 1])}>{t("common.continue")}</button>
          : <button className="btn primary" disabled={saving} onClick={save}>{guided ? t("set.saveFinish") : t("common.save")}</button>}
      </div>
    </section>
  );
}
