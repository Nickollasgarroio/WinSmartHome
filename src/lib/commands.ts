import { Device, LIGHT_CATEGORIES, switchCode } from "./api";

export type Action = { device: Device; code: string; value: unknown };
export type ParseResult = { actions: Action[]; summary: string } | { error: string };

/** Minúsculas, sem acentos (á→a, ö→o, ñ→n…), só letras/números. */
const norm = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").replace(/[^a-z0-9% ]/g, " ");
const singular = (w: string) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);

/**
 * Vocabulário por idioma (pt, en, es, fr, de, it).
 * Verbos: prefixos; `exact` = palavras curtas que só valem inteiras ("on", "an", "aus"…).
 */
const ON_PREFIX = [
  "acend", "lig", "abr", "ativ", // pt
  "open", "enabl", "activat", "start", // en
  "enciend", "encend", "prend", "activ", // es
  "allum", "ouvr", // fr
  "einschalt", "anschalt", "offn", "aktivier", // de
  "accend", "apri", "attiv", // it
];
const ON_EXACT = ["on", "an", "ein"];
const OFF_PREFIX = [
  "apag", "deslig", "fech", "desativ", // pt
  "clos", "shut", "disabl", "deactivat", // en
  "cierr", "desactiv", // es
  "etein", "ferm", // fr
  "ausschalt", "abschalt", "schlies", "schliess", "deaktivier", // de
  "spegn", "chiud", "disattiv", // it
];
const OFF_EXACT = ["off", "aus"];

const STOP = new Set([
  // pt
  "a", "o", "as", "os", "da", "do", "das", "dos", "de", "na", "no", "nas", "nos", "em", "e", "por", "favor", "pra", "para", "me", "voce", "quero", "que",
  // en
  "the", "turn", "switch", "please", "in", "of", "my", "and", "to", "set",
  // es
  "el", "la", "los", "las", "del", "en", "y", "mi", "pon",
  // fr
  "le", "les", "du", "des", "dans", "s", "il", "vous", "plait", "et", "mon", "ma", "mes",
  // de
  "der", "die", "das", "dem", "den", "im", "bitte", "schalte", "mach", "mache", "und",
  // it
  "il", "lo", "i", "gli", "della", "dello", "delle", "nel", "nella", "per", "favore",
]);

const LIGHT_WORDS = new Set([
  "luz", "luze", "lampada", "iluminacao", // pt (luzes → luze)
  "light", "lamp", // en
  "lampara", "luce", // es (luces → luce)
  "lumiere", "lampe", // fr/de
  "licht", "lichter", "beleuchtung", // de
  "luci", // it
]);
const ALL_WORDS = new Set(["tudo", "toda", "todo", "all", "every", "everything", "tout", "toute", "tou", "alle", "allen", "tutto", "tutte", "tutti"]);

/** Cômodos/objetos em vários idiomas → mesma chave, para "kitchen" achar "Cozinha". */
const ROOMS: string[][] = [
  ["sala", "living", "lounge", "salon", "wohnzimmer", "soggiorno", "salotto"],
  ["quarto", "bedroom", "dormitorio", "habitacion", "recamara", "chambre", "schlafzimmer", "camera"],
  ["cozinha", "kitchen", "cocina", "cuisine", "kuche", "kueche", "cucina"],
  ["banheiro", "bathroom", "bano", "salle", "bain", "badezimmer", "bad", "bagno"],
  ["escritorio", "office", "oficina", "despacho", "bureau", "buro", "arbeitszimmer", "ufficio", "studio"],
  ["garagem", "garage", "garaje", "garage", "garage"],
  ["varanda", "balcony", "porch", "balcon", "terraza", "terrasse", "balkon", "balcone", "terrazzo"],
  ["jardim", "garden", "yard", "jardin", "garten", "giardino"],
  ["corredor", "hallway", "hall", "pasillo", "couloir", "flur", "corridoio"],
  ["entrada", "entrance", "entry", "entree", "eingang", "ingresso"],
  ["tomada", "plug", "socket", "outlet", "enchufe", "prise", "steckdose", "presa"],
  ["cortina", "curtain", "blind", "rideau", "vorhang", "tenda"],
  ["ventilador", "fan", "ventilateur", "ventilator", "ventilatore"],
  ["fita", "strip"],
];
const CANON = new Map<string, string>(ROOMS.flatMap((g) => g.map((w) => [w, g[0]] as [string, string])));
const canon = (w: string) => CANON.get(w) ?? CANON.get(singular(w)) ?? singular(w);

function verbOf(w: string): "on" | "off" | null {
  if (OFF_EXACT.includes(w) || OFF_PREFIX.some((p) => w.startsWith(p))) return "off";
  if (ON_EXACT.includes(w) || ON_PREFIX.some((p) => w.startsWith(p))) return "on";
  return null;
}

/**
 * Interpreta comandos em vários idiomas, ex:
 * "acenda as luzes da sala", "turn off the bedroom light", "apaga la luz de la cocina",
 * "allume la lampe du salon", "schalte das Licht im Wohnzimmer aus", "spegni tutte le luci".
 */
export function parseCommand(text: string, devices: Device[]): ParseResult {
  const words = norm(text).split(/\s+/).filter(Boolean);
  const isNoun = (w: string) => LIGHT_WORDS.has(singular(w)) || ALL_WORDS.has(singular(w));
  const verbWord = words.find((w) => !isNoun(w) && verbOf(w));
  if (!verbWord) return { error: 'Não entendi a ação. Tente "acenda…", "apague…", "turn on…", "turn off…".' };
  const on = verbOf(verbWord) === "on";

  const rest = words.filter((w) => w !== verbWord && !STOP.has(w) && !(verbOf(w) && !isNoun(w))).map(singular);
  const wantsLight = rest.some((w) => LIGHT_WORDS.has(w));
  const wantsAll = rest.some((w) => ALL_WORDS.has(w));
  const terms = rest.filter((w) => !LIGHT_WORDS.has(w) && !ALL_WORDS.has(w)).map(canon);

  const isCurtain = (d: Device) => d.category === "cl" || d.category === "clkg";
  const candidates = devices.filter((d) => {
    if (isCurtain(d)) return !wantsLight;
    if (!switchCode(d)) return false;
    return !wantsLight || LIGHT_CATEGORIES.includes(d.category);
  });

  let matched: Device[];
  if (terms.length) {
    const scored = candidates.map((d) => {
      const nameWords = norm(d.name).split(/\s+/).map(canon);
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
    isCurtain(d) ? { device: d, code: "control", value: on ? "open" : "close" } : { device: d, code: switchCode(d)!, value: on },
  );
  const names = matched.map((d) => d.name).join(", ");
  return { actions, summary: `${on ? "Ligando" : "Desligando"}: ${names}` };
}
