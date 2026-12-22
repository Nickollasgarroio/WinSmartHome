/**
 * Capacidades dos dispositivos Tuya e tradução de "intenções" em comandos.
 * A especificação de cada aparelho (faixas de brilho, cor etc.) vem da Tuya e fica em cache.
 */
import { api, Device, DeviceSpec, gangCodes, powerCodes, SpecFunction } from "./api";
import { log } from "./logger";
import { DREAM_PRESETS, DreamScene, encodeScene } from "./dreamlight";
import { t } from "./i18n";

export type Range = { code: string; min: number; max: number; scale: number; step: number };
export type Caps = {
  power?: string;
  /** Teclas de um interruptor ou régua (switch_1, switch_2...); vazio quando não há canais numerados */
  gangs: string[];
  bright?: Range;
  temp?: Range;
  colour?: { code: string; h: [number, number]; s: [number, number]; v: [number, number] };
  mode?: string; // work_mode
  scene?: string; // scene_data_v2
  dream?: string; // dreamlight_scene_mode (fitas dreamcolor)
  effects: { code: string; options: string[] }[];
  setTemp?: Range; // ar-condicionado / termostato (°C)
  acMode?: { code: string; options: string[] };
  fan?: { code: string; options: string[] }; // velocidade do vento
  position?: Range; // cortina %
  control?: { code: string; options: string[] };
  /** Demais funções da API sem controle próprio (som, oscilação, trava, timer...) */
  extras: Extra[];
};

export type Extra =
  | { code: string; kind: "bool" }
  | { code: string; kind: "enum"; options: string[] }
  | { code: string; kind: "range"; range: Range };

/** Nome de uma função da API: tradução conhecida ou o próprio código legível. */
export function featureLabel(code: string): string {
  const key = `feature.${code}`;
  const tr = t(key);
  if (tr !== key) return tr;
  const s = code.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Nome de uma tecla: o dado pelo usuário ou "Tecla N". */
export function keyLabel(d: Device, code: string): string {
  return d.key_names?.[code] ?? t("panel.keyN", { n: code.replace(/\D+/g, "") });
}

const RELAY_KEYS: Record<string, string> = {
  "0": "relay.off", "1": "relay.on", "2": "relay.last", off: "relay.off", on: "relay.on", power_off: "relay.off", power_on: "relay.on", last: "relay.last", memory: "relay.last",
};
/** Opção de "ao voltar a energia" legível; undefined se o valor não for conhecido. */
export const relayLabel = (v: string): string | undefined => (RELAY_KEYS[v] ? t(RELAY_KEYS[v]) : undefined);

/** O que o usuário quer fazer (vindo da voz, do painel ou de uma rotina). */
export type Intent = {
  power?: boolean;
  /** 0 a 100 */
  brightness?: number;
  /** ± pontos percentuais */
  brightnessDelta?: number;
  /** cor: h 0 a 360, s 0 a 100 */
  color?: { h: number; s: number };
  /** branco: 0 quente … 100 frio */
  white?: number;
  effect?: string;
  /** valor de um efeito próprio do aparelho (Enum) */
  deviceEffect?: { code: string; value: string };
  /** cena de fita dreamcolor */
  dreamScene?: DreamScene;
  /** °C */
  temperature?: number;
  /** cortina 0 a 100 */
  position?: number;
  curtain?: "open" | "close" | "stop";
};

// ---------- Especificação ----------
const specCache = new Map<string, Promise<DeviceSpec | null>>();

export function getSpec(d: Device): Promise<DeviceSpec | null> {
  if (!specCache.has(d.id)) {
    specCache.set(
      d.id,
      api.deviceSpec(d.id).catch((e) => {
        log("warn", "tuya", `No specification for "${d.name}": ${e}`);
        specCache.delete(d.id);
        return null;
      }),
    );
  }
  return specCache.get(d.id)!;
}

const DEFAULT_RANGES: Record<string, [number, number]> = {
  bright_value_v2: [10, 1000], bright_value: [25, 255], temp_value_v2: [0, 1000], temp_value: [0, 255],
  temp_set: [16, 30], percent_control: [0, 100],
};

function range(code: string, f?: SpecFunction): Range {
  const v = f?.values ?? {};
  const [dmin, dmax] = DEFAULT_RANGES[code] ?? [0, 100];
  return { code, min: v.min ?? dmin, max: v.max ?? dmax, scale: v.scale ?? 0, step: v.step ?? 1 };
}

/** Capacidades a partir da especificação (ou, sem ela, dos códigos de status). */
export function capsOf(d: Device, spec: DeviceSpec | null): Caps {
  const fns = new Map<string, SpecFunction>();
  (spec?.functions ?? []).forEach((f) => fns.set(f.code, f));
  if (!fns.size) d.status.forEach((s) => fns.set(s.code, { code: s.code, type: typeof s.value === "boolean" ? "Boolean" : "", values: {} }));
  const has = (c: string) => fns.has(c);
  const first = (...codes: string[]) => codes.find(has);
  const enumOpts = (c: string) => (fns.get(c)?.values?.range as string[] | undefined) ?? [];

  const caps: Caps = { gangs: gangCodes(d), effects: [], extras: [] };
  caps.power = first("switch_led", "switch", "switch_1") ?? [...fns.keys()].find((c) => c.startsWith("switch") && fns.get(c)?.type === "Boolean");
  const b = first("bright_value_v2", "bright_value", "bright_value_1");
  if (b) caps.bright = range(b, fns.get(b));
  const t = first("temp_value_v2", "temp_value");
  if (t) caps.temp = range(t, fns.get(t));
  const c = first("colour_data_v2", "colour_data");
  if (c) {
    const v = fns.get(c)?.values ?? {};
    const v2 = c.endsWith("v2");
    caps.colour = {
      code: c,
      h: [v.h?.min ?? 0, v.h?.max ?? 360],
      s: [v.s?.min ?? 0, v.s?.max ?? (v2 ? 1000 : 255)],
      v: [v.v?.min ?? 0, v.v?.max ?? (v2 ? 1000 : 255)],
    };
  }
  if (has("work_mode")) caps.mode = "work_mode";
  if (has("scene_data_v2")) caps.scene = "scene_data_v2";
  if (has("dreamlight_scene_mode")) caps.dream = "dreamlight_scene_mode";
  if (has("temp_set")) caps.setTemp = range("temp_set", fns.get("temp_set"));
  if (has("mode") && enumOpts("mode").length && !caps.bright) caps.acMode = { code: "mode", options: enumOpts("mode") };
  if (has("fan_speed_enum") && enumOpts("fan_speed_enum").length) caps.fan = { code: "fan_speed_enum", options: enumOpts("fan_speed_enum") };
  if (has("percent_control")) caps.position = range("percent_control", fns.get("percent_control"));
  if (has("control")) caps.control = { code: "control", options: enumOpts("control") };
  // Efeitos próprios do aparelho (ex: fitas LED com cenas prontas)
  for (const f of fns.values()) {
    if (f.type === "Enum" && /scene|effect|dreamlight/.test(f.code) && f.code !== "work_mode") {
      const options = enumOpts(f.code);
      if (options.length) caps.effects.push({ code: f.code, options });
    }
  }
  // Tudo o mais que a API declara vira controle genérico
  const used = new Set<string>([
    caps.power, caps.bright?.code, caps.temp?.code, caps.colour?.code, caps.mode, caps.scene, caps.dream,
    caps.setTemp?.code, caps.acMode?.code, caps.fan?.code, caps.position?.code, caps.control?.code,
    ...caps.effects.map((e) => e.code), ...caps.gangs,
  ].filter((c): c is string => !!c));
  if (spec?.functions?.length) {
    for (const f of fns.values()) {
      if (used.has(f.code)) continue;
      if (f.type === "Boolean") caps.extras.push({ code: f.code, kind: "bool" });
      else if (f.type === "Enum" && enumOpts(f.code).length) caps.extras.push({ code: f.code, kind: "enum", options: enumOpts(f.code) });
      else if ((f.type === "Integer" || f.type === "Value") && f.values?.max !== undefined) caps.extras.push({ code: f.code, kind: "range", range: range(f.code, f) });
    }
  }
  return caps;
}

export async function capsFor(d: Device): Promise<Caps> {
  return capsOf(d, await getSpec(d));
}

// ---------- Conversões ----------
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
const scaleTo = (pct: number, [min, max]: [number, number]) => Math.round(min + ((max - min) * clamp(pct, 0, 100)) / 100);
const toPct = (value: number, [min, max]: [number, number]) => (max === min ? 0 : ((value - min) * 100) / (max - min));
const rangeTo = (pct: number, r: Range) => {
  const raw = scaleTo(pct, [r.min, r.max]);
  return clamp(Math.round(raw / r.step) * r.step, r.min, r.max);
};

const statusOf = (d: Device, code?: string) => (code ? d.status.find((s) => s.code === code)?.value : undefined);

function parseColour(v: unknown): { h: number; s: number; v: number } | null {
  try {
    const o = typeof v === "string" ? JSON.parse(v) : v;
    return o && typeof o === "object" ? (o as any) : null;
  } catch {
    return null;
  }
}

/** Códigos do liga/desliga geral: num interruptor de várias teclas, todas elas. */
const masterCodes = (d: Device, caps: Caps): string[] => {
  const codes = powerCodes(d);
  return caps.power && codes.includes(caps.power) ? codes : caps.power ? [caps.power] : [];
};

/** Estado atual legível: ligado?, brilho %, modo, cor… */
export function stateOf(d: Device, caps: Caps) {
  const on = caps.power ? masterCodes(d, caps).some((c) => statusOf(d, c) === true) : undefined;
  const mode = statusOf(d, caps.mode) as string | undefined;
  let brightness: number | undefined;
  let color: { h: number; s: number } | undefined;
  if (caps.colour && mode === "colour") {
    const c = parseColour(statusOf(d, caps.colour.code));
    if (c) {
      brightness = Math.round(toPct(c.v, caps.colour.v));
      color = { h: c.h, s: Math.round(toPct(c.s, caps.colour.s)) };
    }
  } else if (caps.bright) {
    const b = statusOf(d, caps.bright.code);
    if (typeof b === "number") brightness = Math.round(toPct(b, [caps.bright.min, caps.bright.max]));
  }
  const t = caps.temp ? statusOf(d, caps.temp.code) : undefined;
  const white = typeof t === "number" && caps.temp ? Math.round(toPct(t, [caps.temp.min, caps.temp.max])) : undefined;
  const ts = caps.setTemp ? statusOf(d, caps.setTemp.code) : undefined;
  const temperature = typeof ts === "number" && caps.setTemp ? ts / 10 ** caps.setTemp.scale : undefined;
  const pos = caps.position ? statusOf(d, caps.position.code) : undefined;
  return { on, mode, brightness, color, white, temperature, position: typeof pos === "number" ? pos : undefined };
}

// ---------- Efeitos ----------
type Unit = { mode: "static" | "jump" | "gradient"; speed: number; h?: number; s?: number; v?: number; bright?: number; temp?: number };
/** Efeitos do app: estáticos (cor/branco/brilho) ou animados (cena scene_data_v2). */
export const EFFECTS: Record<string, { label: string; static?: Intent; units?: Unit[] }> = {
  reading: { label: "fx.reading", static: { white: 85, brightness: 100 } },
  work: { label: "fx.work", static: { white: 100, brightness: 100 } },
  relax: { label: "fx.relax", static: { white: 10, brightness: 45 } },
  night: { label: "fx.night", static: { white: 0, brightness: 5 } },
  movie: { label: "fx.movie", static: { color: { h: 235, s: 90 }, brightness: 12 } },
  romance: { label: "fx.romance", static: { color: { h: 340, s: 85 }, brightness: 30 } },
  party: { label: "fx.party", units: [0, 60, 120, 180, 240, 300].map((h) => ({ mode: "jump", speed: 20, h, s: 1000, v: 1000 })) },
  rainbow: { label: "fx.rainbow", units: [0, 60, 120, 180, 240, 300].map((h) => ({ mode: "gradient", speed: 60, h, s: 1000, v: 1000 })) },
};

function sceneJson(units: Unit[]) {
  return {
    scene_num: 1,
    scene_units: units.map((u) => ({
      unit_change_mode: u.mode,
      unit_switch_duration: u.speed,
      unit_gradient_duration: u.speed,
      bright: u.bright ?? 0,
      temperature: u.temp ?? 0,
      h: u.h ?? 0,
      s: u.s ?? 0,
      v: u.v ?? 0,
    })),
  };
}

// ---------- Intenção → comandos ----------
export type Command = { code: string; value: unknown };

export function buildCommands(d: Device, caps: Caps, intent: Intent): Command[] {
  const cmds: Command[] = [];
  const st = stateOf(d, caps);
  let it = { ...intent };

  if (it.effect && EFFECTS[it.effect]) {
    const fx = EFFECTS[it.effect];
    const dream = DREAM_PRESETS.find((p) => p.id === `${it.effect}-dream`);
    if (fx.units && caps.dream && dream) {
      it = { ...it, dreamScene: dream };
    } else if (fx.units && caps.scene && caps.mode) {
      cmds.push({ code: caps.mode, value: "scene" }, { code: caps.scene, value: sceneJson(fx.units) });
    } else if (fx.units) {
      it = { ...it, color: { h: 280, s: 100 }, brightness: 100 }; // sem suporte a cena: cor vibrante
    } else {
      it = { ...it, ...fx.static };
    }
  }
  if (it.dreamScene && caps.dream) {
    if (caps.mode) cmds.push({ code: caps.mode, value: "scene" });
    cmds.push({ code: caps.dream, value: encodeScene(it.dreamScene) });
  }
  if (it.deviceEffect) cmds.push({ code: it.deviceEffect.code, value: it.deviceEffect.value });

  // Brilho relativo → absoluto
  if (it.brightnessDelta !== undefined) it.brightness = clamp((st.brightness ?? 50) + it.brightnessDelta, 1, 100);

  const wantsLight = it.brightness !== undefined || it.color || it.white !== undefined || it.effect || it.deviceEffect || it.dreamScene;
  if (caps.power && (it.power !== undefined || wantsLight)) {
    cmds.unshift(...masterCodes(d, caps).map((code) => ({ code, value: it.power ?? true })));
  }

  if (it.color && caps.colour) {
    const pct = it.brightness ?? (st.mode === "colour" ? st.brightness : undefined) ?? 100;
    if (caps.mode) cmds.push({ code: caps.mode, value: "colour" });
    cmds.push({
      code: caps.colour.code,
      value: { h: Math.round(it.color.h) % 360, s: scaleTo(it.color.s, caps.colour.s), v: scaleTo(Math.max(pct, 1), caps.colour.v) },
    });
  } else if (it.white !== undefined || (it.brightness !== undefined && !(st.mode === "colour" && caps.colour))) {
    if (caps.mode && (it.white !== undefined || st.mode !== "white")) cmds.push({ code: caps.mode, value: "white" });
    if (it.white !== undefined && caps.temp) cmds.push({ code: caps.temp.code, value: rangeTo(it.white, caps.temp) });
    if (it.brightness !== undefined && caps.bright) cmds.push({ code: caps.bright.code, value: rangeTo(Math.max(it.brightness, 1), caps.bright) });
  } else if (it.brightness !== undefined && caps.colour && st.color) {
    // Em modo colorido o brilho é o "v" da cor
    cmds.push({ code: caps.colour.code, value: { h: st.color.h, s: scaleTo(st.color.s, caps.colour.s), v: scaleTo(Math.max(it.brightness, 1), caps.colour.v) } });
  }

  if (it.temperature !== undefined && caps.setTemp) {
    const r = caps.setTemp;
    const v = Math.round(it.temperature * 10 ** r.scale);
    cmds.push({ code: r.code, value: clamp(v, r.min, r.max) });
  }
  if (caps.position && it.position !== undefined) {
    cmds.push({ code: caps.position.code, value: clamp(Math.round(it.position), caps.position.min, caps.position.max) });
  } else if (caps.control && (it.curtain || it.power !== undefined)) {
    const v = it.curtain ?? (it.power ? "open" : "close");
    if (caps.control.options.length === 0 || caps.control.options.includes(v)) cmds.push({ code: caps.control.code, value: v });
  }

  // Sem duplicatas (o último vence)
  const seen = new Map<string, Command>();
  cmds.forEach((c) => seen.set(c.code, c));
  return [...seen.values()];
}

/** Aplica a intenção em vários aparelhos. Devolve quantos falharam. */
export async function executeIntent(devices: Device[], intent: Intent): Promise<{ ok: Device[]; failed: { d: Device; error: string }[] }> {
  const ok: Device[] = [];
  const failed: { d: Device; error: string }[] = [];
  await Promise.all(
    devices.map(async (d) => {
      try {
        const caps = await capsFor(d);
        const cmds = buildCommands(d, caps, intent);
        if (!cmds.length) throw new Error(t("cmd.unsupported"));
        await api.sendCommands(d.id, cmds);
        ok.push(d);
      } catch (e) {
        failed.push({ d, error: String(e) });
        log("error", "tuya", `${d.name}: ${e}`);
      }
    }),
  );
  return { ok, failed };
}

/** Atualiza o status de um aparelho após comandos. */
export async function refreshDevice(d: Device): Promise<Device> {
  try {
    return { ...d, status: await api.deviceStatus(d.id) };
  } catch {
    return d;
  }
}
