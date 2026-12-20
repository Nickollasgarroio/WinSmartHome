/**
 * Listas de compras e de tarefas (salvas no localStorage) e o interpretador de pedidos por voz
 * ou texto: adicionar, remover, marcar como feita, ler e limpar. Entende pt, en, es, fr, de e it,
 * os mesmos idiomas dos demais comandos.
 */
import { t } from "./i18n";
import { log } from "./logger";

export type ListKind = "shopping" | "todo";
export type ListItem = { id: string; text: string; done: boolean; at: number };

const STORE = "lists";
export const LISTS_EVENT = "lists-changed";

export function loadLists(): Record<ListKind, ListItem[]> {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    return { shopping: Array.isArray(v.shopping) ? v.shopping : [], todo: Array.isArray(v.todo) ? v.todo : [] };
  } catch {
    return { shopping: [], todo: [] };
  }
}

export function saveLists(lists: Record<ListKind, ListItem[]>) {
  localStorage.setItem(STORE, JSON.stringify(lists));
  window.dispatchEvent(new Event(LISTS_EVENT));
}

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const same = (a: string, b: string) => norm(a).trim() === norm(b).trim();

export function addItems(kind: ListKind, texts: string[]): string[] {
  const lists = loadLists();
  const added = texts.filter((x) => x && !lists[kind].some((i) => !i.done && same(i.text, x)));
  lists[kind].push(...added.map((text) => ({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, text, done: false, at: Date.now() })));
  saveLists(lists);
  log("info", "lists", `Added ${added.length} item(s) to ${kind}`);
  return added;
}

/** Remove (ou marca como feito) os itens citados; devolve os encontrados. */
function touchItems(kind: ListKind, texts: string[], action: "remove" | "done"): string[] {
  const lists = loadLists();
  const hit: string[] = [];
  for (const x of texts) {
    const n = norm(x).trim();
    const item = lists[kind].find((i) => same(i.text, x)) ?? lists[kind].find((i) => norm(i.text).includes(n) || n.includes(norm(i.text)));
    if (!item) continue;
    hit.push(item.text);
    if (action === "remove") lists[kind] = lists[kind].filter((i) => i !== item);
    else item.done = true;
  }
  saveLists(lists);
  log("info", "lists", `${action === "remove" ? "Removed" : "Completed"} ${hit.length} of ${texts.length} item(s) in ${kind}`);
  return hit;
}

export const removeItems = (kind: ListKind, texts: string[]) => touchItems(kind, texts, "remove");
export const completeItems = (kind: ListKind, texts: string[]) => touchItems(kind, texts, "done");

export function clearList(kind: ListKind, onlyDone = false) {
  const lists = loadLists();
  const before = lists[kind].length;
  lists[kind] = onlyDone ? lists[kind].filter((i) => !i.done) : [];
  saveLists(lists);
  log("info", "lists", `Cleared ${before - lists[kind].length} item(s) from ${kind}`);
}

// Interpretador. Os padrões rodam sobre o texto sem acentos; os índices voltam ao texto original.
const SHOPPING = /\b(lista (de |das |do )?(compras?|mercado|supermercado)|compras|shopping( list)?|grocer(y|ies)( list)?|lista de la compra|lista del super(mercado)?|liste de(s)? courses|courses|einkaufsliste|einkaufszettel|lista della spesa|spesa)\b/;
const TODO = /\b(lista de (tarefas|afazeres|pendencias)|tarefas|afazeres|to ?-?do( list)?|tasks?|task list|lista de (tareas|pendientes)|tareas|pendientes|liste de(s)? taches|taches|aufgaben(liste)?|to-?do-?liste|lista delle cose da fare|cose da fare|attivita|compiti)\b/;
const GENERIC = /\b(lista|list|liste)\b/;
const ADD = /\b(adiciona(r)?|adicione|acrescenta(r)?|acrescente|coloca(r)?|coloque|poe|ponha|bota|inclui(r)?|inclua|anota(r)?|anote|add|put|anade|agrega|pon|apunta|ajoute(r)?|mets|mettre|note(r)?|fuge|fuegt|setze|setz|schreib(e)?|aggiungi|metti|segna)\b/;
const REMOVE = /\b(tira(r)?|tire|remove(r)?|remova|apaga(r)?|apague|exclui(r)?|exclua|risca(r)?|delete|take|cross|quita(r)?|elimina(r)?|borra(r)?|enleve(r)?|retire(r)?|supprime(r)?|entferne|losche|streiche|togli|rimuovi|cancella)\b/;
const DONE = /\b(marca(r)? .*\b(como )?(feit[oa]s?|concluid[oa]s?|pront[oa]s?)|conclui|terminei|ja fiz|mark .*\b(as )?(done|complete(d)?)|check off|completed?|marca .*\b(como )?(hecha|hecho|completad[oa])|termine|coche(r)?|erledigt|abhaken|fatto|completato|segna .*\bcome fatt[oa])\b/;
const CLEAR = /\b(limpa(r)?|limpe|esvazia(r)?|zera(r)?|clear|empty|vacia(r)?|vide(r)?|leere|loschen|svuota)\b/;
const QUERY = /\b(o que (tem|ha)|quais|mostra(r)?|leia|le a|ler|what('s| is)( on)?|read|show|tell me|que hay|que tengo|lee|muestra|qu'?y a-t-il|qu'?est-ce|lis|montre|was steht|zeig|lies|cosa c'?e|leggi|mostrami|dimmi)\b/;
const FILLER = /^(?:(?:e|y|et|und|ed|and|o|a|os|as|um|uma|the|my|minha|meu|meus|minhas|el|la|los|las|mi|mis|le|les|ma|mes|der|die|das|den|meine|meinen|il|lo|gli|i|mia|miei|mie|na|no|nas|nos|da|do|das|dos|de|em|para|pra|to|on|onto|in|into|from|off|of|a la|al|del|en|sur|dans|de la|du|des|zur|zum|auf|von|aus|alla|nella|sulla|dalla|dal|nel|sul|item|itens|items|como|as|feito|feita|done)\s+)+/;
const FILLER_END = /(?:\s+(?:e|y|et|und|ed|and|na|no|nas|nos|da|do|das|dos|de|a|em|para|pra|to|on|onto|in|into|from|off|of|the|my|minha|meu|la|le|les|el|al|del|en|sur|dans|du|des|zur|zum|auf|von|aus|der|die|den|alla|nella|sulla|dalla|dal|nel|sul|mia|mi|ma|meine|como|as|feito|feita|done|please|por favor|s'il te plait|bitte|per favore))+$/;

/** Texto sem acentos com o mapa de cada posição para o texto original. */
function mapped(text: string) {
  let out = "";
  const idx: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const n = norm(text[i]);
    for (const ch of n) { out += ch; idx.push(i); }
  }
  idx.push(text.length);
  return { out, idx };
}

const isFiller = (x: string) => (norm(x).trim() + " ").replace(FILLER, "") === "";

function splitItems(raw: string): string[] {
  return raw
    .split(/\s*(?:,|;|\s+(?:e|y|et|und|ed|and)\s+)\s*/i)
    .map((x) => {
      let n = norm(x).trim();
      let s = x.trim();
      const lead = n.match(FILLER)?.[0].length ?? 0;
      s = s.slice(lead); n = n.slice(lead);
      const trail = n.match(FILLER_END)?.[0].length ?? 0;
      s = s.slice(0, s.length - trail);
      return s.replace(/^["'“”«»]+|["'“”«».!?:]+$/g, "").trim();
    })
    .filter((x) => x.length > 0 && x.length <= 80 && !isFiller(x));
}

type ListIntent =
  | { type: "add" | "remove" | "done"; kind: ListKind; items: string[] }
  | { type: "query" | "clear"; kind: ListKind };

export function parseList(text: string): ListIntent | null {
  const { out, idx } = mapped(text.toLowerCase());
  const shop = SHOPPING.exec(out), todo = TODO.exec(out);
  const listMatch = shop ?? todo ?? GENERIC.exec(out);
  if (!listMatch) {
    // "marca pagar a conta como feita" sem citar a lista: é uma tarefa
    const m = /^(?:marca|marque|mark|segna)\s+(.+?)\s+(?:como|as|come)\s+(?:feit[oa]s?|concluid[oa]s?|done|complete(?:d)?|hech[oa]|fatt[oa]|faite?s?)\b/.exec(out);
    if (!m) return null;
    const items = splitItems(text.slice(idx[m.index + m[0].indexOf(m[1])], idx[m.index + m[0].indexOf(m[1]) + m[1].length]));
    return items.length ? { type: "done", kind: "todo", items } : null;
  }
  const kind: ListKind = todo && (!shop || todo.index < shop.index) ? "todo" : "shopping";
  const orig = text;
  const between = (a: number, b: number) => orig.slice(idx[a], idx[b]);

  const generic = !shop && !todo;
  if (CLEAR.test(out)) return generic ? null : { type: "clear", kind };
  const done = DONE.exec(out);
  const add = ADD.exec(out), rem = REMOVE.exec(out);
  const verb = done ? null : (add && (!rem || add.index < rem.index) ? add : rem);
  if (done || verb) {
    const v = (verb ?? done)!;
    const vEnd = v.index + (verb ? v[0].length : (/^(marca|mark|segna)/.test(v[0]) ? v[0].split(" ")[0].length : v[0].length));
    // Itens entre o verbo e o nome da lista ("adiciona leite na lista de compras") ou depois dela
    const after = between(listMatch.index + listMatch[0].length, out.length);
    const clean = (raw: string) => {
      if (verb && verb === rem) raw = raw.replace(/^\s*(off|out)\b/i, "");
      if (done) raw = raw.replace(/\b(como|as|come)\s+(feit[oa]s?|concluid[oa]s?|done|complete(d)?|hech[oa]|fatt[oa])\b.*$/i, "");
      return splitItems(raw);
    };
    let items = listMatch.index > vEnd ? clean(between(vEnd, listMatch.index)) : [];
    if (!items.length) items = clean(after);
    if (!items.length) return verb || generic ? null : { type: "query", kind };
    return { type: done ? "done" : verb === add ? "add" : "remove", kind: done ? "todo" : kind, items };
  }
  // Palavras soltas ("compras", "tasks") só contam com pedido explícito; "lista de compras" basta
  if (!generic && (QUERY.test(out) || /list|zettel/.test(listMatch[0]))) return { type: "query", kind };
  return null;
}

const join = (xs: string[]) => xs.join(", ");

/** Responde a um pedido sobre as listas, ou null se o texto não for sobre elas. */
export function handleLists(text: string): string | null {
  const intent = parseList(text);
  if (!intent) return null;
  const list = t(`lists.${intent.kind}`);
  log("info", "lists", `Request: ${intent.type} on ${intent.kind}`);
  switch (intent.type) {
    case "add": {
      const added = addItems(intent.kind, intent.items);
      return added.length ? t("lists.added", { items: join(added), list }) : t("lists.already", { list });
    }
    case "remove": {
      const hit = removeItems(intent.kind, intent.items);
      return hit.length ? t("lists.removed", { items: join(hit), list }) : t("lists.notFound", { items: join(intent.items), list });
    }
    case "done": {
      const hit = completeItems(intent.kind, intent.items);
      return hit.length ? t("lists.completed", { items: join(hit) }) : t("lists.notFound", { items: join(intent.items), list });
    }
    case "clear":
      clearList(intent.kind);
      return t("lists.cleared", { list });
    case "query": {
      const open = loadLists()[intent.kind].filter((i) => !i.done);
      return open.length ? t("lists.content", { list, n: open.length, items: join(open.map((i) => i.text)) }) : t("lists.empty", { list });
    }
  }
}
