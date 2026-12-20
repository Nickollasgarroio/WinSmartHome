import { invoke } from "@tauri-apps/api/core";
import { api } from "./api";
import { aiComplete, langName, selectionOf } from "./ai";
import { getLang, t } from "./i18n";
import { log } from "./logger";

export type Day = { date: string; code: number; max: number; min: number; rain: number };
export type Weather = { place: string; temp: number; feels: number; humidity: number; wind: number; code: number; is_day: boolean; days: Day[] };
export type Headline = { title: string; source: string; link: string };

/** Sem acentos e minúsculo, para casar os pedidos em vários idiomas. */
const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

// "clima de cinema" é pedido de luz, não de previsão: exige palavra de tempo junto
const WEATHER = [
  /\b(previsao do tempo|vai chover|esta chovendo|faz (frio|calor)|temperatura (la fora|de hoje|hoje|amanha|agora))\b/,
  /\b(como (esta|ta|vai estar|fica) o (tempo|clima))\b/, /\b(tempo|clima) (hoje|amanha|agora|la fora)\b/,
  /\b(weather|forecast|will it rain|is it raining|temperature outside)\b/,
  /\b(el tiempo|pronostico|va a llover|esta lloviendo|clima (hoy|manana))\b/,
  /\b(meteo|quel temps|va-t-il pleuvoir|il pleut)\b/, /\b(wetter|regnet es|wird es regnen)\b/,
  /\b(che tempo|piovera|previsioni)\b/, /погод|дожд/, /天气|下雨/, /天気|雨が/,
];
const TOMORROW = /\b(amanha|tomorrow|manana|demain|morgen|domani)\b|завтра|明天|明日/;
const NEWS = /\b(noticias?|news|headlines|manchetes|nouvelles|actualites|nachrichten|notizie)\b|новост|新闻|ニュース/;

export const isWeather = (cmd: string) => WEATHER.some((re) => re.test(plain(cmd)));
export const isNews = (cmd: string) => NEWS.test(plain(cmd));

/** Descrição do código WMO do Open-Meteo. */
export function weatherDesc(code: number) {
  const k = code === 0 ? "clear" : code <= 2 ? "partly" : code === 3 ? "cloudy" : code <= 48 ? "fog" : code <= 57 ? "drizzle"
    : code <= 67 || (code >= 80 && code <= 82) ? "rain" : code <= 77 || code === 85 || code === 86 ? "snow" : "storm";
  return t(`wx.${k}`);
}

/** Clima da cidade dada, ou da salva nas configurações (vazio = automático). */
export async function getWeather(city?: string) {
  const c = city ?? (await api.getConfig()).weather_city ?? "";
  return invoke<Weather>("weather_get", { city: c, lang: getLang() });
}

/** Google Notícias no idioma do app, quando o usuário não configurou feeds. */
export function defaultFeeds(): string[] {
  const map: Record<string, [string, string, string]> = {
    "pt-BR": ["pt-BR", "BR", "BR:pt-419"], en: ["en-US", "US", "US:en"], es: ["es-419", "MX", "MX:es-419"], fr: ["fr", "FR", "FR:fr"],
    de: ["de", "DE", "DE:de"], it: ["it", "IT", "IT:it"], ru: ["ru", "RU", "RU:ru"], "zh-CN": ["zh-CN", "CN", "CN:zh-Hans"], ja: ["ja", "JP", "JP:ja"],
  };
  const [hl, gl, ceid] = map[getLang()] ?? map.en;
  return [`https://news.google.com/rss?hl=${hl}&gl=${gl}&ceid=${ceid}`];
}

async function weatherAnswer(cmd: string) {
  const w = await getWeather();
  const r = (n: number) => Math.round(n);
  if (TOMORROW.test(plain(cmd)) && w.days[1]) {
    const d = w.days[1];
    return t("wx.tomorrow", { place: w.place, desc: weatherDesc(d.code), max: r(d.max), min: r(d.min), rain: d.rain });
  }
  const today = w.days[0];
  return t("wx.now", { place: w.place, desc: weatherDesc(w.code), temp: r(w.temp), feels: r(w.feels), max: r(today?.max ?? w.temp), min: r(today?.min ?? w.temp), rain: today?.rain ?? 0 });
}

async function newsAnswer() {
  const cfg = await api.getConfig();
  const feeds = cfg.news_feeds?.length ? cfg.news_feeds : defaultFeeds();
  const items = await invoke<Headline[]>("news_headlines", { feeds, limit: 10 });
  const sel = selectionOf(cfg);
  if (sel) {
    try {
      const list = items.map((h, i) => `${i + 1}. ${h.title} (${h.source})`).join("\n");
      return await aiComplete(sel, `Summarize these news headlines for a voice assistant in ${langName()}: 3 or 4 short spoken sentences, most important first, no lists, no links, no markdown.`, list);
    } catch (e) {
      log("warn", "news", `AI summary failed, reading headlines: ${e}`);
    }
  }
  return t("news.top", { list: items.slice(0, 3).map((h) => h.title).join(". ") });
}

/** Responde clima e notícias; null se o pedido não for disso. */
export async function infoAnswer(cmd: string): Promise<string | null> {
  try {
    if (isWeather(cmd)) { log("info", "weather", "Weather question"); return await weatherAnswer(cmd); }
    if (isNews(cmd)) { log("info", "news", "News request"); return await newsAnswer(); }
  } catch (e) {
    log("warn", "info", `Info answer failed: ${e}`);
    return String(e);
  }
  return null;
}

/** Contexto para a IA: data e hora, e o clima se sair rápido (cache de 15 min no backend). */
export async function aiContext() {
  const lines = [`Now: ${new Date().toLocaleString(getLang())}`];
  const w = await Promise.race([getWeather().catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 1500))]);
  if (w) lines.push(`Weather in ${w.place}: ${Math.round(w.temp)} C, ${weatherDesc(w.code)}, today ${Math.round(w.days[0]?.min ?? w.temp)} to ${Math.round(w.days[0]?.max ?? w.temp)} C, rain ${w.days[0]?.rain ?? 0}%`);
  return lines.join("\n");
}
