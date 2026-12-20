import { Device, LIGHT_CATEGORIES, Room } from "./api";
import { EFFECTS, Intent } from "./devices";
import { DREAM_PRESETS, DreamScene, loadCustomScenes } from "./dreamlight";
import { getLang, t } from "./i18n";

/**
 * Interpretador de comandos em pt, en, es, fr, de e it.
 * Texto → intenção (o que fazer) + alvos (quais aparelhos). A execução fica em devices.ts.
 */
export type Parsed =
  | { kind: "action"; intent: Intent; targets: Device[]; summary: string }
  | { kind: "query"; targets: Device[] }
  | { error: string; unknownCommand?: boolean };

/** Minúsculas, sem acentos (á→a, ö→o, ñ→n…). Mantém números, % e ?. */
export const norm = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").replace(/[^a-z0-9%?,. ]/g, " ");
const singular = (w: string) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
const sceneWords = (s: string) => norm(s).replace(/[?,.]/g, " ").split(/\s+/).filter(Boolean);

// ---------- Vocabulário ----------
const ON_PREFIX = ["acend", "lig", "abr", "ativ", "open", "enabl", "activat", "start", "enciend", "encend", "prend", "activ", "allum", "ouvr", "einschalt", "anschalt", "offn", "aktivier", "accend", "apri", "attiv"];
const ON_EXACT = ["on", "an", "ein"];
const OFF_PREFIX = ["apag", "deslig", "fech", "desativ", "clos", "shut", "disabl", "deactivat", "cierr", "desactiv", "etein", "ferm", "ausschalt", "abschalt", "schlies", "schliess", "deaktivier", "spegn", "chiud", "disattiv"];
const OFF_EXACT = ["off", "aus"];
const UP = ["aument", "increas", "brighter", "raise", "sub", "augment", "erhoh", "heller", "alz"];
const DOWN = ["diminu", "decreas", "reduz", "dimm", "darker", "baix", "lower", "baj", "reduc", "redui", "dunkler", "verringer", "abbass", "ridu"];
const MAX_W = ["maximo", "max", "maximum", "massimo", "total"];
const MIN_W = ["minimo", "min", "minimum"];
const HALF_W = ["metade", "meio", "half", "mitad", "medio", "moitie", "halb", "meta"];
const DEGREE_W = ["grau", "graus", "degree", "degrees", "grado", "grados", "degre", "degres", "grad", "gradi"];
const QUESTION_START = ["esta", "estao", "ta", "is", "are", "est", "ist", "sind", "sono", "e", "como", "how", "wie", "quanto", "qual", "what"];

const STOP = new Set([
  "a", "o", "as", "os", "da", "do", "das", "dos", "de", "na", "no", "nas", "nos", "em", "e", "por", "favor", "pra", "para", "me", "voce", "quero", "que", "deixa", "deixe", "coloca", "coloque", "poe", "ponha", "com", "cor", "luz",
  "the", "turn", "switch", "please", "in", "of", "my", "and", "to", "set", "make", "at", "color", "colour", "with",
  "el", "la", "los", "las", "del", "en", "y", "mi", "pon", "pone", "al",
  "le", "les", "du", "des", "dans", "s", "il", "vous", "plait", "et", "mon", "ma", "mes", "mets", "met", "couleur",
  "der", "die", "das", "dem", "den", "im", "bitte", "schalte", "mach", "mache", "und", "auf", "farbe",
  "lo", "i", "gli", "della", "dello", "delle", "nel", "nella", "per", "favore", "metti", "colore",
  "brilho", "brightness", "brillo", "luminosite", "helligkeit", "luminosita", "intensidade", "intensity", "porcento", "percent", "prozent", "cento", "pour",
  "modo", "mode", "modus", "temperatura", "temperature", "ligado", "ligada", "desligado", "desligada", "aceso", "acesa", "apagado", "apagada",
]);
const LIGHT_WORDS = new Set(["luz", "luze", "lampada", "iluminacao", "light", "lamp", "lampara", "luce", "lumiere", "lampe", "licht", "lichter", "beleuchtung", "luci"]);
const ALL_WORDS = new Set(["tudo", "toda", "todo", "all", "every", "everything", "tout", "toute", "tou", "alle", "allen", "tutto", "tutte", "tutti"]);

/** Cômodos/objetos em vários idiomas → mesma chave (a primeira), para "kitchen" achar "Cozinha". */
const SYNONYMS: string[][] = [
  ["sala", "living", "lounge", "salon", "wohnzimmer", "soggiorno", "salotto"],
  ["quarto", "bedroom", "dormitorio", "habitacion", "recamara", "chambre", "schlafzimmer", "camera"],
  ["cozinha", "kitchen", "cocina", "cuisine", "kuche", "kueche", "cucina"],
  ["banheiro", "bathroom", "bano", "salle", "bain", "badezimmer", "bad", "bagno"],
  ["escritorio", "office", "oficina", "despacho", "bureau", "buro", "arbeitszimmer", "ufficio", "studio"],
  ["garagem", "garage", "garaje"],
  ["varanda", "balcony", "porch", "balcon", "terraza", "terrasse", "balkon", "balcone", "terrazzo"],
  ["jardim", "garden", "yard", "jardin", "garten", "giardino"],
  ["corredor", "hallway", "hall", "pasillo", "couloir", "flur", "corridoio"],
  ["entrada", "entrance", "entry", "entree", "eingang", "ingresso"],
  ["tomada", "plug", "socket", "outlet", "enchufe", "prise", "steckdose", "presa"],
  ["cortina", "curtain", "blind", "persiana", "rideau", "vorhang", "tenda"],
  ["ventilador", "fan", "ventilateur", "ventilator", "ventilatore"],
  ["ar", "ac", "air", "aire", "clim", "climatiseur", "klima", "klimaanlage", "condizionatore", "condicionado", "conditioner"],
  ["fita", "strip", "tira", "ruban", "streifen", "striscia"],
];
const CANON = new Map<string, string>(SYNONYMS.flatMap((g) => g.map((w) => [w, g[0]] as [string, string])));
const canon = (w: string) => CANON.get(w) ?? CANON.get(singular(w)) ?? singular(w);

/** Cores (h, s) em vários idiomas. */
const COLORS: [string[], number, number][] = [
  [["vermelho", "vermelha", "red", "rojo", "roja", "rouge", "rot", "rote", "rosso", "rossa"], 0, 100],
  [["laranja", "orange", "naranja", "arancione", "arancio"], 28, 100],
  [["amarelo", "amarela", "yellow", "amarillo", "amarilla", "jaune", "gelb", "giallo", "gialla"], 52, 100],
  [["verde", "green", "vert", "verte", "grun", "grune"], 120, 100],
  [["ciano", "turquesa", "cyan", "cian", "turquoise", "turchese", "agua"], 180, 100],
  [["azul", "blue", "bleu", "bleue", "blau", "blaue", "blu"], 230, 100],
  [["roxo", "roxa", "violeta", "lilas", "purple", "violet", "morado", "morada", "purpura", "lila", "viola"], 275, 100],
  [["rosa", "pink", "rosado", "rose"], 320, 70],
  [["magenta", "fucsia", "fuchsia"], 300, 100],
];
const WHITE_W = ["branco", "branca", "white", "blanco", "blanca", "blanc", "blanche", "weiss", "weisse", "bianco", "bianca"];
const WARM_W = ["quente", "morna", "amarelada", "aconchegante", "warm", "calida", "calido", "chaude", "chaud", "warme", "warmes", "calda", "caldo"];
const COOL_W = ["fria", "frio", "cold", "cool", "froide", "froid", "kalt", "kalte", "kuhl", "kuhle", "fredda", "freddo", "azulada"];
const NEUTRAL_W = ["neutra", "neutro", "neutral", "neutre", "neutrale"];

/** Efeitos: palavras → chave em EFFECTS. */
const EFFECT_W: Record<string, string[]> = {
  party: ["festa", "party", "fiesta", "fete", "balada"],
  rainbow: ["arcoiris", "arco", "rainbow", "arc", "regenbogen", "arcobaleno"],
  reading: ["leitura", "ler", "reading", "read", "lectura", "leer", "lecture", "lire", "lesen", "lettura", "leggere"],
  work: ["trabalho", "trabalhar", "estudo", "work", "study", "trabajo", "travail", "arbeit", "lavoro", "foco", "focus"],
  relax: ["relax", "relaxar", "relaxante", "relaxing", "relajar", "relajante", "detente", "entspannung", "entspannen", "rilassante", "rilassarsi"],
  night: ["noite", "dormir", "night", "sleep", "noche", "nuit", "nacht", "schlafen", "notte"],
  movie: ["cinema", "filme", "movie", "film", "cine", "pelicula", "kino"],
  romance: ["romantico", "romantica", "romantic", "romantique", "romantisch"],
};
const EFFECT_WORD = new Map<string, string>(Object.entries(EFFECT_W).flatMap(([k, ws]) => ws.map((w) => [w, k] as [string, string])));
const COLOR_WORD = new Map<string, { h: number; s: number }>(COLORS.flatMap(([ws, h, s]) => ws.map((w) => [w, { h, s }] as [string, { h: number; s: number }])));

const starts = (w: string, list: string[]) => list.some((p) => w.startsWith(p));
function verbOf(w: string): "on" | "off" | null {
  if (OFF_EXACT.includes(w) || starts(w, OFF_PREFIX)) return "off";
  if (ON_EXACT.includes(w) || starts(w, ON_PREFIX)) return "on";
  return null;
}
const isCurtain = (d: Device) => d.category === "cl" || d.category === "clkg";

/** Palavras que não identificam aparelho (verbos, cores, números…). */
function isKeyword(w: string) {
  return (
    STOP.has(w) || verbOf(w) !== null || COLOR_WORD.has(w) || EFFECT_WORD.has(w) || /^\d/.test(w) ||
    [...WHITE_W, ...WARM_W, ...COOL_W, ...NEUTRAL_W, ...MAX_W, ...MIN_W, ...HALF_W, ...DEGREE_W].includes(w) ||
    starts(w, UP) || starts(w, DOWN)
  );
}

export function parseIntent(text: string): { intent: Intent; query: boolean; wantsLight: boolean; wantsAll: boolean; terms: string[] } {
  const ws = words(text);
  const intent: Intent = {};
  const isNoun = (w: string) => LIGHT_WORDS.has(singular(w)) || ALL_WORDS.has(singular(w));

  const verb = ws.find((w) => !isNoun(w) && verbOf(w));
  if (verb) intent.power = verbOf(verb) === "on";

  // Números: "50%", "em 50", "22 graus"
  const nums = [...norm(text).matchAll(/(\d{1,3})(?:[.,]\d)?\s*(%|graus?|degrees?|grados?|degres?|grad[io]?)?/g)];
  for (const m of nums) {
    const n = Number(m[1]);
    const unit = m[2] ?? "";
    if (/^(grau|degree|grado|degre|grad)/.test(unit) || (n >= 16 && n <= 32 && ws.some((w) => DEGREE_W.includes(w)))) intent.temperature = n;
    else if (n <= 100) intent.brightness = n; // vira posição para cortinas
  }
  if (ws.some((w) => HALF_W.includes(w))) intent.brightness = 50;
  if (ws.some((w) => MAX_W.includes(w))) intent.brightness = 100;
  if (ws.some((w) => MIN_W.includes(w))) intent.brightness = 5;
  if (intent.brightness === undefined) {
    if (ws.some((w) => starts(w, UP))) intent.brightnessDelta = 25;
    else if (ws.some((w) => starts(w, DOWN))) intent.brightnessDelta = -25;
  }

  for (const w of ws) {
    const c = COLOR_WORD.get(w);
    if (c) intent.color = c;
    const fx = EFFECT_WORD.get(w);
    if (fx) intent.effect = fx;
  }
  if (ws.some((w) => WARM_W.includes(w))) intent.white = 0;
  else if (ws.some((w) => COOL_W.includes(w))) intent.white = 100;
  else if (ws.some((w) => NEUTRAL_W.includes(w) || WHITE_W.includes(w)) && !intent.color) intent.white = 50;
  if (intent.white !== undefined) delete intent.color;

  const query = text.trim().endsWith("?") || QUESTION_START.includes(ws[0] ?? "");
  const rest = ws.map(singular);
  return {
    intent,
    query,
    wantsLight: rest.some((w) => LIGHT_WORDS.has(w)),
    wantsAll: rest.some((w) => ALL_WORDS.has(w)),
    terms: ws.filter((w) => !isKeyword(w) && !isNoun(w)).map(canon),
  };
}

/** Escolhe os aparelhos: cômodo pelo nome, senão aparelhos pelo nome, senão "todas as luzes". */
function resolveTargets(devices: Device[], rooms: Room[], terms: string[], wantsLight: boolean, wantsAll: boolean): Device[] {
  const lightOk = (d: Device) => !wantsLight || LIGHT_CATEGORIES.includes(d.category);
  const score = (name: string) => {
    const nameWords = norm(name).replace(/[?,.]/g, " ").split(/\s+/).map(canon);
    return terms.filter((t) => nameWords.some((n) => n.startsWith(t) || t.startsWith(n))).length;
  };

  if (terms.length) {
    // Cômodo tem prioridade ("apaga a sala")
    const roomScores = rooms.map((r) => ({ r, s: score(r.name) })).filter((x) => x.s > 0);
    if (roomScores.length) {
      const best = Math.max(...roomScores.map((x) => x.s));
      const ids = new Set(roomScores.filter((x) => x.s === best).flatMap((x) => x.r.device_ids));
      const inRoom = devices.filter((d) => ids.has(d.id) && lightOk(d));
      // Se ainda sobram termos ("luz da cama no quarto"), filtra dentro do cômodo
      const refined = inRoom.map((d) => ({ d, s: score(d.name) }));
      const top = Math.max(0, ...refined.map((x) => x.s));
      if (top > best) return refined.filter((x) => x.s === top).map((x) => x.d);
      if (inRoom.length) return inRoom;
    }
    const scored = devices.filter(lightOk).map((d) => ({ d, s: score(d.name) }));
    const best = Math.max(0, ...scored.map((x) => x.s));
    return best > 0 ? scored.filter((x) => x.s === best).map((x) => x.d) : [];
  }
  return wantsLight || wantsAll ? devices.filter((d) => lightOk(d) && (wantsAll || LIGHT_CATEGORIES.includes(d.category))) : [];
}

function describe(intent: Intent, names: string): string {
  const parts: string[] = [];
  if (intent.effect) parts.push(t("cmd.mode", { name: EFFECTS[intent.effect] ? t(EFFECTS[intent.effect].label) : intent.effect }));
  if (intent.color) parts.push(t("cmd.colorChanged"));
  if (intent.white !== undefined) parts.push(intent.white < 30 ? t("cmd.warmWhite") : intent.white > 70 ? t("cmd.coolWhite") : t("cmd.neutralWhite"));
  if (intent.brightness !== undefined) parts.push(`${intent.brightness}%`);
  if (intent.brightnessDelta !== undefined) parts.push(intent.brightnessDelta > 0 ? t("cmd.brighter") : t("cmd.dimmer"));
  if (intent.temperature !== undefined) parts.push(`${intent.temperature} °C`);
  if (intent.position !== undefined) parts.push(t("cmd.openPct", { n: intent.position }));
  if (!parts.length && intent.power !== undefined) return t(intent.power ? "cmd.turnedOn" : "cmd.turnedOff", { names });
  return `${names}: ${parts.join(", ")}`;
}

export function lightGroups(devices: Device[], rooms: Room[]) {
  const lights = devices.filter(d => LIGHT_CATEGORIES.includes(d.category));
  return [
    ...rooms.map(r => ({ name: t("cmd.roomLights", { room: r.name }), targets: lights.filter(d => r.device_ids.includes(d.id)) })),
    ...lights.map(d => ({ name: d.name, targets: [d] })),
  ].filter(g => g.targets.length);
}

export function readSuggestion(raw: string, groups: ReturnType<typeof lightGroups>) {
  const invalid = t("cmd.invalidSuggestion");
  let data;
  try { data = JSON.parse(raw); } catch { throw Error(invalid); }
  if (!data || typeof data !== "object") throw Error(invalid);
  if (typeof data.answer === "string" && data.answer.trim() && Object.keys(data).length === 1)
    return data.answer.trim();
  const { target, action } = data;
  if (Object.keys(data).length !== 2 || !Number.isInteger(target) || !groups[target]) throw Error(invalid);
  const { targets, name } = groups[target];
  const intent: Intent = {};
  if (action === "on" || action === "off") intent.power = action === "on";
  else if (typeof action === "string" && ["movie", "relax", "night", "reading", "work", "romance"].includes(action))
    intent.effect = action;
  else if (Number.isInteger(action) && action >= 1 && action <= 100) intent.brightness = action;
  else throw Error(invalid);
  const names = targets.map(d => d.name).join(", ");
  return { targets, intent, summary: describe(intent, name === names ? name : name + " (" + names + ")") };
}

export function clockAnswer(text: string, now = new Date()) {
  const q = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/[?!.]+$/, "");
  if (/^(que horas?( sao| e)?|qual (e )?a hora)( agora)?$/.test(q))
    return now.toLocaleTimeString(getLang(), { hour: "2-digit", minute: "2-digit" });
  if (/^(que dia e hoje|qual (e )?a data( de hoje)?|data de hoje|que dia da semana e hoje)$/.test(q))
    return now.toLocaleDateString(getLang(), { dateStyle: "full" });
  return smallTalk(q, now);
}

/** Cumprimentos, agradecimentos e despedidas respondidos sem IA. `q` já normalizado. */
function smallTalk(q: string, now: Date) {
  const s = q.replace(/[,!.?]/g, " ").replace(/\s+/g, " ").trim();
  if (/^(oi|ola|opa|e ai|eai|hey|alo)( tudo (bem|bom|certo))?$/.test(s) ||
      /^(bom dia|boa tarde|boa noite)$/.test(s)) {
    // Responde com a saudação que o usuário disse; sem saudação ("oi"), pela hora (madrugada é noite)
    const h = now.getHours();
    const said = /^bom dia/.test(s) ? "cmd.goodMorning" : /^boa tarde/.test(s) ? "cmd.goodAfternoon" : /^boa noite/.test(s) ? "cmd.goodEvening" : null;
    const period = t(said ?? (h >= 5 && h < 12 ? "cmd.goodMorning" : h >= 12 && h < 18 ? "cmd.goodAfternoon" : "cmd.goodEvening"));
    return t(/tudo/.test(s) ? "cmd.greetAllGood" : "cmd.greet", { period });
  }
  if (/^(muito )?(obrigad[oa]|valeu|vlw|brigad[oa])( (mesmo|demais))?$/.test(s)) return t("cmd.welcome");
  if (/^(tchau|ate (mais|logo|amanha|depois)|falou|flw|adeus|boa noite tchau)$/.test(s)) return t("cmd.bye");
}

/** Apelidos extras das cenas prontas (palavras já normalizadas). */
const SCENE_ALIASES: Record<string, string[]> = {
  glacier: ["artico", "artica", "polar", "gelo", "gelado", "arctic", "ice"],
  ocean: ["mar", "sea"],
  fire: ["fogo", "lareira", "fire"],
  sunset: ["entardecer", "sunset"],
};
const SCENE_TRIGGER = ["cena", "cenas", "scene", "escena", "scena", "szene", "modo"];
const words = (s: string) => norm(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2);

/** Procura uma cena de fita dreamcolor citada no texto (personalizadas primeiro). */
export function matchDreamScene(text: string): DreamScene | null {
  const tw = new Set(sceneWords(text));
  const triggered = [...tw].some((w) => SCENE_TRIGGER.includes(w));
  let best: { sc: DreamScene; score: number } | null = null;
  for (const sc of [...loadCustomScenes(), ...DREAM_PRESETS]) {
    const names = [sc.name, sc.custom ? "" : t(`dream.${sc.id}`)].filter(Boolean);
    let score = 0;
    for (const n of names) {
      const nw = sceneWords(n);
      const hits = nw.filter((w) => tw.has(w)).length;
      if (nw.length && hits === nw.length) score = Math.max(score, 2 + hits);
      else if (triggered && hits) score = Math.max(score, hits);
    }
    if (triggered && (SCENE_ALIASES[sc.id] ?? []).some((a) => tw.has(a))) score = Math.max(score, 2);
    if (score && (!best || score > best.score)) best = { sc, score };
  }
  return best && (triggered || best.score >= 3) ? best.sc : null;
}

export function parseCommand(text: string, devices: Device[], rooms: Room[] = []): Parsed {
  const scene = matchDreamScene(text);
  if (scene) {
    const lights = devices.filter((d) => LIGHT_CATEGORIES.includes(d.category));
    const named = resolveTargets(lights, rooms, parseIntent(text).terms, false, false);
    const strips = lights.filter((d) => d.category === "dd");
    const targets = named.length ? named : strips.length ? strips : lights;
    if (!targets.length) return { error: t("cmd.noDeviceNamed") };
    const intent: Intent = { dreamScene: scene };
    const label = scene.custom ? scene.name : t(`dream.${scene.id}`);
    return { kind: "action", intent, targets, summary: `${label}: ${targets.map((d) => d.name).join(", ")}` };
  }
  const p = parseIntent(text);
  const targets = resolveTargets(devices, rooms, p.terms, p.wantsLight, p.wantsAll);
  const intent = { ...p.intent };

  if (p.query && intent.power === undefined && !Object.keys(intent).length) {
    if (!targets.length) return { unknownCommand: !p.wantsLight && !p.wantsAll, error: t("cmd.deviceNotFound") };
    return { kind: "query", targets };
  }
  if (!Object.keys(intent).length) return { unknownCommand: true, error: t("cmd.notUnderstood") };
  if (!targets.length) return { error: t("cmd.noDeviceNamed") };

  // Para cortinas, a porcentagem é a abertura
  if (targets.every(isCurtain) && intent.brightness !== undefined) {
    intent.position = intent.power === false ? 100 - intent.brightness : intent.brightness;
    delete intent.brightness;
  }
  return { kind: "action", intent, targets, summary: describe(intent, targets.map((d) => d.name).join(", ")) };
}
