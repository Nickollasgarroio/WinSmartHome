import { useEffect, useState } from "react";
import {
  Activity, ArrowDown, ArrowUp, Bell, Clock, Hourglass, Lightbulb, LocateFixed, MapPin, MessageSquare, Monitor, Pencil, Play, Plus, Sparkles, Sunset,
  TerminalSquare, Trash2, Volume2, Workflow, X,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { Device } from "../lib/api";
import { pcOpen } from "../lib/pc";
import { t } from "../lib/i18n";
import { log } from "../lib/logger";
import {
  listScenes, loadLocation, loadRoutines, newId, onRoutines, PcStepAction, Routine, runRoutine, saveLocation, saveRoutines, Scene, Step, sunTimes, Trigger,
} from "../lib/routines";

const DAYS = [0, 1, 2, 3, 4, 5, 6];
const dayName = (d: number) => new Date(2024, 0, 7 + d).toLocaleDateString(undefined, { weekday: "short" });
const PC_ACTIONS: PcStepAction[] = ["play_pause", "next", "previous", "volume_set", "volume_up", "volume_down", "mute", "silent", "lock", "open"];
const TRIGGER_TYPES = ["phrase", "time", "sun", "sensor"] as const;
const STEP_TYPES = ["device", "command", "wait", "scene", "pc", "say", "notify"] as const;

const TRIGGER_ICON: Record<Trigger["type"], typeof Clock> = { phrase: MessageSquare, time: Clock, sun: Sunset, sensor: Activity };
const STEP_ICON: Record<Step["type"], typeof Clock> = {
  device: Lightbulb, command: TerminalSquare, wait: Hourglass, scene: Sparkles, pc: Monitor, say: Volume2, notify: Bell,
};

function newTrigger(type: Trigger["type"]): Trigger {
  if (type === "phrase") return { type, phrase: "" };
  if (type === "time") return { type, time: "07:00", days: [] };
  if (type === "sun") return { type, event: "sunset", offset: 0, days: [] };
  return { type, deviceId: "", code: "", op: "eq", value: "true" };
}

function newStep(type: Step["type"]): Step {
  if (type === "device") return { type, deviceIds: [], action: "on" };
  if (type === "wait") return { type, seconds: 60 };
  if (type === "scene") return { type, home: "", scene: "", name: "" };
  if (type === "pc") return { type, action: "play_pause" };
  return { type, text: "" } as Step;
}

const days = (d: number[]) => (d.length && d.length < 7 ? d.map(dayName).join(", ") : t("routines.everyDay"));
const fmtWait = (s: number) => (s % 60 === 0 ? `${s / 60} min` : `${s} s`);

function triggerSummary(tr: Trigger, devices: Device[]): string {
  if (tr.type === "phrase") return tr.phrase ? `"${tr.phrase}"` : "";
  if (tr.type === "time") return `${tr.time} · ${days(tr.days)}`;
  if (tr.type === "sun") return `${t(`routines.${tr.event}`)}${tr.offset ? ` ${tr.offset > 0 ? "+" : ""}${tr.offset} min` : ""} · ${days(tr.days)}`;
  const d = devices.find((x) => x.id === tr.deviceId);
  return d ? `${d.name}: ${tr.code} ${tr.op === "eq" ? "=" : tr.op === "gt" ? ">" : "<"} ${tr.value}` : "";
}

function stepSummary(s: Step, devices: Device[]): string {
  switch (s.type) {
    case "device": {
      const names = devices.filter((d) => s.deviceIds.includes(d.id)).map((d) => d.name).join(", ");
      const v = s.action === "brightness" ? ` ${s.value ?? 100}%` : s.action === "temperature" ? ` ${s.value ?? 22} °C` : "";
      return names ? `${t(`routines.act.${s.action}`)}${v}: ${names}` : "";
    }
    case "wait": return fmtWait(s.seconds);
    case "scene": return s.name;
    case "pc": return `${t(`routines.pc.${s.action}`)}${s.action === "volume_set" ? ` ${s.value ?? 30}%` : s.action === "open" && s.app ? `: ${s.app}` : ""}`;
    default: return s.text ? `"${s.text}"` : "";
  }
}

function Days({ value, onChange }: { value: number[]; onChange: (d: number[]) => void }) {
  return (
    <div className="rt-days" role="group" aria-label={t("routines.days")}>
      {DAYS.map((d) => (
        <button key={d} type="button" aria-pressed={value.includes(d)} onClick={() => onChange(value.includes(d) ? value.filter((x) => x !== d) : [...value, d].sort())}>{dayName(d)}</button>
      ))}
      {!value.length && <small>{t("routines.everyDay")}</small>}
    </div>
  );
}

function TriggerEditor({ tr, devices, onChange }: { tr: Trigger; devices: Device[]; onChange: (t: Trigger) => void }) {
  if (tr.type === "phrase")
    return <input className="rt-input" placeholder={t("routines.phrasePh")} value={tr.phrase} onChange={(e) => onChange({ ...tr, phrase: e.target.value })} />;
  if (tr.type === "time")
    return (
      <div className="rt-row">
        <input className="rt-input rt-time" type="time" value={tr.time} onChange={(e) => onChange({ ...tr, time: e.target.value })} />
        <Days value={tr.days} onChange={(d) => onChange({ ...tr, days: d })} />
      </div>
    );
  if (tr.type === "sun")
    return (
      <>
        <div className="rt-row">
          <div className="rt-seg">
            {(["sunrise", "sunset"] as const).map((ev) => (
              <button key={ev} type="button" aria-pressed={tr.event === ev} onClick={() => onChange({ ...tr, event: ev })}>{t(`routines.${ev}`)}</button>
            ))}
          </div>
          <label className="rt-unit">
            <span>{t("routines.offset")}</span>
            <input className="rt-input rt-num" type="number" value={tr.offset} onChange={(e) => onChange({ ...tr, offset: +e.target.value || 0 })} />
          </label>
        </div>
        <Days value={tr.days} onChange={(d) => onChange({ ...tr, days: d })} />
      </>
    );
  const dev = devices.find((d) => d.id === tr.deviceId);
  return (
    <div className="rt-row">
      <select className="rt-input" value={tr.deviceId} onChange={(e) => onChange({ ...tr, deviceId: e.target.value, code: "" })}>
        <option value="">{t("routines.pickDevice")}</option>
        {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select>
      <select className="rt-input" value={tr.code} onChange={(e) => onChange({ ...tr, code: e.target.value })}>
        <option value="">{t("routines.pickState")}</option>
        {dev?.status.map((s) => <option key={s.code} value={s.code}>{s.code} ({String(s.value)})</option>)}
      </select>
      <select className="rt-input rt-num" value={tr.op} onChange={(e) => onChange({ ...tr, op: e.target.value as "eq" | "gt" | "lt" })} aria-label={t("routines.value")}>
        <option value="eq">=</option>
        <option value="gt">&gt;</option>
        <option value="lt">&lt;</option>
      </select>
      <input className="rt-input rt-num" value={tr.value} onChange={(e) => onChange({ ...tr, value: e.target.value })} aria-label={t("routines.value")} />
    </div>
  );
}

function StepEditor({ s, devices, scenes, onChange }: { s: Step; devices: Device[]; scenes: Scene[]; onChange: (s: Step) => void }) {
  switch (s.type) {
    case "device":
      return (
        <>
          <div className="rt-chips">
            {devices.map((d) => (
              <button key={d.id} type="button" aria-pressed={s.deviceIds.includes(d.id)}
                onClick={() => onChange({ ...s, deviceIds: s.deviceIds.includes(d.id) ? s.deviceIds.filter((x) => x !== d.id) : [...s.deviceIds, d.id] })}>{d.name}</button>
            ))}
            {!devices.length && <small className="rt-muted">{t("routines.noDevices")}</small>}
          </div>
          <div className="rt-row">
            <div className="rt-seg">
              {(["on", "off", "brightness", "temperature"] as const).map((a) => (
                <button key={a} type="button" aria-pressed={s.action === a} onClick={() => onChange({ ...s, action: a })}>{t(`routines.act.${a}`)}</button>
              ))}
            </div>
            {(s.action === "brightness" || s.action === "temperature") && (
              <input className="rt-input rt-num" type="number" value={s.value ?? (s.action === "brightness" ? 100 : 22)} onChange={(e) => onChange({ ...s, value: +e.target.value })} aria-label={t("routines.value")} />
            )}
          </div>
        </>
      );
    case "command":
      return <input className="rt-input" placeholder={t("routines.commandPh")} value={s.text} onChange={(e) => onChange({ ...s, text: e.target.value })} />;
    case "wait": {
      const minutes = s.seconds % 60 === 0 && s.seconds >= 60;
      const n = minutes ? s.seconds / 60 : s.seconds;
      return (
        <div className="rt-row">
          <input className="rt-input rt-num" type="number" min={1} value={n} aria-label={t("routines.value")}
            onChange={(e) => onChange({ ...s, seconds: Math.max(1, Math.round(+e.target.value || 1)) * (minutes ? 60 : 1) })} />
          <div className="rt-seg">
            <button type="button" aria-pressed={!minutes} onClick={() => onChange({ ...s, seconds: n })}>{t("routines.seconds")}</button>
            <button type="button" aria-pressed={minutes} onClick={() => onChange({ ...s, seconds: n * 60 })}>{t("routines.minutes")}</button>
          </div>
        </div>
      );
    }
    case "scene":
      return (
        <select className="rt-input" value={s.scene} onChange={(e) => { const sc = scenes.find((x) => x.id === e.target.value); if (sc) onChange({ ...s, scene: sc.id, home: sc.home, name: sc.name }); }}>
          <option value="">{scenes.length ? t("routines.pickScene") : t("routines.noScenes")}</option>
          {scenes.map((sc) => <option key={sc.id} value={sc.id}>{sc.name}</option>)}
          {s.scene && !scenes.some((x) => x.id === s.scene) && <option value={s.scene}>{s.name}</option>}
        </select>
      );
    case "pc":
      return (
        <div className="rt-row">
          <select className="rt-input" value={s.action} onChange={(e) => onChange({ ...s, action: e.target.value as PcStepAction })}>
            {PC_ACTIONS.map((a) => <option key={a} value={a}>{t(`routines.pc.${a}`)}</option>)}
          </select>
          {s.action === "volume_set" && <input className="rt-input rt-num" type="number" min={0} max={100} value={s.value ?? 30} onChange={(e) => onChange({ ...s, value: +e.target.value })} aria-label={t("routines.value")} />}
          {s.action === "open" && <input className="rt-input" placeholder={t("routines.appPh")} value={s.app ?? ""} onChange={(e) => onChange({ ...s, app: e.target.value })} />}
        </div>
      );
    case "say":
      return <input className="rt-input" placeholder={t("routines.sayPh")} value={s.text} onChange={(e) => onChange({ ...s, text: e.target.value })} />;
    case "notify":
      return <input className="rt-input" placeholder={t("routines.notifyPh")} value={s.text} onChange={(e) => onChange({ ...s, text: e.target.value })} />;
  }
}

/** Botão "+ Adicionar" que abre a lista de tipos com ícone. */
function AddMenu<T extends string>({ label, types, icon, name, onPick }: { label: string; types: readonly T[]; icon: (t: T) => typeof Clock; name: (t: T) => string; onPick: (t: T) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rt-add">
      <button type="button" className="rt-add-btn" aria-expanded={open} onClick={() => setOpen(!open)}><Plus size={15} /> {label}</button>
      {open && (
        <div className="rt-add-menu">
          {types.map((k) => {
            const Icon = icon(k);
            return <button key={k} type="button" onClick={() => { onPick(k); setOpen(false); }}><Icon size={16} /> {name(k)}</button>;
          })}
        </div>
      )}
    </div>
  );
}

function Editor({ initial, devices, onSave, onCancel }: { initial: Routine; devices: Device[]; onSave: (r: Routine) => void; onCancel: () => void }) {
  const [r, setR] = useState(initial);
  const [scenes, setScenes] = useState<Scene[]>([]);
  useEffect(() => {
    listScenes().then(setScenes).catch((e) => log("warn", "routines", `Could not load Smart Life scenes: ${e}`));
  }, []);
  const setTrigger = (i: number, tr: Trigger) => setR({ ...r, triggers: r.triggers.map((x, j) => (j === i ? tr : x)) });
  const setStep = (i: number, s: Step) => setR({ ...r, steps: r.steps.map((x, j) => (j === i ? s : x)) });
  const move = (i: number, d: number) => {
    const steps = [...r.steps];
    const [s] = steps.splice(i, 1);
    steps.splice(i + d, 0, s);
    setR({ ...r, steps });
  };
  const valid = r.name.trim() && r.steps.length;

  return (
    <div className="modal-bg">
      <div className="modal rt-editor" role="dialog" aria-modal="true" aria-labelledby="routine-title">
        <header className="rt-editor-head">
          <span className="rt-tile"><Workflow size={18} /></span>
          <h3 id="routine-title">{initial.name ? t("routines.edit") : t("routines.new")}</h3>
          <button className="icon-btn" aria-label={t("common.cancel")} onClick={onCancel}><X size={18} /></button>
        </header>

        <div className="rt-editor-body">
          <label className="rt-field">
            <span>{t("routines.name")}</span>
            <input className="rt-input" autoFocus placeholder={t("routines.namePh")} value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} />
          </label>

          <section className="rt-section">
            <h4>{t("routines.when")}</h4>
            {!r.triggers.length && <p className="rt-muted">{t("routines.manualOnly")}</p>}
            {r.triggers.map((tr, i) => {
              const Icon = TRIGGER_ICON[tr.type];
              return (
                <div key={i} className="rt-item">
                  <div className="rt-item-head">
                    <span className="rt-icon"><Icon size={15} /></span>
                    <b>{t(`routines.trigger.${tr.type}`)}</b>
                    <button className="icon-btn" aria-label={t("routines.remove")} onClick={() => setR({ ...r, triggers: r.triggers.filter((_, j) => j !== i) })}><Trash2 size={14} /></button>
                  </div>
                  <TriggerEditor tr={tr} devices={devices} onChange={(x) => setTrigger(i, x)} />
                </div>
              );
            })}
            <AddMenu label={t("routines.addTrigger")} types={TRIGGER_TYPES} icon={(k) => TRIGGER_ICON[k]} name={(k) => t(`routines.trigger.${k}`)}
              onPick={(k) => setR({ ...r, triggers: [...r.triggers, newTrigger(k)] })} />
          </section>

          <section className="rt-section">
            <h4>{t("routines.then")}</h4>
            {r.steps.map((s, i) => {
              const Icon = STEP_ICON[s.type];
              const sum = stepSummary(s, devices);
              return (
                <div key={i} className="rt-item">
                  <div className="rt-item-head">
                    <span className="rt-icon"><Icon size={15} /></span>
                    <div className="rt-item-title">
                      <b>{i + 1}. {t(`routines.step.${s.type}`)}</b>
                      {sum && <small>{sum}</small>}
                    </div>
                    <div className="rt-item-tools">
                      <button className="icon-btn" disabled={i === 0} aria-label={t("routines.up")} onClick={() => move(i, -1)}><ArrowUp size={14} /></button>
                      <button className="icon-btn" disabled={i === r.steps.length - 1} aria-label={t("routines.down")} onClick={() => move(i, 1)}><ArrowDown size={14} /></button>
                      <button className="icon-btn" aria-label={t("routines.remove")} onClick={() => setR({ ...r, steps: r.steps.filter((_, j) => j !== i) })}><Trash2 size={14} /></button>
                    </div>
                  </div>
                  <StepEditor s={s} devices={devices} scenes={scenes} onChange={(x) => setStep(i, x)} />
                </div>
              );
            })}
            <AddMenu label={t("routines.addStep")} types={STEP_TYPES} icon={(k) => STEP_ICON[k]} name={(k) => t(`routines.step.${k}`)}
              onPick={(k) => setR({ ...r, steps: [...r.steps, newStep(k)] })} />
          </section>
        </div>

        <footer className="rt-editor-foot">
          <button className="btn ghost" onClick={onCancel}>{t("common.cancel")}</button>
          <button className="btn primary" disabled={!valid} onClick={() => onSave({ ...r, name: r.name.trim() })}>{t("routines.save")}</button>
        </footer>
      </div>
    </div>
  );
}

export function Routines({ devices }: { devices: Device[] }) {
  const [list, setList] = useState<Routine[]>(loadRoutines);
  const [editing, setEditing] = useState<Routine | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [loc, setLoc] = useState(loadLocation);
  const [lat, setLat] = useState(loc ? String(loc.lat) : "");
  const [lon, setLon] = useState(loc ? String(loc.lon) : "");
  const [manual, setManual] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  useEffect(() => onRoutines(setList), []);

  const save = (r: Routine) => {
    const exists = list.some((x) => x.id === r.id);
    saveRoutines(exists ? list.map((x) => (x.id === r.id ? r : x)) : [...list, r]);
    setEditing(null);
  };
  const run = async (r: Routine) => {
    setMsg(t("routines.running", { name: r.name }));
    const res = await runRoutine(r, "manual");
    setMsg(res.ok ? t("routines.ran", { name: r.name }) : t("routines.ranErrors", { name: r.name, error: res.errors[0] ?? "" }));
  };
  // O clique no botão é o consentimento; o Windows ainda aplica a própria permissão de localização
  const locate = async () => {
    setLocating(true);
    setLocError(null);
    try {
      const [la, lo] = await invoke<[number, number]>("geo_locate");
      const v = { lat: la, lon: lo };
      saveLocation(v);
      setLoc(v);
      setLat(String(la));
      setLon(String(lo));
    } catch (e) {
      setLocError(String(e));
    } finally {
      setLocating(false);
    }
  };
  const storeLoc = () => {
    const la = parseFloat(lat.replace(",", "."));
    const lo = parseFloat(lon.replace(",", "."));
    const v = Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180 ? { lat: la, lon: lo } : null;
    saveLocation(v);
    setLoc(v);
  };
  const sun = loc ? sunTimes(new Date(), loc) : null;
  const fmt = (d: Date | null) => (d ? d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : "--");

  return (
    <div className="page routines">
      <div className="rt-top">
        <p className="hint">{t("routines.intro")}</p>
        <button className="btn primary" onClick={() => setEditing({ id: newId(), name: "", enabled: true, triggers: [], steps: [] })}><Plus size={15} /> {t("routines.new")}</button>
      </div>
      {msg && <div className="pair-status" role="status">{msg}</div>}

      {!list.length && <p className="empty">{t("routines.empty")}</p>}
      <div className="rt-list">
        {list.map((r) => (
          <article key={r.id} className={`rt-card ${r.enabled ? "" : "off"}`}>
            <span className="rt-tile"><Workflow size={18} /></span>
            <div className="rt-card-main">
              <b>{r.name}</b>
              <div className="rt-tags">
                {r.triggers.length ? r.triggers.map((tr, i) => {
                  const Icon = TRIGGER_ICON[tr.type];
                  return <span key={i} className="rt-tag"><Icon size={12} /> {triggerSummary(tr, devices) || t(`routines.trigger.${tr.type}`)}</span>;
                }) : <span className="rt-tag muted">{t("routines.manualOnly")}</span>}
              </div>
              <small>
                {t("routines.stepsCount", { n: r.steps.length })}
                {r.lastRun ? ` · ${t("routines.lastRun", { when: new Date(r.lastRun).toLocaleString() })}` : ""}
              </small>
            </div>
            <label className="rt-switch" title={t("routines.enabled")}>
              <input type="checkbox" role="switch" checked={r.enabled} aria-label={t("routines.enabled")}
                onChange={(e) => saveRoutines(list.map((x) => (x.id === r.id ? { ...x, enabled: e.target.checked } : x)))} />
              <i />
            </label>
            <div className="rt-card-tools">
              <button className="icon-btn" aria-label={t("routines.runNow")} title={t("routines.runNow")} onClick={() => run(r)}><Play size={16} /></button>
              <button className="icon-btn" aria-label={t("routines.edit")} title={t("routines.edit")} onClick={() => setEditing(r)}><Pencil size={16} /></button>
              <button className="icon-btn" aria-label={t("routines.remove")} title={t("routines.remove")} onClick={() => saveRoutines(list.filter((x) => x.id !== r.id))}><Trash2 size={16} /></button>
            </div>
          </article>
        ))}
      </div>

      <section className="rt-location">
        <h4><MapPin size={15} /> {t("routines.location")}</h4>
        <p className="hint">{t("routines.locationConsent")}</p>
        <div className="rt-row">
          <button className="btn primary" disabled={locating} onClick={locate}><LocateFixed size={15} /> {locating ? t("routines.locating") : t("routines.useMyLocation")}</button>
          <button className="btn ghost" onClick={() => setManual(!manual)}>{t("routines.enterManually")}</button>
        </div>
        {locError && (
          <div className="rt-row">
            <span className="alert" role="alert">{locError}</span>
            <button className="btn ghost" onClick={() => pcOpen("ms-settings:privacy-location").catch(() => {})}>{t("routines.openLocationSettings")}</button>
          </div>
        )}
        {manual && (
          <div className="rt-row">
            <input className="rt-input rt-coord" placeholder={t("routines.lat")} value={lat} onChange={(e) => setLat(e.target.value)} aria-label={t("routines.lat")} />
            <input className="rt-input rt-coord" placeholder={t("routines.lon")} value={lon} onChange={(e) => setLon(e.target.value)} aria-label={t("routines.lon")} />
            <button className="btn ghost" onClick={storeLoc}>{t("routines.save")}</button>
          </div>
        )}
        {loc && sun && <small className="rt-muted">{t("routines.locationSet", { lat: loc.lat, lon: loc.lon })} · {t("routines.todaySun", { sunrise: fmt(sun.sunrise), sunset: fmt(sun.sunset) })}</small>}
      </section>

      {editing && <Editor initial={editing} devices={devices} onSave={save} onCancel={() => setEditing(null)} />}
    </div>
  );
}
