import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Orb } from "./components/Orb";
import { api, VoiceState } from "./lib/api";
import { t, useLang } from "./lib/i18n";

/** Card flutuante acima da taskbar, mostrado quando a janela principal está fechada/minimizada. */
export function Overlay() {
  useLang();
  const [state, setState] = useState<VoiceState>("idle");
  const [text, setText] = useState("");
  const [status, setStatus] = useState(t("voice.listening"));
  const hideTimer = useRef<number | undefined>(undefined);
  const holdMs = useRef(1000);

  useEffect(() => {
    const win = getCurrentWindow();
    api.getConfig().then((c) => (holdMs.current = Math.round((c.card_hold_secs ?? 1) * 1000))).catch(() => {});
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
          setStatus(t("voice.listening"));
        } else if (e.payload === "transcribing") {
          setStatus(t("voice.understanding"));
        } else {
          scheduleHide(Math.max(holdMs.current, 1500));
        }
      }),
      listen<string>("voice-partial", (e) => setText(e.payload)),
      listen<string>("voice-command", (e) => {
        api.getConfig().then((c) => (holdMs.current = Math.round((c.card_hold_secs ?? 1) * 1000))).catch(() => {});
        setText(e.payload.charAt(0).toUpperCase() + e.payload.slice(1));
        setStatus(t("voice.running"));
      }),
      listen<string>("command-result", (e) => {
        setStatus(e.payload);
        scheduleHide(holdMs.current);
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
