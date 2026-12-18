import { useEffect, useRef, useState } from "react";
import { Keyboard, Mic, Square } from "lucide-react";
import { Orb } from "../components/Orb";
import { api, Device } from "../lib/api";
import { parseCommand } from "../lib/commands";

type Props = { devices: Device[]; ensureDevices: () => Promise<Device[]>; focusSignal: number; onChanged: () => void };

export function Assistant({ ensureDevices, focusSignal, onChanged }: Props) {
  const [text, setText] = useState("");
  const [transcript, setTranscript] = useState("Como posso ajudar?");
  const [status, setStatus] = useState("Digite um comando ou use o atalho");
  const [busy, setBusy] = useState(false);
  const [typing, setTyping] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusSignal) {
      setTyping(true);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [focusSignal]);

  async function run(cmd: string) {
    if (!cmd.trim()) return;
    setTranscript(cmd);
    setText("");
    setBusy(true);
    setStatus("Processando…");
    try {
      const devices = await ensureDevices();
      const res = parseCommand(cmd, devices);
      if ("error" in res) {
        setStatus(res.error);
        return;
      }
      setStatus(res.summary);
      const results = await Promise.allSettled(res.actions.map((a) => api.sendCommand(a.device.id, a.code, a.value)));
      const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
      setStatus(failed.length ? `Falhou: ${String(failed[0].reason)}` : `✓ ${res.summary.replace(/^Ligando/, "Ligado").replace(/^Desligando/, "Desligado")}`);
      onChanged();
    } catch (e) {
      setStatus(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="assistant">
      <Orb active={busy || typing} />
      <h2 className="transcript">{transcript}</h2>
      <p className="status">{status}</p>

      {typing && (
        <form className="cmd-input" onSubmit={(e) => { e.preventDefault(); run(text); }}>
          <input ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} placeholder='Ex: "acenda as luzes da sala"' autoFocus />
        </form>
      )}

      <div className="controls">
        <button className="ctl primary" title="Comando de voz (em breve)" onClick={() => setStatus("Reconhecimento de voz chega na próxima etapa — por enquanto use o teclado.")}>
          <Mic size={24} />
        </button>
        <button className="ctl" title="Parar" onClick={() => { setTyping(false); setText(""); setStatus("Pronto"); }}>
          <Square size={18} fill="currentColor" />
        </button>
        <button className={`ctl ${typing ? "on" : ""}`} title="Digitar comando" onClick={() => { setTyping((t) => !t); setTimeout(() => inputRef.current?.focus(), 50); }}>
          <Keyboard size={22} />
        </button>
      </div>
    </section>
  );
}
