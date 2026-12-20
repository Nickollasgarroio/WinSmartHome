import { useEffect, useState } from "react";
import { CheckSquare, History, Plus, ShoppingCart, Trash2, X } from "lucide-react";
import { addItems, clearList, ListKind, LISTS_EVENT, loadLists, saveLists } from "../lib/lists";
import { clearHistory, HISTORY_EVENT, loadHistory } from "../lib/history";
import { getLang, t } from "../lib/i18n";
import { log } from "../lib/logger";

type Tab = ListKind | "history";

/** Listas de compras e tarefas (também editáveis por voz) e histórico de comandos. */
export function Lists() {
  const [tab, setTab] = useState<Tab>("shopping");
  const [lists, setLists] = useState(loadLists);
  const [history, setHistory] = useState(loadHistory);
  const [text, setText] = useState("");

  useEffect(() => {
    const onLists = () => setLists(loadLists());
    const onHistory = () => setHistory(loadHistory());
    window.addEventListener(LISTS_EVENT, onLists);
    window.addEventListener(HISTORY_EVENT, onHistory);
    return () => { window.removeEventListener(LISTS_EVENT, onLists); window.removeEventListener(HISTORY_EVENT, onHistory); };
  }, []);

  function toggle(kind: ListKind, id: string) {
    const next = loadLists();
    next[kind] = next[kind].map((i) => (i.id === id ? { ...i, done: !i.done } : i));
    saveLists(next);
    log("info", "lists", `Toggled an item in ${kind}`);
  }

  function remove(kind: ListKind, id: string) {
    const next = loadLists();
    next[kind] = next[kind].filter((i) => i.id !== id);
    saveLists(next);
    log("info", "lists", `Removed an item from ${kind}`);
  }

  const fmt = new Intl.DateTimeFormat(getLang(), { dateStyle: "short", timeStyle: "short" });
  const kind = tab === "history" ? null : tab;
  const items = kind ? [...lists[kind]].sort((a, b) => Number(a.done) - Number(b.done)) : [];

  return (
    <section className="lists-page">
      <div className="tabs">
        <button className={tab === "shopping" ? "active" : ""} onClick={() => setTab("shopping")}><ShoppingCart size={16} /> {t("lists.shopping")}</button>
        <button className={tab === "todo" ? "active" : ""} onClick={() => setTab("todo")}><CheckSquare size={16} /> {t("lists.todo")}</button>
        <button className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}><History size={16} /> {t("lists.history")}</button>
      </div>

      {kind && (
        <>
          <form className="lists-add" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { addItems(kind, [text.trim()]); setText(""); } }}>
            <input value={text} placeholder={t(kind === "shopping" ? "lists.addShopping" : "lists.addTodo")} onChange={(e) => setText(e.target.value)} />
            <button className="btn primary" disabled={!text.trim()}><Plus size={16} /> {t("common.add")}</button>
          </form>
          {!items.length ? (
            <div className="empty">{t("lists.emptyHint", { list: t(`lists.${kind}`) })}</div>
          ) : (
            <ul className="lists-items">
              {items.map((i) => (
                <li key={i.id} className={i.done ? "done" : ""}>
                  <label><input type="checkbox" checked={i.done} onChange={() => toggle(kind, i.id)} /> <span>{i.text}</span></label>
                  <button className="dream-del" aria-label={t("common.delete")} onClick={() => remove(kind, i.id)}><X size={13} /></button>
                </li>
              ))}
            </ul>
          )}
          {items.some((i) => i.done) && (
            <button className="btn ghost" onClick={() => clearList(kind, true)}><Trash2 size={15} /> {t("lists.clearDone")}</button>
          )}
        </>
      )}

      {tab === "history" && (
        <>
          {!history.length ? (
            <div className="empty">{t("lists.historyEmpty")}</div>
          ) : (
            <ul className="history-items">
              {history.map((h, i) => (
                <li key={i}>
                  <small className="muted">{fmt.format(h.at)}</small>
                  <b>{h.cmd}</b>
                  <span className="muted">{h.reply}</span>
                </li>
              ))}
            </ul>
          )}
          {!!history.length && <button className="btn ghost" onClick={clearHistory}><Trash2 size={15} /> {t("lists.clearHistory")}</button>}
        </>
      )}
    </section>
  );
}
