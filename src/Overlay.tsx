import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Orb } from "./components/Orb";
import { VoiceState } from "./lib/api";

/** Card flutuante acima da taskbar, mostrado quando a janela principal está fechada/minimizada. */
export function Overlay() {
  const [state, setState] = useState<VoiceState>("idle");
  const [text, setText] = useState("");
  const [status, setStatus] = useState("Ouvindo…");
  const hideTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const win = getCurrentWindow();
    const scheduleHide = (ms: number) => {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = window.setTimeout(() => {
        win.hide();
        setText("");
      }, ms);
    };
    const subs = [
      listen<VoiceState>("voice-state", (e) => {
        setState(e.payload);
        if (e.payload === "listening") {
          window.clearTimeout(hideTimer.current);
          setStatus("Ouvindo…");
        } else if (e.payload === "transcribing") {
          setStatus("Entendendo…");
        } else {
          scheduleHide(4000);
        }
      }),
      listen<string>("voice-partial", (e) => setText(e.payload)),
      listen<string>("voice-command", (e) => {
        setText(e.payload.charAt(0).toUpperCase() + e.payload.slice(1));
        setStatus("Executando…");
      }),
      listen<string>("command-result", (e) => {
        setStatus(e.payload);
        scheduleHide(2500);
      }),
      listen<string>("voice-error", (e) => {
        setStatus(e.payload);
        scheduleHide(3500);
      }),
    ];
    return () => subs.forEach((p) => p.then((f) => f()));
  }, []);

  return (
    <div className="overlay-card" data-tauri-drag-region>
      <Orb active={state === "listening" || state === "transcribing"} size={84} />
      <div className="overlay-text" data-tauri-drag-region>
        <h2>{text || "…"}</h2>
        <p>{status}</p>
      </div>
    </div>
  );
}
