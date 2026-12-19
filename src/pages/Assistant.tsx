import { invoke } from "@tauri-apps/api/core";

import { useEffect, useRef, useState } from "react";
import { Keyboard, Mic, Square } from "lucide-react";
import { emit } from "@tauri-apps/api/event";
import { Orb } from "../components/Orb";
import { api, Device, InstallProgress, Room, VoiceState } from "../lib/api";
import { clockAnswer, lightGroups, parseCommand, readSuggestion } from "../lib/commands";
import { EFFECTS, capsFor, executeIntent, refreshDevice, stateOf } from "../lib/devices";
import { log } from "../lib/logger";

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

export function Assistant({ rooms, ensureDevices, focusSignal, onChanged, voiceState, partial, voiceCommand, voiceError, install, onVoiceConsumed }: Props) {
  const [text, setText] = useState("");
  const [transcript, setTranscript] = useState("Como posso ajudar?");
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

  /** Mostra o resultado aqui e no card flutuante. */
  const finish = (msg: string) => {
    setStatus(msg);
    emit("command-result", msg).catch(() => {});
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
      run(voiceCommand.text);
    }
  }, [voiceCommand]); // eslint-disable-line react-hooks/exhaustive-deps

  async function applySuggestion() {
    if (!proposal || busy) return;
    setProposal(null);
    setBusy(true);
    setStatus("Aplicando…");
    try {
      const { failed } = await executeIntent(proposal.targets, proposal.intent);
      finish(failed.length ? failed.map(f => f.d.name + ": " + f.error).join(" · ") : "✓ " + proposal.summary);
      onChanged();
    } catch (e) { finish(String(e)); }
    finally { setBusy(false); }
  }

  async function run(cmd: string) {
    if (!cmd.trim() || busy) return;
    setProposal(null);
    setTranscript(cmd.charAt(0).toUpperCase() + cmd.slice(1));
    setText("");
    setBusy(true);
    setStatus("Processando…");
    try {
      const clock = clockAnswer(cmd);
      if (clock) return finish(clock);
      const model = localStorage.ollamaModel;
      const devices = await ensureDevices().catch(error => {
        const probe = parseCommand(cmd, []);
        if (model && "error" in probe && probe.unknownCommand) return [];
        throw error;
      });
      const res = parseCommand(cmd, devices, rooms);
      const freeRequest = /\b(quero|gostaria|preciso|aconchegante|ambiente)\b/i.test(cmd);
      const suggestLighting = freeRequest && ("error" in res || (res.kind === "action" && !!res.intent.effect));
      if (model && (suggestLighting || ("error" in res && res.unknownCommand))) {
        setStatus("Consultando o Ollama…");
        const groups = lightGroups(devices, rooms);
        const raw = await invoke<string>("ask_ollama", { model, prompt: cmd, groups: groups.map(g => g.name) });
        const suggestion = readSuggestion(raw, groups);
        if (typeof suggestion === "string") return finish(suggestion);
        const { intent, targets } = suggestion;
        const settings = intent.effect ? EFFECTS[intent.effect].static! : intent;
        for (const d of targets) {
          if (!d.online) return finish(d.name + " está offline.");
          const caps = await capsFor(d);
          if (!caps.power || (settings.color && !caps.colour) ||
              (settings.white !== undefined && !caps.temp) ||
              (!settings.color && settings.brightness !== undefined && !caps.bright))
            return finish(d.name + " não suporta esse ajuste.");
        }
        setProposal(suggestion);
        return finish("Aplicar esta sugestão? " + suggestion.summary);
      }
      if ("error" in res) {
        log("warn", "comando", `"${cmd}" → ${res.error}`);
        finish(res.error);
        return;
      }
      if (res.kind === "query") {
        const answers = await Promise.all(
          res.targets.map(async (d) => {
            const fresh = await refreshDevice(d);
            const st = stateOf(fresh, await capsFor(fresh));
            if (!fresh.online) return `${d.name} está offline`;
            const extra = [st.brightness !== undefined && st.on ? `${st.brightness}%` : "", st.temperature !== undefined ? `${st.temperature} °C` : "", st.position !== undefined ? `${st.position}% aberta` : ""].filter(Boolean).join(", ");
            return `${d.name} está ${st.on === undefined ? "disponível" : st.on ? "ligado" : "desligado"}${extra ? ` (${extra})` : ""}`;
          }),
        );
        finish(answers.join(" · "));
        return;
      }
      setStatus(res.summary);
      log("info", "comando", `"${cmd}" → ${JSON.stringify(res.intent)} em ${res.targets.map((d) => d.name).join(", ")}`);
      const { failed } = await executeIntent(res.targets, res.intent);
      finish(failed.length ? `Falhou em ${failed.map((f) => f.d.name).join(", ")}: ${failed[0].error}` : `✓ ${res.summary}`);
      onChanged();
    } catch (e) {
      finish(String(e));
    } finally {
      setBusy(false);
    }
  }

  const idleHint =
    voiceState === "off" ? "Voz desligada. Digite um comando ou ative a voz em Configurações" : "Diga a palavra-chave ou clique no microfone";

  return (
    <section className="assistant">
      {install && (
        <div className="install-banner">
          <span>Preparando a voz · {install.stage} {install.pct}%</span>
          <div className="progress"><i style={{ width: `${install.pct}%` }} /></div>
        </div>
      )}
      <Orb active={busy || typing || listening || transcribing} size="min(440px, 52vh, 46vw)" />
      <h2 className="transcript">{listening ? partial || "…" : transcript}</h2>
      <p className="status">{listening ? "Ouvindo…" : transcribing ? "Entendendo…" : status || idleHint}</p>

      {proposal && <div className="actions">
        <button className="btn" onClick={() => { setProposal(null); finish("Cancelado."); }}>Cancelar</button>
        <button className="btn primary" onClick={applySuggestion}>Aplicar iluminação</button>
      </div>}
      {typing && (
        <form className="cmd-input" onSubmit={(e) => { e.preventDefault(); run(text); }}>
          <input ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} placeholder='Ex: "acenda as luzes da sala"' autoFocus />
        </form>
      )}

      <div className="controls">
        <button className={`ctl primary ${listening ? "pulse" : ""}`} title="Falar um comando"
          onClick={() => api.voiceListenNow().catch((e) => setStatus(String(e)))}>
          <Mic size={24} />
        </button>
        <button className="ctl" title="Parar" onClick={() => { setTyping(false); setText(""); setStatus(""); }}>
          <Square size={18} fill="currentColor" />
        </button>
        <button className={`ctl ${typing ? "on" : ""}`} title="Digitar comando" onClick={() => { setTyping((t) => !t); setTimeout(() => inputRef.current?.focus(), 50); }}>
          <Keyboard size={22} />
        </button>
      </div>
    </section>
  );
}
