import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, LocateFixed, MapPin, Pencil, Play, Plus, Trash2, X } from "lucide-react";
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

function newTrigger(type: Trigger["type"]): Trigger {
  if (type === "phrase") return { type, phrase: "" };
  if (type === "time") return { type, time: "07:00", days: [] };
  if (type === "sun") return { type, event: "sunset", offset: 0, days: [] };
  return { type, deviceId: "", code: "", op: "eq", value: "true" };
}

function newStep(type: Step["type"]): Step {
  if (type === "device") return { type, deviceIds: [], action: "on" };
  if (type === "command") return { type, text: "" };
  if (type === "wait") return { type, seconds: 60 };
  if (type === "scene") return { type, home: "", scene: "", name: "" };
  if (type === "pc") return { type, action: "play_pause" };
  return { type, text: "" } as Step;
}

function Days({ days, onChange }: { days: number[]; onChange: (d: number[]) => void }) {
  return (
    <div className="routine-days" role="group" aria-label={t("routines.days")}>
      {DAYS.map((d) => (
        <button key={d} type="button" aria-pressed={days.includes(d)} onClick={() => onChange(days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort())}>{dayName(d)}</button>
      ))}
      <small>{days.length ? "" : t("routines.everyDay")}</small>
    </div>
  );
}

function TriggerEditor({ tr, devices, onChange }: { tr: Trigger; devices: Device[]; onChange: (t: Trigger) => void }) {
  if (tr.type === "phrase")
    return <input className="input" placeholder={t("routines.phrasePh")} value={tr.phrase} onChange={(e) => onChange({ ...tr, phrase: e.target.value })} />;
  if (tr.type === "time")
    return (
      <>
        <input className="input" type="time" value={tr.time} onChange={(e) => onChange({ ...tr, time: e.target.value })} />
        <Days days={tr.days} onChange={(days) => onChange({ ...tr, days })} />
      </>
    );
  if (tr.type === "sun")
    return (
      <>
        <div className="routine-inline">
          <select className="input" value={tr.event} onChange={(e) => onChange({ ...tr, event: e.target.value as "sunrise" | "sunset" })}>
            <option value="sunrise">{t("routines.sunrise")}</option>
            <option value="sunset">{t("routines.sunset")}</option>
          </select>
          <label>{t("routines.offset")} <input className="input small" type="number" value={tr.offset} onChange={(e) => onChange({ ...tr, offset: +e.target.value || 0 })} /></label>
        </div>
        <Days days={tr.days} onChange={(days) => onChange({ ...tr, days })} />
      </>
    );
  const dev = devices.find((d) => d.id === tr.deviceId);
  return (
    <div className="routine-inline">
      <select className="input" value={tr.deviceId} onChange={(e) => onChange({ ...tr, deviceId: e.target.value, code: "" })}>
        <option value="">{t("routines.pickDevice")}</option>
        {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select>
      <select className="input" value={tr.code} onChange={(e) => onChange({ ...tr, code: e.target.value })}>
        <option value="">{t("routines.pickState")}</option>
        {dev?.status.map((s) => <option key={s.code} value={s.code}>{s.code} ({String(s.value)})</option>)}
      </select>
      <select className="input small" value={tr.op} onChange={(e) => onChange({ ...tr, op: e.target.value as "eq" | "gt" | "lt" })}>
        <option value="eq">=</option>
        <option value="gt">&gt;</option>
        <option value="lt">&lt;</option>
      </select>
      <input className="input small" value={tr.value} onChange={(e) => onChange({ ...tr, value: e.target.value })} aria-label={t("routines.value")} />
    </div>
  );
}

function StepEditor({ s, devices, scenes, onChange }: { s: Step; devices: Device[]; scenes: Scene[]; onChange: (s: Step) => void }) {
  switch (s.type) {
    case "device":
      return (
        <>
          <div className="routine-chips">
            {devices.map((d) => (
              <button key={d.id} type="button" className="chip" aria-pressed={s.deviceIds.includes(d.id)}
                onClick={() => onChange({ ...s, deviceIds: s.deviceIds.includes(d.id) ? s.deviceIds.filter((x) => x !== d.id) : [...s.deviceIds, d.id] })}>{d.name}</button>
            ))}
            {!devices.length && <small>{t("routines.noDevices")}</small>}
          </div>
          <div className="routine-inline">
            <select className="input" value={s.action} onChange={(e) => onChange({ ...s, action: e.target.value as typeof s.action })}>
              {(["on", "off", "brightness", "temperature"] as const).map((a) => <option key={a} value={a}>{t(`routines.act.${a}`)}</option>)}
            </select>
            {(s.action === "brightness" || s.action === "temperature") && (
              <input className="input small" type="number" value={s.value ?? (s.action === "brightness" ? 100 : 22)} onChange={(e) => onChange({ ...s, value: +e.target.value })}
                aria-label={t("routines.value")} />
            )}
          </div>
        </>
      );
    case "command":
      return <input className="input" placeholder={t("routines.commandPh")} value={s.text} onChange={(e) => onChange({ ...s, text: e.target.value })} />;
    case "wait":
      return (
        <label className="routine-inline">{t("routines.seconds")}
          <input className="input small" type="number" min={1} value={s.seconds} onChange={(e) => onChange({ ...s, seconds: Math.max(1, +e.target.value || 1) })} />
        </label>
      );
    case "scene":
      return (
        <select className="input" value={s.scene} onChange={(e) => { const sc = scenes.find((x) => x.id === e.target.value); if (sc) onChange({ ...s, scene: sc.id, home: sc.home, name: sc.name }); }}>
          <option value="">{scenes.length ? t("routines.pickScene") : t("routines.noScenes")}</option>
          {scenes.map((sc) => <option key={sc.id} value={sc.id}>{sc.name}</option>)}
          {s.scene && !scenes.some((x) => x.id === s.scene) && <option value={s.scene}>{s.name}</option>}
        </select>
      );
    case "pc":
      return (
        <div className="routine-inline">
          <select className="input" value={s.action} onChange={(e) => onChange({ ...s, action: e.target.value as PcStepAction })}>
            {PC_ACTIONS.map((a) => <option key={a} value={a}>{t(`routines.pc.${a}`)}</option>)}
          </select>
          {s.action === "volume_set" && <input className="input small" type="number" min={0} max={100} value={s.value ?? 30} onChange={(e) => onChange({ ...s, value: +e.target.value })} aria-label={t("routines.value")} />}
          {s.action === "open" && <input className="input" placeholder={t("routines.appPh")} value={s.app ?? ""} onChange={(e) => onChange({ ...s, app: e.target.value })} />}
        </div>
      );
    case "notify":
      return <input className="input" placeholder={t("routines.notifyPh")} value={s.text} onChange={(e) => onChange({ ...s, text: e.target.value })} />;
    case "say":
      return <input className="input" placeholder={t("routines.sayPh")} value={s.text} onChange={(e) => onChange({ ...s, text: e.target.value })} />;
  }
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
      <div className="modal routine-editor" role="dialog" aria-modal="true" aria-labelledby="routine-title">
        <div className="routine-head">
          <h3 id="routine-title">{initial.name ? t("routines.edit") : t("routines.new")}</h3>
          <button className="icon-btn" aria-label={t("common.cancel")} onClick={onCancel}><X size={18} /></button>
        </div>
        <input className="input" autoFocus placeholder={t("routines.namePh")} value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} />

        <h4>{t("routines.when")}</h4>
        {r.triggers.map((tr, i) => (
          <div key={i} className="routine-block">
            <div className="routine-block-head">
              <b>{t(`routines.trigger.${tr.type}`)}</b>
              <button className="icon-btn" aria-label={t("routines.remove")} onClick={() => setR({ ...r, triggers: r.triggers.filter((_, j) => j !== i) })}><Trash2 size={14} /></button>
            </div>
            <TriggerEditor tr={tr} devices={devices} onChange={(x) => setTrigger(i, x)} />
          </div>
        ))}
        <div className="routine-chips">
          {(["phrase", "time", "sun", "sensor"] as const).map((k) => (
            <button key={k} className="chip" onClick={() => setR({ ...r, triggers: [...r.triggers, newTrigger(k)] })}><Plus size={13} /> {t(`routines.trigger.${k}`)}</button>
          ))}
        </div>
        {!r.triggers.length && <p className="hint">{t("routines.manualOnly")}</p>}

        <h4>{t("routines.then")}</h4>
        {r.steps.map((s, i) => (
          <div key={i} className="routine-block">
            <div className="routine-block-head">
              <b>{i + 1}. {t(`routines.step.${s.type}`)}</b>
              <span>
                <button className="icon-btn" disabled={i === 0} aria-label={t("routines.up")} onClick={() => move(i, -1)}><ArrowUp size={14} /></button>
                <button className="icon-btn" disabled={i === r.steps.length - 1} aria-label={t("routines.down")} onClick={() => move(i, 1)}><ArrowDown size={14} /></button>
                <button className="icon-btn" aria-label={t("routines.remove")} onClick={() => setR({ ...r, steps: r.steps.filter((_, j) => j !== i) })}><Trash2 size={14} /></button>
              </span>
            </div>
            <StepEditor s={s} devices={devices} scenes={scenes} onChange={(x) => setStep(i, x)} />
          </div>
        ))}
        <div className="routine-chips">
          {(["device", "command", "wait", "scene", "pc", "say", "notify"] as const).map((k) => (
            <button key={k} className="chip" onClick={() => setR({ ...r, steps: [...r.steps, newStep(k)] })}><Plus size={13} /> {t(`routines.step.${k}`)}</button>
          ))}
        </div>

        <div className="chips routine-actions">
          <button className="btn ghost" onClick={onCancel}>{t("common.cancel")}</button>
          <button className="btn" disabled={!valid} onClick={() => onSave({ ...r, name: r.name.trim() })}>{t("routines.save")}</button>
        </div>
      </div>
    </div>
  );
}

function triggerSummary(tr: Trigger, devices: Device[]): string {
  if (tr.type === "phrase") return `"${tr.phrase}"`;
  const days = (d: number[]) => (d.length ? d.map(dayName).join(", ") : t("routines.everyDay"));
  if (tr.type === "time") return `${tr.time} · ${days(tr.days)}`;
  if (tr.type === "sun") return `${t(`routines.${tr.event}`)}${tr.offset ? ` ${tr.offset > 0 ? "+" : ""}${tr.offset} min` : ""} · ${days(tr.days)}`;
  const d = devices.find((x) => x.id === tr.deviceId);
  return `${d?.name ?? "?"}: ${tr.code} ${tr.op === "eq" ? "=" : tr.op === "gt" ? ">" : "<"} ${tr.value}`;
}

export function Routines({ devices }: { devices: Device[] }) {
  const [list, setList] = useState<Routine[]>(loadRoutines);
  const [editing, setEditing] = useState<Routine | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [loc, setLoc] = useState(loadLocation);
  const [lat, setLat] = useState(loc ? String(loc.lat) : "");
  const [lon, setLon] = useState(loc ? String(loc.lon) : "");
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
  const [manual, setManual] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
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
      <div className="routines-top">
        <p className="hint">{t("routines.intro")}</p>
        <button className="btn" onClick={() => setEditing({ id: newId(), name: "", enabled: true, triggers: [], steps: [] })}><Plus size={15} /> {t("routines.new")}</button>
      </div>
      {msg && <div className="pair-status" role="status">{msg}</div>}

      {!list.length && <p className="empty">{t("routines.empty")}</p>}
      <div className="routine-list">
        {list.map((r) => (
          <div key={r.id} className={`routine-card ${r.enabled ? "" : "off"}`}>
            <div className="routine-card-main">
              <b>{r.name}</b>
              <small>{r.triggers.length ? r.triggers.map((tr) => triggerSummary(tr, devices)).join(" · ") : t("routines.manualOnly")}</small>
              <small>{t("routines.stepsCount", { n: r.steps.length })}{r.lastRun ? ` · ${t("routines.lastRun", { when: new Date(r.lastRun).toLocaleString() })}` : ""}</small>
            </div>
            <label className="routine-toggle" title={t("routines.enabled")}>
              <input type="checkbox" role="switch" checked={r.enabled} onChange={(e) => saveRoutines(list.map((x) => (x.id === r.id ? { ...x, enabled: e.target.checked } : x)))} />
            </label>
            <button className="icon-btn" aria-label={t("routines.runNow")} title={t("routines.runNow")} onClick={() => run(r)}><Play size={16} /></button>
            <button className="icon-btn" aria-label={t("routines.edit")} title={t("routines.edit")} onClick={() => setEditing(r)}><Pencil size={16} /></button>
            <button className="icon-btn" aria-label={t("routines.remove")} title={t("routines.remove")} onClick={() => saveRoutines(list.filter((x) => x.id !== r.id))}><Trash2 size={16} /></button>
          </div>
        ))}
      </div>

      <div className="routine-location">
        <h4><MapPin size={15} /> {t("routines.location")}</h4>
        <p className="hint">{t("routines.locationConsent")}</p>
        <div className="routine-inline">
          <button className="btn" disabled={locating} onClick={locate}><LocateFixed size={15} /> {locating ? t("routines.locating") : t("routines.useMyLocation")}</button>
          <button className="btn ghost" onClick={() => setManual(!manual)}>{t("routines.enterManually")}</button>
        </div>
        {locError && (
          <div className="routine-inline">
            <span className="alert" role="alert">{locError}</span>
            <button className="btn ghost" onClick={() => pcOpen("ms-settings:privacy-location").catch(() => {})}>{t("routines.openLocationSettings")}</button>
          </div>
        )}
        {manual && (
          <div className="routine-inline">
            <input className="input small" placeholder={t("routines.lat")} value={lat} onChange={(e) => setLat(e.target.value)} aria-label={t("routines.lat")} />
            <input className="input small" placeholder={t("routines.lon")} value={lon} onChange={(e) => setLon(e.target.value)} aria-label={t("routines.lon")} />
            <button className="btn ghost" onClick={storeLoc}>{t("routines.save")}</button>
          </div>
        )}
        {loc && sun && <small>{t("routines.locationSet", { lat: loc.lat, lon: loc.lon })} · {t("routines.todaySun", { sunrise: fmt(sun.sunrise), sunset: fmt(sun.sunset) })}</small>}
      </div>

      {editing && <Editor initial={editing} devices={devices} onSave={save} onCancel={() => setEditing(null)} />}
    </div>
  );
}
