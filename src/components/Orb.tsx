import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { engineCharge } from "../lib/engines";
import { getMode, onMode } from "../lib/mode";

const SIZE = 440;

/** Orbe animado: ondas mais intensas quando `active`. */
/** `size` em px, ou CSS (ex.: "min(440px, 50vh)") para acompanhar a janela. */
export function Orb({ active, size = SIZE }: { active: boolean; size?: number | string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const levelRef = useRef(0);
  const wakeRef = useRef<() => void>(() => {});
  const economyRef = useRef(getMode() === "economy");
  useEffect(() => onMode((m) => { economyRef.current = m === "economy"; }), []);

  useEffect(() => {
    const un = listen<number>("voice-level", (e) => { levelRef.current = e.payload; });
    return () => { un.then((f) => f()); };
  }, []);

  useEffect(() => {
    const c = ref.current!;
    const ctx = c.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    c.width = SIZE * dpr;
    c.height = SIZE * dpr;
    ctx.scale(dpr, dpr);
    let amp = 0.4;
    let level = 0;
    let raf = 0;
    let shown = 0; // carga exibida no anel (suavizada)
    let timer = 0;
    let lastNow = 0;
    let t = 0; // relógio próprio: para com a janela sem foco, e a onda continua de onde estava

    // Próximo quadro. Agendar por timer (e não por requestAnimationFrame direto) evita acordar
    // a GPU na taxa do monitor (até 144 Hz ou mais) quando nada precisa se mexer.
    const next = () => {
      const lively = activeRef.current || levelRef.current > 0.02;
      const fps = lively ? (economyRef.current ? 30 : 60) : document.hasFocus() ? 24 : 1;
      timer = window.setTimeout(() => { raf = requestAnimationFrame(draw); }, Math.max(0, 1000 / fps - 8));
    };
    // Ao focar ou começar a ouvir, não espera o quadro lento terminar
    const wake = () => { clearTimeout(timer); cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); };
    wakeRef.current = wake;

    const draw = (now: number) => {
      next();
      if (document.hidden) return;
      const lively = activeRef.current || levelRef.current > 0.02;
      if (lively || document.hasFocus()) t += Math.min(now - lastNow, 100);
      lastNow = now;
      const { charge, loading } = engineCharge();
      // Sem foco há 1 quadro por segundo: o anel vai direto ao valor
      shown += (charge - shown) * (!lively && !document.hasFocus() ? 1 : charge > shown ? 0.08 : 0.2);
      const waves = Math.max(Math.min(1, shown * 4), activeRef.current ? 0.6 : 0);
      // sobe rápido com a voz, desce devagar
      const target = levelRef.current;
      level += (target - level) * (target > level ? 0.35 : 0.08);
      amp += ((activeRef.current ? 0.75 + level * 1.6 : 0.4) - amp) * 0.12;
      const cx = SIZE / 2;
      const r = SIZE / 2 - 24;
      ctx.clearRect(0, 0, SIZE, SIZE);

      const body = ctx.createRadialGradient(cx, cx * 0.75, r * 0.1, cx, cx, r);
      const eco = economyRef.current;
      body.addColorStop(0, eco ? "#06352a" : "#2a0c55");
      body.addColorStop(1, "#04060f");
      ctx.beginPath();
      ctx.arc(cx, cx, r, 0, Math.PI * 2);
      ctx.fillStyle = body;
      ctx.fill();

      ctx.save();
      ctx.clip();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = waves;
      const lines = economyRef.current ? 16 : 32;
      for (let i = 0; i < lines; i++) {
        const p = i / lines;
        ctx.beginPath();
        for (let x = -r; x <= r; x += 4) {
          const nx = x / r;
          const env = Math.exp(-nx * nx * 2.4);
          const y =
            Math.sin(nx * 3.1 + t * 0.0015 + p * 2.6) * env * r * 0.26 * amp * (0.35 + p * 0.65) +
            Math.sin(nx * 7 - t * 0.0011 + p * 4) * env * r * (0.04 + level * 0.08) * amp;
          if (x === -r) ctx.moveTo(cx + x, cx + y);
          else ctx.lineTo(cx + x, cx + y);
        }
        const hue = eco ? 135 + p * 40 : 255 + p * 50;
        ctx.strokeStyle = `hsla(${hue}, 95%, 62%, ${0.1 + 0.3 * (1 - Math.abs(p - 0.5) * 2)})`;
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }
      ctx.restore();
      ctx.globalAlpha = 1;

      const rim = ctx.createLinearGradient(0, 0, SIZE, SIZE);
      rim.addColorStop(0, eco ? "#34d399" : "#c084fc");
      rim.addColorStop(0.5, eco ? "#10b981" : "#8b5cf6");
      rim.addColorStop(1, eco ? "#a3e635" : "#e879f9");
      // Trilho do anel (vazio = modelos desligados)
      ctx.strokeStyle = "rgba(148, 163, 184, 0.16)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cx, r, 0, Math.PI * 2);
      ctx.stroke();
      // Anel de carga: enche ao acordar, esvazia até liberar os modelos
      if (shown > 0.002) {
        const pulse = loading ? 0.5 + 0.5 * Math.sin(t * 0.006) : 0;
        ctx.save();
        ctx.shadowColor = eco ? "#10b981" : "#8b5cf6";
        ctx.shadowBlur = (24 + 30 * level + 10 * amp) * Math.min(1, shown * 2) + 14 * pulse;
        ctx.strokeStyle = rim;
        ctx.lineWidth = 3;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(cx, cx, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(shown, 1));
        ctx.stroke();
        ctx.restore();
      }

    };
    raf = requestAnimationFrame(draw);
    window.addEventListener("focus", wake);
    return () => {
      wakeRef.current = () => {};
      window.removeEventListener("focus", wake);
      clearTimeout(timer);
      cancelAnimationFrame(raf);
    };
  }, []);
  useEffect(() => { if (active) wakeRef.current(); }, [active]);

  return <canvas ref={ref} className="orb" style={{ width: size, height: size }} />;
}
