/**
 * Internacionalização da interface. Idioma padrão: o do sistema; troca manual nas Configurações.
 * Dicionários planos em src/locales/<idioma>.json (os mesmos lidos pelo Rust); faltando uma chave, vale o inglês.
 */
import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import en from "../locales/en.json";
import ptBR from "../locales/pt-BR.json";
import es from "../locales/es.json";
import fr from "../locales/fr.json";
import de from "../locales/de.json";
import it from "../locales/it.json";
import ru from "../locales/ru.json";
import zhCN from "../locales/zh-CN.json";
import ja from "../locales/ja.json";

type Dict = Record<string, string>;
export type Lang = "en" | "pt-BR" | "es" | "fr" | "de" | "it" | "ru" | "zh-CN" | "ja";

export const LANGUAGES: { code: Lang; name: string }[] = [
  { code: "en", name: "English" },
  { code: "pt-BR", name: "Português (Brasil)" },
  { code: "es", name: "Español" },
  { code: "fr", name: "Français" },
  { code: "de", name: "Deutsch" },
  { code: "it", name: "Italiano" },
  { code: "ru", name: "Русский" },
  { code: "zh-CN", name: "简体中文" },
  { code: "ja", name: "日本語" },
];

const DICTS: Record<Lang, Dict> = { en, "pt-BR": ptBR, es, fr, de, it, ru, "zh-CN": zhCN, ja };
const STORE = "uiLanguage";

/** Idioma suportado mais próximo de um código BCP 47 (ex: pt-PT → pt-BR, zh-TW → zh-CN). */
export function matchLang(tag: string): Lang {
  const t = tag.toLowerCase();
  const exact = LANGUAGES.find((l) => l.code.toLowerCase() === t);
  if (exact) return exact.code;
  const base = t.split("-")[0];
  return LANGUAGES.find((l) => l.code.toLowerCase().split("-")[0] === base)?.code ?? "en";
}

export const systemLang = (): Lang => matchLang(navigator.languages?.[0] ?? navigator.language ?? "en");

/** Preferência salva: "system" ou um código de idioma. */
export const getPreference = () => localStorage.getItem(STORE) ?? "system";
const resolve = (pref: string): Lang => (pref === "system" ? systemLang() : matchLang(pref));

let lang: Lang = resolve(getPreference());
const listeners = new Set<() => void>();

function apply(next: Lang) {
  lang = next;
  document.documentElement.lang = next;
  listeners.forEach((f) => f());
  invoke("set_ui_language", { lang: next }).catch(() => {});
}

export function setPreference(pref: string) {
  localStorage.setItem(STORE, pref);
  apply(resolve(pref));
}

// Outras janelas (card flutuante) acompanham a troca.
window.addEventListener("storage", (e) => {
  if (e.key === STORE) apply(resolve(getPreference()));
});

export const getLang = () => lang;

/** Texto traduzido; `{nome}` é trocado por vars.nome. */
export function t(key: string, vars?: Record<string, string | number>): string {
  let s = DICTS[lang][key] ?? (en as Dict)[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/** Re-renderiza o componente quando o idioma muda. */
export function useLang(): Lang {
  return useSyncExternalStore((f) => (listeners.add(f), () => listeners.delete(f)), () => lang);
}

/** Avisa o Rust do idioma inicial (bandeja e mensagens do backend). */
export function initI18n() {
  apply(lang);
}
