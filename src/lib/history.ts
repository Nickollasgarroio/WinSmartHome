/** Histórico dos comandos dados ao assistente (texto ou voz) e das respostas, salvo no localStorage. */
import { log } from "./logger";

export type HistoryEntry = { at: number; cmd: string; reply: string };

const STORE = "commandHistory";
const MAX = 300;
export const HISTORY_EVENT = "history-changed";

export function loadHistory(): HistoryEntry[] {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function addHistory(cmd: string, reply: string) {
  const list = [{ at: Date.now(), cmd: cmd.trim(), reply: reply.trim() }, ...loadHistory()].slice(0, MAX);
  localStorage.setItem(STORE, JSON.stringify(list));
  window.dispatchEvent(new Event(HISTORY_EVENT));
}

export function clearHistory() {
  const n = loadHistory().length;
  localStorage.removeItem(STORE);
  window.dispatchEvent(new Event(HISTORY_EVENT));
  log("info", "history", `Cleared ${n} entries`);
}
