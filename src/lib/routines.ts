/**
 * Rotinas: gatilhos (frase, horário, nascer/pôr do sol, sensor Tuya) e passos
 * (aparelhos, comando livre, esperar, cena do Smart Life, ações do PC, aviso).
 * Ficam no localStorage; o motor roda na janela principal, mesmo minimizada.
 */
import { invoke } from "@tauri-apps/api/core";
import { api, Device } from "./api";
import { executeIntent, Intent } from "./devices";
import { parseCommand, norm } from "./commands";
import { log } from "./logger";
import { t } from "./i18n";
import { speak, ttsStatus, voiceOf } from "./speech";
import { pcMedia, pcOpen, pcPower, MediaAction } from "./pc";

export type Trigger =
  | { type: "phrase"; phrase: string }
  | { type: "time"; time: string; days: number[] }
  | { type: "sun"; event: "sunrise" | "sunset"; offset: number; days: number[] }
  | { type: "sensor"; deviceId: string; code: string; op: "eq" | "gt" | "lt"; value: string };

export type PcStepAction = MediaAction | "lock" | "open";
export type Step =
  | { type: "device"; deviceIds: string[]; action: "on" | "off" | "brightness" | "temperature"; value?: number }
  | { type: "command"; text: string }
  | { type: "wait"; seconds: number }
  | { type: "scene"; home: string; scene: string; name: string }
  | { type: "pc"; action: PcStepAction; value?: number; app?: string }
  | { type: "notify"; text: string }
  | { type: "say"; text: string };

export type Routine = { id: string; name: string; enabled: boolean; triggers: Trigger[]; steps: Step[]; lastRun?: number };
export type Location = { lat: number; lon: number };
export type Scene = { id: string; home: string; name: string };

const KEY = "routines";
const LOC_KEY = "routinesLocation";

export function loadRoutines(): Routine[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
}

const listeners = new Set<(r: Routine[]) => void>();
export function onRoutines(f: (r: Routine[]) => void) {
  listeners.add(f);
  return () => { listeners.delete(f); };
}

export function saveRoutines(list: Routine[]) {
  localStorage.setItem(KEY, JSON.stringify(list));
  listeners.forEach((f) => f(list));
  log("info", "routines", `${list.length} routine(s) saved`);
}

export function loadLocation(): Location | null {
  try {
    const v = JSON.parse(localStorage.getItem(LOC_KEY) ?? "null");
    return v && Number.isFinite(v.lat) && Number.isFinite(v.lon) ? v : null;
  } catch {
    return null;
  }
}

export function saveLocation(loc: Location | null) {
  if (loc) localStorage.setItem(LOC_KEY, JSON.stringify(loc));
  else localStorage.removeItem(LOC_KEY);
  log("info", "routines", loc ? "Location for sun triggers saved" : "Location for sun triggers cleared");
}

export const newId = () => Math.random().toString(36).slice(2, 10);

export const listScenes = () => invoke<Scene[]>("tuya_scenes");

// ---------- Nascer e pôr do sol (algoritmo da NOAA, precisão de ~1 min) ----------
export function sunTimes(date: Date, loc: Location): { sunrise: Date | null; sunset: Date | null } {
  const rad = Math.PI / 180;
  const start = Date.UTC(date.getFullYear(), 0, 0);
  const day = Math.floor((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - start) / 86400000);
  const g = ((2 * Math.PI) / 365) * (day - 1);
  const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const cosH = (Math.cos(90.833 * rad) - Math.sin(loc.lat * rad) * Math.sin(decl)) / (Math.cos(loc.lat * rad) * Math.cos(decl));
  if (cosH > 1 || cosH < -1) return { sunrise: null, sunset: null };
  const ha = Math.acos(cosH) / rad;
  const at = (minutesUtc: number) => new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) + minutesUtc * 60000);
  return { sunrise: at(720 - 4 * (loc.lon + ha) - eqTime), sunset: at(720 - 4 * (loc.lon - ha) - eqTime) };
}

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

// ---------- Execução ----------
const running = new Set<string>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function stepIntent(s: Extract<Step, { type: "device" }>): Intent {
  if (s.action === "on") return { power: true };
  if (s.action === "off") return { power: false };
  if (s.action === "brightness") return { power: true, brightness: s.value ?? 100 };
  return { temperature: s.value ?? 22 };
}

async function runStep(s: Step, devices: () => Promise<Device[]>): Promise<void> {
  switch (s.type) {
    case "device": {
      const targets = (await devices()).filter((d) => s.deviceIds.includes(d.id));
      if (!targets.length) throw new Error(t("routines.noDevices"));
      const { failed } = await executeIntent(targets, stepIntent(s));
      if (failed.length) throw new Error(`${failed.map((f) => f.d.name).join(", ")}: ${failed[0].error}`);
      return;
    }
    case "command": {
      const [list, cfg] = await Promise.all([devices(), api.getConfig()]);
      const res = parseCommand(s.text, list, cfg.rooms);
      if ("error" in res) throw new Error(res.error);
      if (res.kind !== "action") return;
      const { failed } = await executeIntent(res.targets, res.intent);
      if (failed.length) throw new Error(`${failed.map((f) => f.d.name).join(", ")}: ${failed[0].error}`);
      return;
    }
    case "wait":
      await sleep(Math.max(0, s.seconds) * 1000);
      return;
    case "scene":
      await invoke("tuya_scene_run", { home: s.home, scene: s.scene });
      return;
    case "pc":
      if (s.action === "lock") await pcPower("lock");
      else if (s.action === "open") await pcOpen(s.app ?? "");
      else await pcMedia(s.action, s.value);
      return;
    case "notify":
      await invoke("schedule_notify", { title: t("routines.title"), body: s.text });
      return;
    case "say": {
      // Falar é pedido explícito da rotina: fala mesmo com as respostas faladas desligadas
      const voice = voiceOf(await api.getConfig());
      const st = await ttsStatus(voice.lang, voice.gender);
      if (!(st.engine && st.voice)) throw new Error(t("routines.voiceMissing"));
      await speak(s.text, voice);
      // Espera a fala terminar antes do próximo passo (~14 caracteres por segundo)
      await sleep(Math.min(30000, 600 + (s.text.length / 14) * 1000 / voice.speed));
      return;
    }
  }
}

/** Executa os passos em ordem. Um passo com erro é registrado e os seguintes continuam. */
export async function runRoutine(r: Routine, reason: string): Promise<{ ok: boolean; errors: string[] }> {
  if (running.has(r.id)) {
    log("warn", "routines", `Routine "${r.name}" is already running, skipped`);
    return { ok: false, errors: [] };
  }
  running.add(r.id);
  log("info", "routines", `Routine "${r.name}" started (${reason}), ${r.steps.length} step(s)`);
  let cache: Promise<Device[]> | null = null;
  const devices = () => (cache ??= api.listDevices());
  const errors: string[] = [];
  let lastPct = 0;
  try {
    for (const [i, s] of r.steps.entries()) {
      try {
        await runStep(s, devices);
        log("debug", "routines", `Routine "${r.name}" step ${i + 1} (${s.type}) done`);
      } catch (e) {
        errors.push(String(e));
        log("error", "routines", `Routine "${r.name}" step ${i + 1} (${s.type}) failed: ${e}`);
      }
      const pct = Math.floor(((i + 1) / r.steps.length) * 10) * 10;
      if (pct > lastPct && pct < 100) {
        log("info", "routines", `Routine "${r.name}" progress ${pct}%`);
        lastPct = pct;
      }
    }
  } finally {
    running.delete(r.id);
  }
  const list = loadRoutines().map((x) => (x.id === r.id ? { ...x, lastRun: Date.now() } : x));
  localStorage.setItem(KEY, JSON.stringify(list));
  listeners.forEach((f) => f(list));
  log(errors.length ? "warn" : "info", "routines", `Routine "${r.name}" finished 100%${errors.length ? ` with ${errors.length} error(s)` : ""}`);
  return { ok: !errors.length, errors };
}

/** Rotina cuja frase de ativação bate com o que foi dito. */
export function matchPhrase(text: string): Routine | null {
  const said = ` ${norm(text).replace(/[?,.]/g, " ").replace(/\s+/g, " ").trim()} `;
  for (const r of loadRoutines()) {
    if (!r.enabled) continue;
    for (const tr of r.triggers) {
      if (tr.type !== "phrase") continue;
      const p = norm(tr.phrase).replace(/[?,.]/g, " ").replace(/\s+/g, " ").trim();
      if (p && said.includes(` ${p} `)) return r;
    }
  }
  return null;
}

// ---------- Motor de gatilhos ----------
const fired = new Set<string>();
const sensorPrev = new Map<string, boolean>();

function sensorMatch(tr: Extract<Trigger, { type: "sensor" }>, value: unknown): boolean {
  const want = tr.value.trim();
  if (tr.op === "gt" || tr.op === "lt") {
    const n = Number(value);
    const w = Number(want);
    if (!Number.isFinite(n) || !Number.isFinite(w)) return false;
    return tr.op === "gt" ? n > w : n < w;
  }
  if (typeof value === "boolean") return value === (want === "true");
  return String(value) === want;
}

function checkClock(now: Date) {
  const day = now.getDay();
  const key = `${now.toDateString()} ${hhmm(now)}`;
  const loc = loadLocation();
  for (const r of loadRoutines()) {
    if (!r.enabled) continue;
    r.triggers.forEach((tr, i) => {
      let due: string | null = null;
      if (tr.type === "time" && (!tr.days.length || tr.days.includes(day))) due = tr.time;
      if (tr.type === "sun" && loc && (!tr.days.length || tr.days.includes(day))) {
        const base = sunTimes(now, loc)[tr.event];
        if (base) due = hhmm(new Date(base.getTime() + tr.offset * 60000));
      }
      const id = `${r.id}:${i}:${key}`;
      if (due === hhmm(now) && !fired.has(id)) {
        fired.add(id);
        runRoutine(r, tr.type === "sun" ? `${tr.event} ${due}` : `time ${due}`);
      }
    });
  }
  if (fired.size > 500) fired.clear();
}

let sensorBusy = false;
async function checkSensors() {
  if (sensorBusy) return;
  const items = loadRoutines().filter((r) => r.enabled).flatMap((r) => r.triggers.map((tr, i) => ({ r, tr, i }))).filter((x) => x.tr.type === "sensor");
  if (!items.length) return;
  sensorBusy = true;
  try {
    const ids = [...new Set(items.map((x) => (x.tr as Extract<Trigger, { type: "sensor" }>).deviceId))];
    const status = new Map<string, { code: string; value: unknown }[]>();
    await Promise.all(ids.map(async (id) => {
      try {
        status.set(id, await api.deviceStatus(id));
      } catch (e) {
        log("debug", "routines", `Sensor poll failed for ${id}: ${e}`);
      }
    }));
    for (const { r, tr, i } of items) {
      const s = tr as Extract<Trigger, { type: "sensor" }>;
      const st = status.get(s.deviceId);
      if (!st) continue;
      const v = st.find((x) => x.code === s.code)?.value;
      const hit = v !== undefined && sensorMatch(s, v);
      const key = `${r.id}:${i}`;
      const prev = sensorPrev.get(key);
      sensorPrev.set(key, hit);
      // Dispara na transição (não a cada leitura); a primeira leitura só registra o estado
      if (hit && prev === false) runRoutine(r, `sensor ${s.code}=${String(v)}`);
    }
  } finally {
    sensorBusy = false;
  }
}

let started = false;
export function startRoutineEngine() {
  if (started) return;
  started = true;
  log("info", "routines", "Routine engine started");
  setInterval(() => checkClock(new Date()), 15000);
  setInterval(() => { checkSensors(); }, 5000);
  checkClock(new Date());
}
