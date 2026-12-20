import { invoke } from "@tauri-apps/api/core";
import { api } from "./api";
import { emit, listen } from "@tauri-apps/api/event";
import { t } from "./i18n";
import { log } from "./logger";

export type TtsStatus = { lang: string; gender: string; genders: string[]; engine: boolean; voice: boolean; installing: boolean; size_mb: number };

/** Idioma da fala: o da transcrição, ou o do sistema em "auto". */
export const speechLang = (cfgLang: string) => (cfgLang && cfgLang !== "auto" ? cfgLang : navigator.language || "en");

export type Voice = { lang: string; gender: string; speed: number };

export const ttsStatus = (lang: string, gender: string) => invoke<TtsStatus>("tts_status", { lang, gender });
export const ttsInstall = (lang: string, gender: string) => invoke<void>("tts_install", { lang, gender });
export const ttsRemove = () => invoke<void>("tts_remove");

/** Frase de exemplo na própria língua de cada voz. */
export const SAMPLE: Record<string, string> = {
  pt: "Olá! Eu sou o seu assistente. A luz da sala foi ligada.",
  en: "Hello! I am your assistant. The living room light is on.",
  es: "¡Hola! Soy tu asistente. La luz de la sala está encendida.",
  fr: "Bonjour ! Je suis votre assistant. La lumière du salon est allumée.",
  de: "Hallo! Ich bin dein Assistent. Das Licht im Wohnzimmer ist an.",
  it: "Ciao! Sono il tuo assistente. La luce del soggiorno è accesa.",
  ru: "Привет! Я ваш помощник. Свет в гостиной включён.",
  zh: "你好！我是你的助手。客厅的灯已经打开了。",
};

let seq = 0;
let endTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<(playing: boolean) => void>();
const notify = (playing: boolean) => listeners.forEach((f) => f(playing));

/** Avisa quando começa e termina de falar (para o botão Parar). */
export function onSpeaking(f: (playing: boolean) => void) {
  listeners.add(f);
  return () => { listeners.delete(f); };
}

// O backend parou a fala porque o usuário falou por cima (barge-in)
listen("tts-interrupted", () => {
  seq++;
  clearTimeout(endTimer);
  log("info", "tts", "Speech interrupted: the user spoke");
  notify(false);
}).catch(() => {});

/** Interrompe a fala em andamento (e a que ainda está sendo gerada). */
export function stopSpeaking() {
  seq++;
  clearTimeout(endTimer);
  invoke("tts_stop").catch(() => {});
  log("info", "tts", "Stop requested by user");
  notify(false);
}

/** Texto de tela vira frase falável: sem ícones, separadores viram pausas. */
function clean(text: string) {
  return text.replace(/[✓✗•]/g, "").replace(/\s*·\s*/g, ". ").replace(/…/g, ".").replace(/\s+/g, " ").trim();
}

/**
 * Fala o texto com o Piper (interrompe a fala anterior). O áudio toca pelo Windows,
 * no backend: o WebView2 bloqueia áudio sem clique, o que calava as respostas a comandos de voz.
 * Lança o erro para quem quiser mostrar ao usuário.
 */
export async function speak(text: string, voice: Voice) {
  const line = clean(text);
  if (!line) return;
  const id = ++seq;
  clearTimeout(endTimer);
  notify(true);
  const t0 = performance.now();
  log("info", "tts", `Speech request: ${line.length} chars, ${voice.lang}/${voice.gender}, speed ${voice.speed.toFixed(1)}`);
  try {
    const ms = await invoke<number>("tts_speak", { ...voice, text: line });
    if (id !== seq) return;
    if (!ms) { notify(false); return; }
    log("info", "tts", `Playback started ${Math.round(performance.now() - t0)} ms after request (${(ms / 1000).toFixed(1)} s of audio)`);
    endTimer = setTimeout(() => {
      if (id !== seq) return;
      log("info", "tts", `Playback finished (${Math.round(performance.now() - t0)} ms since request)`);
      notify(false);
    }, ms + 150);
  } catch (e) {
    log("warn", "tts", `Speech failed: ${e}`);
    if (id === seq) notify(false);
    throw e;
  }
}

export const voiceOf = (cfg: { language: string; tts_gender: string; tts_speed: number }): Voice =>
  ({ lang: speechLang(cfg.language), gender: cfg.tts_gender || "female", speed: cfg.tts_speed || 1 });

/** Abre o Piper com a voz carregada antes da resposta (economiza ~1 s na primeira fala). */
export async function warmSpeech() {
  const cfg = await api.getConfig().catch(() => null);
  if (cfg?.tts_enabled) invoke("tts_warm", voiceOf(cfg)).catch((e) => log("warn", "tts", `Warm-up failed: ${e}`));
}

/** Fala a resposta do assistente se a resposta falada estiver ligada. */
export async function speakReply(text: string) {
  const cfg = await api.getConfig().catch(() => null);
  if (!cfg) return log("warn", "tts", "Reply not spoken: config unavailable");
  if (!cfg.tts_enabled) return log("debug", "tts", "Reply not spoken: spoken replies disabled");
  const voice = voiceOf(cfg);
  // Mostra no Assistente (evento voice-error) o que falta o usuário fazer
  const st = await ttsStatus(voice.lang, voice.gender).catch(() => null);
  if (st && !(st.engine && st.voice)) {
    log("warn", "tts", `Reply not spoken: voice ${st.lang}/${st.gender} not downloaded${st.installing ? " (download in progress)" : ", starting download"}`);
    if (!st.installing) ttsInstall(voice.lang, voice.gender).catch((e) => emit("voice-error", t("tts.failed", { error: String(e) })).catch(() => {}));
    emit("voice-error", t("tts.downloading")).catch(() => {});
    return;
  }
  await speak(text, voice).catch((e) => emit("voice-error", t("tts.failed", { error: String(e) })).catch(() => {}));
}
