/**
 * Cenas de fitas LED "dreamcolor" (função Tuya dreamlight_scene_mode, tipo raw em base64).
 * Formato observado: versão, nº da cena, modo, intervalo, tempo de mudança, opções A/B/C,
 * brilho (0 a 100) e cores de 3 bytes (matiz em 2 bytes, saturação 0 a 100).
 */
export type DreamColor = { h: number; s: number };
export type DreamScene = {
  id: string;
  name: string;
  /** Modo de transição do aparelho; 10 é o animado usado pelo Smart Life. */
  mode: number;
  /** 0 a 100 */
  speed: number;
  /** 0 a 100 */
  bright: number;
  colors: DreamColor[];
  flags?: number;
  /** Cena copiada do aparelho: reenviada byte a byte. */
  raw?: string;
  custom?: boolean;
};

const STORE = "dreamScenes";
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, Math.round(n)));

export function encodeScene(sc: DreamScene, num = 1): string {
  if (sc.raw) return sc.raw;
  const speed = clamp(sc.speed, 1, 100);
  const bytes = [1, num & 255, sc.mode & 255, speed, speed, sc.flags ?? 0xe0, 0, 0, clamp(sc.bright, 1, 100)];
  for (const c of sc.colors.slice(0, 8)) {
    const h = clamp(c.h, 0, 360);
    bytes.push(h >> 8, h & 255, clamp(c.s, 0, 100));
  }
  return btoa(String.fromCharCode(...bytes));
}

export function decodeScene(raw: string): Omit<DreamScene, "id" | "name"> | null {
  try {
    const b = Array.from(atob(raw), (ch) => ch.charCodeAt(0));
    if (b.length < 12) return null;
    const colors: DreamColor[] = [];
    for (let i = 9; i + 2 < b.length; i += 3) colors.push({ h: (b[i] << 8) | b[i + 1], s: b[i + 2] });
    return { mode: b[2], speed: b[3], flags: b[5], bright: b[8], colors };
  } catch {
    return null;
  }
}

const sc = (id: string, name: string, speed: number, colors: [number, number][]): DreamScene => ({
  id, name, mode: 10, speed, bright: 100, colors: colors.map(([h, s]) => ({ h, s })),
});

/** Catálogo próprio, inspirado nas categorias do Smart Life (paisagens, vida, festas, humor). */
export const DREAM_PRESETS: DreamScene[] = [
  sc("glacier", "Azul glacial", 70, [[193, 97], [180, 48], [181, 82], [196, 99]]),
  sc("aurora", "Aurora", 60, [[200, 100], [185, 90], [150, 100], [130, 100]]),
  sc("clouds", "Mar de nuvens", 55, [[55, 100], [30, 100], [220, 100], [280, 90]]),
  sc("fireworks", "Fogos no mar", 75, [[180, 100], [320, 100], [300, 100], [270, 100]]),
  sc("ocean", "Oceano", 50, [[200, 100], [215, 100], [190, 80], [230, 100]]),
  sc("forest", "Floresta", 45, [[100, 100], [130, 90], [80, 80], [150, 100]]),
  sc("sunset", "Pôr do sol", 40, [[10, 100], [30, 100], [345, 90], [280, 80]]),
  sc("fire", "Fogueira", 85, [[0, 100], [15, 100], [30, 100], [45, 100]]),
  sc("rainbow-dream", "Arco-íris", 70, [[0, 100], [60, 100], [120, 100], [180, 100], [240, 100], [300, 100]]),
  sc("party-dream", "Festa", 95, [[0, 100], [120, 100], [240, 100], [60, 100], [300, 100]]),
  sc("christmas", "Natal", 60, [[0, 100], [120, 100], [0, 100], [45, 100]]),
  sc("romance-dream", "Romântico", 30, [[340, 85], [320, 70], [0, 80], [300, 60]]),
  sc("relax-dream", "Relaxar", 20, [[260, 60], [230, 50], [30, 60], [280, 50]]),
];

export function loadCustomScenes(): DreamScene[] {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function saveCustomScenes(list: DreamScene[]) {
  localStorage.setItem(STORE, JSON.stringify(list));
}

/** Cena copiada do valor atual do aparelho. */
export function sceneFromRaw(raw: string, name: string): DreamScene | null {
  const d = decodeScene(raw);
  return d ? { ...d, id: `custom-${Date.now()}`, name, raw, custom: true } : null;
}

/**
 * Modos de transição. Só o 10 (fluxo) foi confirmado no aparelho; os demais seguem a tabela
 * do protocolo Tuya para fitas "symphony" e precisam de teste físico.
 */
export const DREAM_MODES = [
  { id: 0, key: "static" },
  { id: 1, key: "jump" },
  { id: 2, key: "breath" },
  { id: 3, key: "blink" },
  { id: 10, key: "flow" },
  { id: 11, key: "rainbow" },
] as const;

/** Byte de opções A: bit 7 segmentado, bit 6 repetição, bit 5 direção (inferido do valor 0xe0 do Smart Life). */
const SEGMENTED = 0x80, LOOP = 0x40, FORWARD = 0x20;
export const isSegmented = (sc: DreamScene) => ((sc.flags ?? 0xe0) & SEGMENTED) !== 0;
export const isReverse = (sc: DreamScene) => ((sc.flags ?? 0xe0) & FORWARD) === 0;
export const makeFlags = (segmented: boolean, reverse: boolean) => (segmented ? SEGMENTED : 0) | LOOP | (reverse ? 0 : FORWARD);

/** Nova cena editável (sem raw, para ser codificada a partir dos campos). */
export function blankScene(name: string): DreamScene {
  return { id: `custom-${Date.now()}`, name, mode: 10, speed: 60, bright: 100, flags: 0xe0, colors: [{ h: 0, s: 100 }, { h: 120, s: 100 }, { h: 240, s: 100 }], custom: true };
}

/** Instrução de sistema para a IA montar um padrão; a resposta passa por parseAiScene. */
export function aiScenePrompt(lang: string): string {
  return `You design animated patterns for an addressable RGB LED strip. Reply only in JSON: {"name":"short name in ${lang}","mode":"static|jump|breath|blink|flow|rainbow","speed":0-100,"bright":1-100,"segmented":true|false,"reverse":true|false,"colors":[{"h":0-360,"s":0-100}]}. Use 1 to 8 colors that match the request (h is the hue in degrees, s is the saturation; s below 30 looks whitish). flow moves the colors along the strip, jump switches between them, breath fades in and out, blink flashes, static holds them, rainbow cycles all hues. If the request is not about light colors or patterns, reply {"error":"short explanation in ${lang}"}.`;
}

/** Valida e normaliza a resposta da IA; lança erro com a explicação dela quando não houver padrão. */
export function parseAiScene(text: string, fallbackName: string): DreamScene {
  const v = JSON.parse(text);
  if (typeof v.error === "string" && !Array.isArray(v.colors)) throw new Error(v.error);
  const colors: DreamColor[] = (Array.isArray(v.colors) ? v.colors : [])
    .map((c: { h?: unknown; s?: unknown }) => ({ h: clamp(Number(c?.h) || 0, 0, 360), s: clamp(c?.s == null ? 100 : Number(c.s) || 0, 0, 100) }))
    .slice(0, 8);
  if (!colors.length) throw new Error("no colors");
  const mode = DREAM_MODES.find((m) => m.key === v.mode)?.id ?? 10;
  return {
    id: `custom-${Date.now()}`,
    name: typeof v.name === "string" && v.name.trim() ? v.name.trim().slice(0, 40) : fallbackName,
    mode,
    speed: clamp(Number(v.speed) || 50, 1, 100),
    bright: clamp(Number(v.bright) || 100, 1, 100),
    flags: makeFlags(v.segmented !== false, v.reverse === true),
    colors,
    custom: true,
  };
}

/** Cor CSS de uma cor de cena, para os pontos de pré-visualização. */
export const dotColor = (c: DreamColor) => `hsl(${c.h} ${c.s}% ${70 - c.s * 0.2}%)`;
