import { Device, LIGHT_CATEGORIES, switchCode } from "./api";

export type Action = { device: Device; code: string; value: unknown };
export type ParseResult = { actions: Action[]; summary: string } | { error: string };

const norm = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9% ]/g, " ");
const singular = (w: string) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);

const ON = /^(acend|lig|abr|ativ)/;
const OFF = /^(apag|deslig|fech|desativ)/;
const STOP = new Set(["a", "o", "as", "os", "da", "do", "das", "dos", "de", "na", "no", "nas", "nos", "em", "e", "por", "favor", "pra", "para", "por favor", "me", "voce", "quero", "que"]);
const LIGHT_WORDS = new Set(["luz", "luze", "lampada", "lamp", "iluminacao"]);
const ALL_WORDS = new Set(["tudo", "toda", "todo"]);

/** Interpreta comandos em português, ex: "acenda as luzes da sala", "desligue a tomada do quarto". */
export function parseCommand(text: string, devices: Device[]): ParseResult {
  const words = norm(text).split(/\s+/).filter(Boolean);
  const verb = words.find((w) => ON.test(w) || OFF.test(w));
  if (!verb) return { error: 'Não entendi a ação. Tente "acenda…", "apague…", "ligue…" ou "desligue…".' };
  const on = ON.test(verb);

  const rest = words.filter((w) => w !== verb && !STOP.has(w)).map(singular);
  const wantsLight = rest.some((w) => LIGHT_WORDS.has(w));
  const wantsAll = rest.some((w) => ALL_WORDS.has(w));
  const terms = rest.filter((w) => !LIGHT_WORDS.has(w) && !ALL_WORDS.has(w));

  const candidates = devices.filter((d) => {
    if (d.category === "cl" || d.category === "clkg") return !wantsLight;
    if (!switchCode(d)) return false;
    return !wantsLight || LIGHT_CATEGORIES.includes(d.category);
  });

  let matched: Device[];
  if (terms.length) {
    const scored = candidates.map((d) => {
      const nameWords = norm(d.name).split(/\s+/).map(singular);
      const score = terms.filter((t) => nameWords.some((n) => n.startsWith(t) || t.startsWith(n))).length;
      return { d, score };
    });
    const best = Math.max(0, ...scored.map((s) => s.score));
    matched = best > 0 ? scored.filter((s) => s.score === best).map((s) => s.d) : [];
  } else {
    matched = wantsLight || wantsAll ? candidates : [];
  }

  if (!matched.length) return { error: "Não encontrei nenhum dispositivo com esse nome." };

  const actions = matched.map((d) =>
    d.category === "cl" || d.category === "clkg"
      ? { device: d, code: "control", value: on ? "open" : "close" }
      : { device: d, code: switchCode(d)!, value: on },
  );
  const names = matched.map((d) => d.name).join(", ");
  return { actions, summary: `${on ? "Ligando" : "Desligando"}: ${names}` };
}
