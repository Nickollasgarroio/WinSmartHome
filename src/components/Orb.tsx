import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";

const SIZE = 440;

/** Orbe animado: ondas mais intensas quando `active`. */
/** `size` em px, ou CSS (ex.: "min(440px, 50vh)") para acompanhar a janela. */
export function Orb({ active, size = SIZE }: { active: boolean; size?: number | string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const levelRef = useRef(0);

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

    const draw = (t: number) => {
      // sobe rápido com a voz, desce devagar
      const target = levelRef.current;
      level += (target - level) * (target > level ? 0.35 : 0.08);
      amp += ((activeRef.current ? 0.75 + level * 1.6 : 0.4) - amp) * 0.12;
      const cx = SIZE / 2;
      const r = SIZE / 2 - 24;
      ctx.clearRect(0, 0, SIZE, SIZE);

      const body = ctx.createRadialGradient(cx, cx * 0.75, r * 0.1, cx, cx, r);
      body.addColorStop(0, "#0c1d55");
      body.addColorStop(1, "#04060f");
      ctx.beginPath();
      ctx.arc(cx, cx, r, 0, Math.PI * 2);
      ctx.fillStyle = body;
      ctx.fill();

      ctx.save();
      ctx.clip();
      ctx.globalCompositeOperation = "lighter";
      const lines = 32;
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
        const hue = 188 + p * 92;
        ctx.strokeStyle = `hsla(${hue}, 95%, 62%, ${0.1 + 0.3 * (1 - Math.abs(p - 0.5) * 2)})`;
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }
      ctx.restore();

      const rim = ctx.createLinearGradient(0, 0, SIZE, SIZE);
      rim.addColorStop(0, "#22d3ee");
      rim.addColorStop(0.5, "#3b82f6");
      rim.addColorStop(1, "#a855f7");
      ctx.save();
      ctx.shadowColor = "#3b82f6";
      ctx.shadowBlur = 24 + 30 * level + 10 * amp;
      ctx.strokeStyle = rim;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cx, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  return <canvas ref={ref} className="orb" style={{ width: size, height: size }} />;
}
