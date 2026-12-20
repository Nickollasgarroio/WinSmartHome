/** Timers, alarmes e lembretes: interpretação dos pedidos em português, sem IA. */

export type ScheduleKind = "timer" | "alarm" | "reminder" | "action";
export type ScheduleItem = { id: string; kind: ScheduleKind; label: string; title: string; due: number; duration: number };

export type ScheduleIntent =
  | { type: "add"; kind: ScheduleKind; label: string; due: number; duration: number }
  | { type: "query"; kind?: ScheduleKind }
  | { type: "cancel"; kind?: ScheduleKind; all: boolean };

const NUM: Record<string, number> = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10,
  onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18,
  dezenove: 19, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, meia: 0.5,
};
const N = String.raw`(\d+(?:[.,]\d+)?|${Object.keys(NUM).join("|")})(?: e (\d+|${Object.keys(NUM).join("|")}))?`;

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[!?.]+$/g, "").trim();

function num(a?: string, b?: string): number {
  const one = (x?: string) => (x === undefined ? 0 : x in NUM ? NUM[x] : Number(x.replace(",", ".")));
  return one(a) + one(b);
}

/** Duração em ms: "5 minutos", "meia hora", "1h30", "1 hora e 30", "uma hora e meia", "90 segundos". */
export function parseDuration(q: string): number | null {
  // "as 18h" é horário, não duração
  if (/\b(as|para as|pras)\s+\d/.test(q) && !/\b(em|daqui|dentro de)\b/.test(q)) return null;
  let ms = 0;
  let found = false;
  if (/\bmeia hora\b/.test(q)) { ms += 30 * 60_000; found = true; q = q.replace(/\bmeia hora\b/, " "); }
  const hm = q.match(/\b(\d+)\s*h\s*(\d+)\b/); // 1h30
  if (hm) { ms += Number(hm[1]) * 3_600_000 + Number(hm[2]) * 60_000; found = true; }
  else {
    const unit = (re: string, k: number) => {
      const m = q.match(new RegExp(String.raw`\b${N}\s*(?:${re})\b(?: e meia)?`));
      if (!m) return;
      found = true;
      ms += num(m[1], m[2]) * k;
      if (/ e meia$/.test(m[0])) ms += k / 2;
    };
    unit("horas?|h", 3_600_000);
    unit("minutos?|min", 60_000);
    unit("segundos?|seg|s", 1000);
    // "1 hora e 30" (minutos implícitos)
    const tail = q.match(/\bhoras? e (\d+)\b(?!\s*(?:min|seg|s\b))/);
    if (tail) ms += Number(tail[1]) * 60_000;
  }
  return found && ms > 0 ? Math.round(ms) : null;
}

/** Horário absoluto: "as 7", "7 e meia", "7:30", "19h", "as 7 da noite", "amanha as 6". */
export function parseClock(q: string, now = new Date()): number | null {
  const m = q.match(/\b(?:as|para as|pras|a)\s+(\d{1,2}|uma|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|meio dia|meia noite)(?:\s*(?::|h)\s*(\d{2})|\s+e\s+(meia|quinze|\d{1,2}))?\s*(h|horas)?(?:\s+(da manha|da tarde|da noite|da madrugada))?/)
    ?? q.match(/\b(\d{1,2})\s*(?::|h)\s*(\d{2})?\b()()(?:\s+(da manha|da tarde|da noite|da madrugada))?/);
  if (!m) return null;
  let h = m[1] === "meio dia" ? 12 : m[1] === "meia noite" ? 0 : num(m[1]);
  const minWord = m[3];
  const min = m[2] ? Number(m[2]) : minWord === "meia" ? 30 : minWord ? num(minWord) : 0;
  const period = m[5];
  if ((period === "da tarde" || period === "da noite") && h < 12) h += 12;
  if (h > 23 || min > 59) return null;
  const d = new Date(now);
  d.setSeconds(0, 0);
  d.setHours(h, min);
  if (/\bamanha\b/.test(q)) d.setDate(d.getDate() + 1);
  else if (d.getTime() <= now.getTime()) {
    // Sem período e já passou: tenta 12 h depois (ex.: "as 7" às 15h vira 19h), senão amanhã
    if (!period && h < 12 && d.getTime() + 12 * 3_600_000 > now.getTime()) d.setHours(h + 12);
    else d.setDate(d.getDate() + 1);
  }
  return d.getTime();
}

const KIND_WORDS: [RegExp, ScheduleKind][] = [
  [/\b(timers?|temporizador(es)?|cronometros?)\b/, "timer"],
  [/\b(alarmes?|despertador(es)?)\b/, "alarm"],
  [/\b(lembretes?)\b/, "reminder"],
];
const kindIn = (q: string) => KIND_WORDS.find(([re]) => re.test(q))?.[1];

/** Interpreta pedidos de timer, alarme e lembrete. `null` se não for um deles. */
export function parseSchedule(text: string, now = new Date()): ScheduleIntent | null {
  // `orig` e `q` têm o mesmo comprimento (só os acentos mudam): os índices servem para os dois
  const orig = text.trim().replace(/[!?.]+$/g, "").toLowerCase().normalize("NFC");
  const full = norm(orig);
  const q = full.replace(/^(assistente|ok|ei|hey)[, ]+/, "");
  const offset = full.length - q.length;

  if (/\b(cancela|cancele|cancelar|para|pare|parar|desliga|desligue|apaga|apague|remove|remova|tira|tire)\b/.test(q)) {
    const kind = kindIn(q);
    if (kind || /\b(agendamentos?|tudo agendado)\b/.test(q)) return { type: "cancel", kind, all: /\b(todos|todas|tudo)\b/.test(q) || !kind };
  }
  if (/\b(quanto (tempo )?falta|quantos? minutos? faltam?|quais|que|tem algum|tenho algum|lista|mostra)\b/.test(q)) {
    const kind = kindIn(q);
    if (kind) return { type: "query", kind };
  }

  const kind = kindIn(q);
  const wake = /\b(me acord(a|e)|me desperta)\b/.test(q);
  const remind = /\b(me )?lembr(a|e|ar)\b/.test(q) || kind === "reminder";

  if (remind) {
    const dur = parseDuration(q);
    const at = dur === null ? parseClock(q, now) : null;
    if (dur === null && at === null) return null;
    const start = q.match(/^.*?\blembr(a|e|ar|ete)\b( (de|que|para|pra))?\s*/)?.[0].length ?? 0;
    const endMatch = q.slice(start).search(/\s*\b(daqui a|daqui|dentro de|em \d|em (um|uma|dois|duas|tres|cinco|dez|quinze|vinte|trinta|meia)\b|(amanha\s+)?(as|para as|pras)\s)/);
    const end = endMatch < 0 ? q.length : start + endMatch;
    const what = (full.length === orig.length ? orig : q).slice(offset + start, offset + end).trim();
    return { type: "add", kind: "reminder", label: what || text.trim(), due: dur !== null ? now.getTime() + dur : at!, duration: 0 };
  }
  if (kind === "alarm" || wake) {
    const dur = parseDuration(q);
    const at = parseClock(q, now) ?? (dur !== null ? now.getTime() + dur : null);
    if (at === null) return null;
    return { type: "add", kind: "alarm", label: "", due: at, duration: 0 };
  }
  if (kind === "timer" || /\b(conta|contar|contagem)\b.*\b(minutos?|segundos?|horas?)\b/.test(q)) {
    const dur = parseDuration(q);
    if (dur === null) return null;
    return { type: "add", kind: "timer", label: "", due: now.getTime() + dur, duration: dur };
  }
  return null;
}

/** "5 min", "1 h 30 min", "45 s" */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (h) return m ? `${h} h ${m} min` : `${h} h`;
  if (m) return sec && m < 10 ? `${m} min ${sec} s` : `${m} min`;
  return `${sec} s`;
}

/** Contagem regressiva "4:59" ou "1:04:59". */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/**
 * Comando de aparelho com atraso: "desliga meu LED daqui um minuto", "apaga a sala em 30 minutos",
 * "às 22h liga o ar". Devolve o comando sem o trecho de tempo e quando executar; `null` se não houver atraso.
 */
export function splitDelayed(text: string, now = new Date()): { command: string; due: number } | null {
  const orig = text.trim().replace(/[!?.]+$/g, "").normalize("NFC");
  const q = norm(orig);
  if (q.length !== orig.length) return null;
  const units = String.raw`(?:horas?|h|minutos?|min|segundos?|seg)`;
  const numW = String.raw`(?:\d+(?:[.,]\d+)?|${Object.keys(NUM).join("|")})`;
  const rel = new RegExp(String.raw`[,\s]*\b(?:daqui a|daqui|dentro de|em|apos|depois de)\s+(?:${numW}(?:\s+e\s+${numW})?\s*${units}(?:\s+e\s+(?:meia|${numW}\s*${units}))?|meia hora|um minutinho|uns? (?:minutinhos?|instantes?))\b`);
  const abs = /[,\s]*\b(?:hoje\s+|amanha\s+)?(?:as|para as|pras)\s+(?:\d{1,2}(?:\s*(?::|h)\s*\d{2}|\s*h(?:oras)?)?|meio dia|meia noite)(?:\s+e\s+(?:meia|quinze|\d{1,2}))?(?:\s+da (?:manha|tarde|noite|madrugada))?\b/;
  let m = q.match(rel);
  let due: number | null = null;
  if (m) {
    const piece = m[0];
    due = /minutinho|instante/.test(piece) ? 60_000 : parseDuration(piece.replace(/^[,\s]*(?:daqui a|daqui|dentro de|em|apos|depois de)\s+/, ""));
    if (due !== null) due += now.getTime();
  } else if ((m = q.match(abs))) {
    due = parseClock(m[0].trim(), now);
  }
  if (!m || due === null || m.index === undefined) return null;
  const command = (orig.slice(0, m.index) + " " + orig.slice(m.index + m[0].length)).replace(/\s+/g, " ").replace(/^[,\s]+|[,\s]+$/g, "");
  return command ? { command, due } : null;
}
