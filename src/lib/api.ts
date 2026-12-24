import { t } from "./i18n";
import { invoke } from "@tauri-apps/api/core";

export type TuyaConfig = { access_id: string; access_secret: string; region: string };
export type LgConfig = { token: string; country: string; client_id: string };
export type AppConfig = {
  tuya: TuyaConfig;
  lg: LgConfig;
  hotkey: string;
  start_minimized: boolean;
  voice_enabled: boolean;
  wake_words: string[];
  language: string;
  gpu: string;
  autostart: boolean;
  show_on_wake: boolean;
  card_hold_secs: number;
  rooms: Room[];
  tts_enabled: boolean;
  tts_gender: string;
  tts_speed: number;
  ai_provider: string;
  ai_models: Record<string, string>;
  weather_city: string;
  news_feeds: string[];
  economy_mode: boolean;
  idle_minutes: number;
  auto_update: boolean;
  /** Nomes dados pelo usuário: "<id>" ou "<id>/<código>". */
  device_names: Record<string, string>;
};
export type Room = { id: string; name: string; icon: string; device_ids: string[]; /** Posição na planta da aba Casa: "" automática, "none" fora da planta ou o id da posição */ spot?: string; /** Lugar dos aparelhos na planta: "<3d|2d>:<id do aparelho>" -> x e y de 0 a 1 */ device_pos?: Record<string, [number, number]> };
type MinMax = { min?: number; max?: number; scale?: number; step?: number };
export type SpecValues = MinMax & { unit?: string; range?: string[]; h?: MinMax; s?: MinMax; v?: MinMax };
export type SpecFunction = { code: string; type: string; values: SpecValues; name?: string };
export type DeviceSpec = { category: string; functions: SpecFunction[]; status: SpecFunction[] };
export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogEntry = { ts: number; level: LogLevel; source: string; msg: string };
export type VoiceState = "off" | "loading" | "idle" | "listening" | "transcribing";
export type VoiceStatus = {
  installed: boolean;
  whisper_variant: "cuda" | "cpu" | null;
  preferred_variant: "cuda" | "cpu";
  cuda_available: boolean;
  running: boolean;
  loading: boolean;
  installing: boolean;
};
export type InstallProgress = { stage: string; pct: number };
export type DeviceStatus = { code: string; value: unknown };
export type Device = {
  id: string;
  name: string;
  /** Nome vindo da marca, quando o usuário deu outro. */
  original_name?: string | null;
  /** Nomes dados às teclas (código -> nome). */
  key_names?: Record<string, string>;
  online: boolean;
  category: string;
  icon: string;
  product_name: string;
  status: DeviceStatus[];
};

export type WifiNetwork = { ssid: string; signal: number; band24: boolean; open: boolean; device: boolean };

/** Hora do último comando de cada aparelho, para não aceitar logo depois um estado antigo da nuvem. */
export const commandedAt = new Map<string, number>();

export const api = {
  getConfig: () => invoke<AppConfig>("get_config"),
  saveConfig: (config: AppConfig) => invoke<void>("save_config", { config }),
  listDevices: (includeLg = true) => invoke<Device[]>("tuya_list_devices", { includeLg }),
  sendCommand: (deviceId: string, code: string, value: unknown) => {
    commandedAt.set(deviceId, Date.now());
    return invoke<void>("tuya_send_command", { deviceId, code, value });
  },
  sendCommands: (deviceId: string, commands: { code: string; value: unknown }[]) => {
    commandedAt.set(deviceId, Date.now());
    return invoke<void>("tuya_send_commands", { deviceId, commands });
  },
  deviceSpec: (deviceId: string) => invoke<DeviceSpec>("tuya_device_spec", { deviceId }),
  deviceStatus: (deviceId: string) => invoke<DeviceStatus[]>("tuya_device_status", { deviceId }),
  removeDevice: (deviceId: string) => invoke<void>("device_remove", { deviceId }),
  /** Renomeia o aparelho ou uma tecla (code); vazio volta ao original. */
  renameDevice: (deviceId: string, name: string, code?: string) =>
    invoke<void>("device_rename", { deviceId, code: code ?? null, name }),
  pairNetworks: () => invoke<{ current: string | null; networks: WifiNetwork[] }>("pair_networks"),
  pairDevice: (deviceSsid: string, homeSsid: string, homePass: string, timeZone: string, modern: boolean) =>
    invoke<string[]>("pair_device", { deviceSsid, homeSsid, homePass, timeZone, modern }),
  getLogs: () => invoke<LogEntry[]>("get_logs"),
  clearLogs: () => invoke<void>("clear_logs"),
  logFrontend: (level: string, source: string, msg: string) => invoke<void>("log_frontend", { level, source, msg }),
  openLogsFolder: () => invoke<void>("open_logs_folder"),
  voiceStatus: () => invoke<VoiceStatus>("voice_status"),
  voiceEnsure: () => invoke<void>("voice_ensure"),
  voiceSetHints: (hints: string) => invoke<void>("voice_set_hints", { hints }),
  voiceListenNow: () => invoke<void>("voice_listen_now"),
};

export const REGIONS = ["us", "eus", "eu", "weu", "in", "cn"];
export const regionLabel = (r: string) => t(`region.${r}`);

const CATEGORIES = ["dj", "dd", "fwd", "xdd", "dc", "kg", "tgkg", "tgq", "cz", "pc", "lg", "kj", "cs", "jsq", "sd", "cl", "clkg", "fs", "kt", "wk", "sp", "ms", "mcs", "pir", "wsdcg", "infrared_ac", "wnykq"];
/** Nome traduzido da categoria Tuya, se conhecida. */
export const categoryLabel = (c: string): string | undefined => (CATEGORIES.includes(c) ? t(`cat.${c}`) : undefined);

export const LIGHT_CATEGORIES = ["dj", "dd", "fwd", "xdd", "dc", "tgkg", "tgq"];

/** Teclas de um interruptor (switch_1, switch_2...), em ordem. */
export function gangCodes(d: Device): string[] {
  return d.status
    .filter((s) => /^switch_\d+$/.test(s.code) && typeof s.value === "boolean")
    .map((s) => s.code)
    .sort((a, b) => Number(a.slice(7)) - Number(b.slice(7)));
}

/** Interruptor de parede: categoria própria ou, em modelos que a Tuya não classifica, pelas teclas numeradas. */
export const isWallSwitch = (d: Device) => d.category === "kg" || (!CATEGORIES.includes(d.category) && gangCodes(d).length > 0);

/** Códigos que ligam/desligam o aparelho inteiro (todas as teclas, no interruptor). */
export function powerCodes(d: Device): string[] {
  const main = ["switch_led", "switch"].find((c) => d.status.some((s) => s.code === c));
  if (main) return [main];
  const gangs = gangCodes(d);
  if (gangs.length) return gangs;
  const other = d.status.find((s) => s.code.startsWith("switch") && typeof s.value === "boolean")?.code;
  return other ? [other] : [];
}

/** Código booleano de liga/desliga do dispositivo, se houver. */
export function switchCode(d: Device): string | undefined {
  return powerCodes(d)[0];
}

/** Ligado se qualquer um dos códigos de energia estiver ligado. */
export function isOn(d: Device): boolean {
  const codes = powerCodes(d);
  return d.status.some((s) => codes.includes(s.code) && s.value === true);
}

export function iconUrl(d: Device) {
  return d.icon ? (d.icon.startsWith("http") ? d.icon : `https://images.tuyaus.com/${d.icon}`) : "";
}

/** Idiomas do reconhecimento de voz (nomes traduzidos na interface). */
export const VOICE_LANGUAGES = ["pt", "en", "es", "fr", "de", "it", "auto"];
export const voiceLangLabel = (c: string) => t(`voiceLang.${c}`);

/** Valores de modo/vento vindos das marcas (LG, Tuya…) → chaves de tradução. */
const MODE_KEYS: Record<string, string> = {
  COOL: "acmode.cool", HEAT: "acmode.heat", AIR_DRY: "acmode.dry", FAN: "acmode.fan", AUTO: "acmode.auto", AI: "acmode.ai", ENERGY_SAVING: "acmode.eco",
  AIR_CLEAN: "acmode.purify", cold: "acmode.cool", hot: "acmode.heat", wet: "acmode.dry", wind: "acmode.fan", auto: "acmode.auto",
  LOW: "fan.low", MID: "fan.mid", HIGH: "fan.high", SLOW: "fan.slow", POWER: "fan.turbo", NATURE: "fan.nature", LOW_MID: "fan.lowMid", MID_HIGH: "fan.midHigh",
  low: "fan.low", middle: "fan.mid", high: "fan.high",
};
export const modeLabel = (v: string) => (MODE_KEYS[v] ? t(MODE_KEYS[v]) : v.charAt(0).toUpperCase() + v.slice(1).toLowerCase().replace(/_/g, " "));
