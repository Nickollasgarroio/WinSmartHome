import { matchPhrase, runRoutine } from "../lib/routines";
import { handlePc, parsePc } from "../lib/pc";

import { useEffect, useRef, useState } from "react";
import { Keyboard, Mic, Square } from "lucide-react";
import { emit } from "@tauri-apps/api/event";
import { Orb } from "../components/Orb";
import { api, Device, InstallProgress, Room, VoiceState } from "../lib/api";
import { ModeSwitch } from "../components/ModeSwitch";
import { handleSchedule, scheduleDelayed, ScheduleChips } from "../components/Schedule";
import { handleLists } from "../lib/lists";
import { addHistory } from "../lib/history";
import { clockAnswer, lightGroups, parseCommand, readSuggestion } from "../lib/commands";
import { EFFECTS, capsFor, executeIntent, refreshDevice, stateOf } from "../lib/devices";
import { aiAsk, aiSelection } from "../lib/ai";
import { aiContext, infoAnswer } from "../lib/info";
import { log } from "../lib/logger";
import { speakReply, warmSpeech } from "../lib/speech";
import { t } from "../lib/i18n";

/** Pedido livre de ambiente ("quero algo aconchegante", "clima de cinema"), em vários idiomas. */
const FREE_REQUEST = /\b(quero|gostaria|preciso|aconchegante|ambiente|clima de|i want|i'd like|i need|cozy|mood|vibe|quiero|me gustaria|acogedor|je veux|ambiance|ich mochte|gemutlich|stimmung|vorrei|atmosfera|accogliente)\b/i;

type Props = {
  rooms: Room[];
  ensureDevices: () => Promise<Device[]>;
  focusSignal: number;
  onChanged: () => void;
  voiceState: VoiceState;
  partial: string;
  voiceCommand: { id: number; text: string } | null;
  voiceError: { id: number; text: string } | null;
  install: InstallProgress | null;
  onVoiceConsumed: () => void;
};

/** Último comando de voz já executado (sobrevive à remontagem do componente). */
let lastVoiceId = 0;

export function Assistant({ rooms, ensureDevices, focusSignal, onChanged, voiceState, partial, voiceCommand, voiceError, install, onVoiceConsumed }: Props) {
  const [text, setText] = useState("");
  const [transcript, setTranscript] = useState(t("asst.howHelp"));
  const [status, setStatus] = useState("");
  const [proposal, setProposal] = useState<Exclude<ReturnType<typeof readSuggestion>, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [typing, setTyping] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listening = voiceState === "listening";
  const transcribing = voiceState === "transcribing";

  useEffect(() => {
    if (voiceError) setStatus(voiceError.text);
  }, [voiceError]);

  // Começou a ouvir um comando: prepara a voz enquanto a pessoa fala
  useEffect(() => {
    if (listening) warmSpeech();
  }, [listening]);

  /** Mostra o resultado aqui e no card flutuante. */
  const runSeq = useRef(0);
  const finish = (msg: string) => {
    setStatus(msg);
    emit("command-result", msg).catch(() => {});
    speakReply(msg);
  };

  useEffect(() => {
    if (focusSignal) {
      setTyping(true);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [focusSignal]);

  useEffect(() => {
    if (voiceCommand) {
      onVoiceConsumed();
      // O mesmo comando de voz chega uma vez só (o StrictMode e a troca de página remontam o efeito)
      if (voiceCommand.id === lastVoiceId) return;
      lastVoiceId = voiceCommand.id;
      run(voiceCommand.text);
    }
  }, [voiceCommand]); // eslint-disable-line react-hooks/exhaustive-deps

  async function applySuggestion() {
    if (!proposal || busy) return;
    setProposal(null);
    setBusy(true);
    setStatus(t("asst.applying"));
    try {
      const { failed } = await executeIntent(proposal.targets, proposal.intent);
      finish(failed.length ? failed.map(f => f.d.name + ": " + f.error).join(" · ") : "✓ " + proposal.summary);
      onChanged();
    } catch (e) { finish(String(e)); }
    finally { setBusy(false); }
  }

  async function run(cmd: string) {
    if (!cmd.trim() || busy) return;
    // Só a resposta do pedido mais recente aparece: um pedido antigo não sobrescreve o status
    const seq = ++runSeq.current;
    const done = (msg: string) => { addHistory(cmd, msg); if (seq === runSeq.current) finish(msg); };
    setProposal(null);
    setTranscript(cmd.charAt(0).toUpperCase() + cmd.slice(1));
    setText("");
    setBusy(true);
    setStatus(t("asst.processing"));
    warmSpeech();
    try {
      // Frases de rotinas têm prioridade sobre conversa, horário e comandos
      const routine = matchPhrase(cmd);
      if (routine) {
        setStatus(t("routines.running", { name: routine.name }));
        const r = await runRoutine(routine, "phrase");
        onChanged();
        return done(r.ok ? t("routines.ran", { name: routine.name }) : t("routines.ranErrors", { name: routine.name, error: r.errors[0] ?? "" }));
      }
      const clock = clockAnswer(cmd);
      if (clock) return done(clock);
      const scheduled = await handleSchedule(cmd);
      if (scheduled) return done(scheduled);
      const listed = handleLists(cmd);
      if (listed) return done(listed);
      const info = await infoAnswer(cmd);
      if (info) return done(info);
      const ai = await aiSelection();
      const model = ai?.model;
      const devices = await ensureDevices().catch(error => {
        const probe = parseCommand(cmd, []);
        if (model && "error" in probe && probe.unknownCommand) return [];
        if (parsePc(cmd)) return [];
        throw error;
      });
      const later = await scheduleDelayed(cmd, devices, rooms);
      if (later) return done(later);
      const res = parseCommand(cmd, devices, rooms);
      const pc = parsePc(cmd, devices, rooms);
      if (pc && (pc.kind !== "open" || "error" in res)) {
        const answer = await handlePc(cmd, devices, rooms);
        if (answer) return done(answer);
      }
      const freeRequest = FREE_REQUEST.test(cmd);
      const suggestLighting = freeRequest && ("error" in res || (res.kind === "action" && !!res.intent.effect));
      if (ai && (suggestLighting || ("error" in res && res.unknownCommand))) {
        setStatus(ai.provider === "ollama" ? t("asst.askingOllama") : t("asst.askingAi", { provider: t(`ai.p.${ai.provider}`) }));
        const groups = lightGroups(devices, rooms);
        const raw = await aiAsk(ai, cmd, groups.map(g => g.name), await aiContext());
        const suggestion = readSuggestion(raw, groups);
        if (typeof suggestion === "string") return done(suggestion);
        const { intent, targets } = suggestion;
        const settings = intent.effect ? EFFECTS[intent.effect].static! : intent;
        for (const d of targets) {
          if (!d.online) return done(t("asst.isOffline", { name: d.name }));
          const caps = await capsFor(d);
          if (!caps.power || (settings.color && !caps.colour) ||
              (settings.white !== undefined && !caps.temp) ||
              (!settings.color && settings.brightness !== undefined && !caps.bright))
            return done(t("asst.unsupported", { name: d.name }));
        }
        setProposal(suggestion);
        return done(t("asst.applySuggestion", { summary: suggestion.summary }));
      }
      if ("error" in res) {
        log("warn", "command", `"${cmd}" → ${res.error}`);
        done(res.error);
        return;
      }
      if (res.kind === "query") {
        const answers = await Promise.all(
          res.targets.map(async (d) => {
            const fresh = await refreshDevice(d);
            const st = stateOf(fresh, await capsFor(fresh));
            if (!fresh.online) return t("asst.offlineShort", { name: d.name });
            const extra = [st.brightness !== undefined && st.on ? `${st.brightness}%` : "", st.temperature !== undefined ? `${st.temperature} °C` : "", st.position !== undefined ? t("asst.openPct", { n: st.position }) : ""].filter(Boolean).join(", ");
            return t("asst.state", { name: d.name, state: st.on === undefined ? t("asst.available") : st.on ? t("asst.isOn") : t("asst.isOff") }) + (extra ? ` (${extra})` : "");
          }),
        );
        done(answers.join(" · "));
        return;
      }
      setStatus(res.summary);
      log("info", "command", `"${cmd}" → ${JSON.stringify(res.intent)} on ${res.targets.map((d) => d.name).join(", ")}`);
      const { failed } = await executeIntent(res.targets, res.intent);
      done(failed.length ? t("asst.failedOn", { names: failed.map((f) => f.d.name).join(", "), error: failed[0].error }) : `✓ ${res.summary}`);
      onChanged();
    } catch (e) {
      done(String(e));
    } finally {
      setBusy(false);
    }
  }

  const idleHint =
    voiceState === "off" ? t("asst.voiceOff") : voiceState === "loading" ? t("asst.voiceLoading") : t("asst.idle");

  return (
    <div className="assistant-layout">
    <section className="assistant">
      <ModeSwitch />
      <Orb active={busy || typing || listening || transcribing} size="var(--orb-size)" />
      <h2 className="transcript">{listening ? partial || "…" : transcript}</h2>
      <p className="status">{listening ? t("voice.listening") : transcribing ? t("voice.understanding") : status || idleHint}</p>

      {proposal && <div className="actions">
        <button className="btn" onClick={() => { setProposal(null); finish(t("asst.cancelled")); }}>{t("common.cancel")}</button>
        <button className="btn primary" onClick={applySuggestion}>{t("asst.applyLighting")}</button>
      </div>}
      {typing && (
        <form className="cmd-input" onSubmit={(e) => { e.preventDefault(); run(text); }}>
          <input ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("asst.placeholder")} autoFocus />
        </form>
      )}

      <div className="controls">
        <button className={`ctl primary ${listening ? "pulse" : ""}`} title={t("asst.speak")}
          onClick={() => api.voiceListenNow().catch((e) => setStatus(String(e)))}>
          <Mic size={24} />
        </button>
        <button className="ctl" title={t("asst.stop")} onClick={() => { setTyping(false); setText(""); setStatus(""); }}>
          <Square size={18} fill="currentColor" />
        </button>
        <button className={`ctl ${typing ? "on" : ""}`} title={t("asst.type")} onClick={() => { setTyping((t) => !t); setTimeout(() => inputRef.current?.focus(), 50); }}>
          <Keyboard size={22} />
        </button>
      </div>
    </section>
    <ScheduleChips />
    </div>
  );
}
