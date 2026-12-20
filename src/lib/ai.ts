import { invoke } from "@tauri-apps/api/core";
import { api, AppConfig } from "./api";
import { getLang, LANGUAGES } from "./i18n";
import { log } from "./logger";

export type Provider = "ollama" | "gemini" | "groq" | "openai" | "anthropic";
export type AiSelection = { provider: Provider; model: string };

/** Provedores na ordem da tela; `free` = chave gratuita. */
export const PROVIDERS: { id: Provider; free: boolean; keyUrl?: string }[] = [
  { id: "ollama", free: true },
  { id: "gemini", free: true, keyUrl: "https://aistudio.google.com/apikey" },
  { id: "groq", free: true, keyUrl: "https://console.groq.com/keys" },
  { id: "openai", free: false, keyUrl: "https://platform.openai.com/api-keys" },
  { id: "anthropic", free: false, keyUrl: "https://platform.claude.com/settings/keys" },
];

/** Modelo sugerido quando o usuário ainda não escolheu (o primeiro da lista que casar). */
const PREFERRED: Record<string, RegExp[]> = {
  gemini: [/flash$/, /flash/],
  groq: [/llama-3\.3-70b/, /llama/],
  openai: [/mini$/, /mini/],
  anthropic: [/^claude-opus-5-5$/],
};

export function suggestModel(provider: string, models: string[]) {
  for (const re of PREFERRED[provider] ?? []) {
    const m = models.find((x) => re.test(x));
    if (m) return m;
  }
  return models[0] ?? "";
}

/** Provedor e modelo em uso, ou null se a IA estiver desativada (sem modelo). */
export function selectionOf(cfg: Pick<AppConfig, "ai_provider" | "ai_models">): AiSelection | null {
  const provider = (cfg.ai_provider || "ollama") as Provider;
  const model = provider === "ollama" ? localStorage.ollamaModel || "" : cfg.ai_models?.[provider] || "";
  return model ? { provider, model } : null;
}

export async function aiSelection() {
  const cfg = await api.getConfig().catch(() => null);
  return cfg ? selectionOf(cfg) : null;
}

export const langName = () => LANGUAGES.find((l) => l.code === getLang())?.name ?? "English";

/** Pedido ao assistente (resposta em JSON: sugestão de luz ou resposta). */
export function aiAsk(sel: AiSelection, prompt: string, groups: string[], context = "") {
  log("info", "ai", `Assistant request via ${sel.provider}`);
  return invoke<string>("ai_ask", { ...sel, prompt, groups, context });
}

/** Texto livre (ex.: resumo de notícias). */
export function aiComplete(sel: AiSelection, system: string, prompt: string) {
  log("info", "ai", `Text request via ${sel.provider}`);
  return invoke<string>("ai_complete", { ...sel, system, prompt });
}

export const aiKeyStatus = () => invoke<Record<string, boolean>>("ai_key_status");
export const aiSetKey = (provider: string, key: string) => invoke<void>("ai_set_key", { provider, key });
export const aiModels = (provider: string) => invoke<string[]>("ai_models", { provider });
export const aiTest = (provider: string, model: string) => invoke<string>("ai_test", { provider, model });
