import { invoke } from "@tauri-apps/api/core";

export type TuyaConfig = { access_id: string; access_secret: string; region: string };
export type AppConfig = {
  tuya: TuyaConfig;
  hotkey: string;
  start_minimized: boolean;
  voice_enabled: boolean;
  wake_words: string[];
  language: string;
  gpu: string;
  autostart: boolean;
  show_on_wake: boolean;
};
export type VoiceState = "off" | "idle" | "listening" | "transcribing";
export type VoiceStatus = {
  installed: boolean;
  whisper_variant: "cuda" | "cpu" | null;
  preferred_variant: "cuda" | "cpu";
  cuda_available: boolean;
  running: boolean;
  installing: boolean;
};
export type InstallProgress = { stage: string; pct: number };
export type DeviceStatus = { code: string; value: unknown };
export type Device = {
  id: string;
  name: string;
  online: boolean;
  category: string;
  icon: string;
  product_name: string;
  status: DeviceStatus[];
};

export const api = {
  getConfig: () => invoke<AppConfig>("get_config"),
  saveConfig: (config: AppConfig) => invoke<void>("save_config", { config }),
  listDevices: () => invoke<Device[]>("tuya_list_devices"),
  sendCommand: (deviceId: string, code: string, value: unknown) =>
    invoke<void>("tuya_send_command", { deviceId, code, value }),
  voiceStatus: () => invoke<VoiceStatus>("voice_status"),
  voiceEnsure: () => invoke<void>("voice_ensure"),
  voiceSetHints: (hints: string) => invoke<void>("voice_set_hints", { hints }),
  voiceListenNow: () => invoke<void>("voice_listen_now"),
};

export const REGIONS: Record<string, string> = {
  us: "América (Brasil usa esta)",
  eus: "América do Leste",
  eu: "Europa Central",
  weu: "Europa Ocidental",
  in: "Índia",
  cn: "China",
};

export const CATEGORY_LABELS: Record<string, string> = {
  dj: "Lâmpada", dd: "Fita LED", fwd: "Luz ambiente", xdd: "Plafon", dc: "Cordão de luz",
  kg: "Interruptor", tgkg: "Dimmer", tgq: "Dimmer", cz: "Tomada", pc: "Régua",
  cl: "Cortina", clkg: "Cortina", fs: "Ventilador", kt: "Ar-condicionado", wk: "Termostato",
  sp: "Câmera", ms: "Fechadura", mcs: "Sensor de porta", pir: "Sensor de presença",
  wsdcg: "Sensor de temperatura", infrared_ac: "Ar (IR)", wnykq: "Controle IR",
};

export const LIGHT_CATEGORIES = ["dj", "dd", "fwd", "xdd", "dc", "tgkg", "tgq"];

/** Código booleano de liga/desliga do dispositivo, se houver. */
export function switchCode(d: Device): string | undefined {
  const pref = ["switch_led", "switch", "switch_1"].find((c) => d.status.some((s) => s.code === c));
  return pref ?? d.status.find((s) => s.code.startsWith("switch") && typeof s.value === "boolean")?.code;
}

export function isOn(d: Device): boolean {
  const code = switchCode(d);
  return code ? d.status.find((s) => s.code === code)?.value === true : false;
}

export function iconUrl(d: Device) {
  return d.icon ? (d.icon.startsWith("http") ? d.icon : `https://images.tuyaus.com/${d.icon}`) : "";
}

export const LANGUAGES: Record<string, string> = {
  pt: "Português", en: "Inglês", es: "Espanhol", fr: "Francês", de: "Alemão", it: "Italiano", auto: "Detectar automaticamente",
};
