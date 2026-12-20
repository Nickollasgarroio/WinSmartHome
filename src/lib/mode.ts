import { invoke } from "@tauri-apps/api/core";
import { api } from "./api";

/** Modo de desempenho: "power" (roxo) ou "economy" (verde). Padrão: power. */
export type Mode = "power" | "economy";

let mode: Mode = "power";
const subs = new Set<(m: Mode) => void>();

function apply(m: Mode) {
  mode = m;
  document.documentElement.dataset.mode = m;
  subs.forEach((f) => f(m));
}

apply("power");
api.getConfig().then((c) => apply(c.economy_mode ? "economy" : "power")).catch(() => {});

export const getMode = () => mode;

export function onMode(f: (m: Mode) => void) {
  subs.add(f);
  return () => { subs.delete(f); };
}

/** Troca o modo, salva a configuração (o backend reinicia a voz e baixa o Whisper leve se preciso). */
export async function setMode(m: Mode) {
  if (m === mode) return;
  const prev = mode;
  apply(m);
  invoke("log_frontend", { level: "info", source: "mode", msg: `Mode changed to ${m}` }).catch(() => {});
  try {
    const c = await api.getConfig();
    await api.saveConfig({ ...c, economy_mode: m === "economy" });
    // Power: deixa o modelo de IA pronto, como na abertura do app
    const model = localStorage.ollamaModel;
    if (m === "power" && model) invoke("ollama_warm", { model }).catch(() => {});
  } catch (e) {
    apply(prev);
    throw e;
  }
}
