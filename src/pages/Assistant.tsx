import { useEffect, useRef, useState } from "react";
import { Keyboard, Mic, Square } from "lucide-react";
import { emit } from "@tauri-apps/api/event";
import { Orb } from "../components/Orb";
import { api, Device, InstallProgress, VoiceState } from "../lib/api";
import { parseCommand } from "../lib/commands";

type Props = {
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

export function Assistant({ ensureDevices, focusSignal, onChanged, voiceState, partial, voiceCommand, voiceError, install, onVoiceConsumed }: Props) {
  const [text, setText] = useState("");
  const [transcript, setTranscript] = useState("Como posso ajudar?");
  const [status, setStatus] = useState("");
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

  async function run(cmd: string) {
    if (!cmd.trim()) return;
    setTranscript(cmd.charAt(0).toUpperCase() + cmd.slice(1));
    setText("");
    setBusy(true);
    setStatus("Processando…");
    try {
      const devices = await ensureDevices();
      const res = parseCommand(cmd, devices);
      if ("error" in res) {
        finish(res.error);
        return;
      }
      setStatus(res.summary);
      const results = await Promise.allSettled(res.actions.map((a) => api.sendCommand(a.device.id, a.code, a.value)));
      const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
      finish(failed.length ? `Falhou: ${String(failed[0].reason)}` : `✓ ${res.summary.replace(/^Ligando/, "Ligado").replace(/^Desligando/, "Desligado")}`);
      onChanged();
    } catch (e) {
      finish(String(e));
    } finally {
      setBusy(false);
    }
  }

  const idleHint =
    voiceState === "off" ? "Voz desligada — digite um comando ou ative a voz em Configurações" : "Diga a palavra-chave ou clique no microfone";

  return (
    <section className="assistant">
      {install && (
        <div className="install-banner">
          <span>Preparando a voz · {install.stage} {install.pct}%</span>
          <div className="progress"><i style={{ width: `${install.pct}%` }} /></div>
        </div>
      )}
      <Orb active={busy || typing || listening || transcribing} />
      <h2 className="transcript">{listening ? partial || "…" : transcript}</h2>
      <p className="status">{listening ? "Ouvindo…" : transcribing ? "Entendendo…" : status || idleHint}</p>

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
