import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AlarmClock, BellRing, Hourglass, Plus, X, Zap } from "lucide-react";
import { countdown, formatDuration, parseSchedule, ScheduleItem, ScheduleKind, splitDelayed } from "../lib/schedule";
import { t, useLang } from "../lib/i18n";
import { api, Device, Room } from "../lib/api";
import { parseCommand } from "../lib/commands";
import { executeIntent } from "../lib/devices";
import { log } from "../lib/logger";

const ICON = { timer: Hourglass, alarm: AlarmClock, reminder: BellRing, action: Zap };
const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const when = (ms: number) => {
  const d = new Date(ms), today = new Date();
  return d.toDateString() === today.toDateString() ? time(ms) : t("schedule.tomorrowAt", { t: time(ms) });
};

/** Itens agendados, atualizados pelo backend. */
export function useSchedule() {
  const [items, setItems] = useState<ScheduleItem[]>([]);
  useEffect(() => {
    invoke<ScheduleItem[]>("schedule_list").then(setItems).catch(() => {});
    const un = listen<ScheduleItem[]>("schedule-changed", (e) => setItems(e.payload));
    return () => { un.then((f) => f()); };
  }, []);
  return items;
}

const labelOf = (i: ScheduleItem) =>
  i.label || (i.kind === "timer" ? t("schedule.timerLabel", { d: formatDuration(i.duration) }) : t("schedule.alarmLabel", { t: time(i.due) }));

/**
 * Trata pedidos de timer, alarme e lembrete. Devolve a resposta, ou `null` se não for um deles.
 */
export async function handleSchedule(text: string): Promise<string | null> {
  const intent = parseSchedule(text);
  if (!intent) {
    // Só uma duração ("um minuto."): costuma ser o fim de um pedido cortado pela voz
    const bare = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[!?.,]+/g, "").trim();
    if (/^(daqui |em |de )?(\d+|um|uma|dois|duas|tres|cinco|dez|quinze|vinte|trinta|meia) ?(e meia )?(segundos?|minutos?|horas?|hora)$/.test(bare) || bare === "meia hora")
      return t("schedule.durationOnly");
    return null;
  }
  if (intent.type === "add") {
    const label = intent.label;
    const title = t(`schedule.title.${intent.kind}`);
    const notif = label || (intent.kind === "timer" ? t("schedule.timerLabel", { d: formatDuration(intent.duration) }) : t("schedule.alarmLabel", { t: time(intent.due) }));
    await invoke("schedule_add", { kind: intent.kind, label: notif, title, due: intent.due, duration: intent.duration });
    if (intent.kind === "timer") return t("schedule.added.timer", { d: formatDuration(intent.duration) });
    if (intent.kind === "alarm") return t("schedule.added.alarm", { t: when(intent.due) });
    return t("schedule.added.reminder", { what: label, t: when(intent.due) });
  }
  const items = await invoke<ScheduleItem[]>("schedule_list");
  const pick = (k?: ScheduleKind) => items.filter((i) => !k || i.kind === k);
  if (intent.type === "query") {
    const list = pick(intent.kind);
    if (!list.length) return t(`schedule.none.${intent.kind ?? "timer"}`);
    return list.slice(0, 3).map((i) => i.kind === "timer"
      ? t("schedule.left", { label: labelOf(i), d: formatDuration(i.due - Date.now()) })
      : t("schedule.at", { label: labelOf(i), t: when(i.due) })).join(" ");
  }
  const list = pick(intent.kind);
  if (!list.length) return t("schedule.cancelledNone");
  // Sem "todos": cancela só o mais próximo
  if (!intent.all && list.length > 1) {
    await invoke("schedule_cancel", { id: list[0].id });
    return t("schedule.cancelled", { n: 1 });
  }
  const n = await invoke<number>("schedule_cancel", { kind: intent.kind ?? null });
  return t("schedule.cancelled", { n });
}

/** Chips com contagem regressiva abaixo dos controles do assistente. */
export function ScheduleChips() {
  useLang();
  const items = useSchedule();
  const [, tick] = useState(0);
  useEffect(() => {
    if (!items.length) return;
    const id = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, [items.length]);
  if (!items.length) return null;
  return (
    <div className="schedule-chips">
      {items.map((i) => {
        const Icon = ICON[i.kind];
        const left = i.due - Date.now();
        return (
          <div key={i.id} className={"schedule-chip " + i.kind}>
            <Icon size={15} />
            <span className="label">{labelOf(i)}</span>
            <b>{i.kind === "timer" || left < 3_600_000 ? countdown(left) : when(i.due)}</b>
            <button className="icon-btn" title={t("schedule.add5")} aria-label={t("schedule.add5")}
              onClick={() => invoke("schedule_cancel", { id: i.id }).then(() => invoke("schedule_add", { ...i, due: i.due + 300_000, duration: i.duration ? i.duration + 300_000 : 0 }))}>
              <Plus size={14} />
            </button>
            <button className="icon-btn" title={t("schedule.cancel")} aria-label={t("schedule.cancel")} onClick={() => invoke("schedule_cancel", { id: i.id })}>
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** Aviso quando um item dispara: toca um alerta até parar ou adiar (no máximo 1 minuto). */
export function ScheduleAlert({ standalone = false }: { standalone?: boolean }) {
  useLang();
  const [fired, setFired] = useState<ScheduleItem[]>([]);
  const audio = useRef<{ ctx: AudioContext; timer: number; stop: number } | null>(null);

  const stopSound = () => {
    const a = audio.current;
    if (!a) return;
    clearInterval(a.timer);
    clearTimeout(a.stop);
    a.ctx.close().catch(() => {});
    audio.current = null;
  };
  const beep = () => {
    if (audio.current) return;
    const ctx = new AudioContext();
    const ring = () => {
      for (let k = 0; k < 3; k++) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = 880;
        g.gain.setValueAtTime(0.0001, ctx.currentTime + k * 0.25);
        g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + k * 0.25 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + k * 0.25 + 0.2);
        o.connect(g).connect(ctx.destination);
        o.start(ctx.currentTime + k * 0.25);
        o.stop(ctx.currentTime + k * 0.25 + 0.22);
      }
    };
    ring();
    audio.current = { ctx, timer: window.setInterval(ring, 1500), stop: window.setTimeout(stopSound, 60_000) };
  };

  useEffect(() => {
    // Janelinha própria (app minimizado): pega o que disparou antes de ela carregar
    if (standalone) invoke<ScheduleItem[]>("schedule_pending").then((list) => {
      if (!list.length) return;
      setFired((f) => [...f, ...list.filter((i) => !f.some((x) => x.id === i.id))]);
      beep();
    }).catch(() => {});
    const un = listen<ScheduleItem>("schedule-fired", (e) => {
      setFired((f) => (f.some((x) => x.id === e.payload.id) ? f : [...f, e.payload]));
      beep();
    });
    return () => { un.then((f) => f()); stopSound(); };
  }, []);

  // Janelinha: ajusta a altura da janela aos cartões, para nenhum ficar cortado
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!standalone || !boxRef.current) return;
    const el = boxRef.current;
    const fit = () => invoke("schedule_alert_fit", { height: Math.ceil(el.scrollHeight) }).catch(() => {});
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [standalone, fired.length]);

  if (!fired.length) return null;
  const close = (id: string) => setFired((f) => {
    if (standalone) invoke("schedule_dismiss", { id }).catch(() => {});
    const rest = f.filter((x) => x.id !== id);
    if (!rest.length) stopSound();
    return rest;
  });
  return (
    <div ref={boxRef} className={"schedule-alert" + (standalone ? " standalone" : "")} role="alertdialog">
      {fired.map((i) => {
        const Icon = ICON[i.kind];
        return (
          <div key={i.id} className={"schedule-alert-card " + i.kind}>
            <Icon size={28} />
            <div>
              <strong>{i.title || t(`schedule.title.${i.kind}`)}</strong>
              <p>{labelOf(i)}</p>
            </div>
            <div className="actions">
              <button className="btn" onClick={() => { invoke("schedule_snooze", { item: i, minutes: 5 }).catch(() => {}); close(i.id); }}>{t("schedule.snooze")}</button>
              <button className="btn primary" onClick={() => close(i.id)}>{t("schedule.stop")}</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Comando de aparelho com atraso ("desliga meu LED daqui um minuto"): confere o comando agora
 * (aparelho existe, ação válida) e agenda. Devolve a resposta, ou `null` se não houver atraso.
 */
export async function scheduleDelayed(text: string, devices: Device[], rooms: Room[]): Promise<string | null> {
  const delayed = splitDelayed(text);
  if (!delayed) return null;
  const res = parseCommand(delayed.command, devices, rooms);
  if ("error" in res) return res.error;
  if (res.kind !== "action") return null;
  await invoke("schedule_add", { kind: "action", label: delayed.command, title: t("schedule.title.action"), due: delayed.due, duration: 0 });
  log("info", "schedule", `Scheduled "${delayed.command}" for ${new Date(delayed.due).toISOString()}`);
  return t("schedule.added.action", { what: res.summary, t: when(delayed.due) });
}

/** Executa uma ação agendada que venceu (chamado pela janela principal, mesmo oculta). */
export async function runScheduledAction(item: ScheduleItem) {
  log("info", "schedule", `Running scheduled action "${item.label}"`);
  let ok = false;
  let body = "";
  try {
    const [devices, cfg] = await Promise.all([api.listDevices(), api.getConfig()]);
    const res = parseCommand(item.label, devices, cfg.rooms);
    if ("error" in res) body = res.error;
    else if (res.kind !== "action") body = item.label;
    else {
      const { failed } = await executeIntent(res.targets, res.intent);
      ok = !failed.length;
      body = ok ? `✓ ${res.summary}` : `${failed.map((f) => f.d.name).join(", ")}: ${failed[0].error}`;
    }
  } catch (e) {
    body = String(e);
  }
  log(ok ? "info" : "error", "schedule", `Scheduled action "${item.label}" ${ok ? "done" : "failed"}: ${body}`);
  invoke("schedule_notify", { title: t(ok ? "schedule.actionDone" : "schedule.actionFailed"), body }).catch(() => {});
}
