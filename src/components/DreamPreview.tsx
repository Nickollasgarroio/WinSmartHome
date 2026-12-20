import { useEffect, useState } from "react";
import { DreamColor, DreamScene, isReverse, isSegmented } from "../lib/dreamlight";

const DOTS = 20;

/** Matiz e saturação interpolados pelo caminho mais curto do círculo de cores. */
function mix(a: DreamColor, b: DreamColor, t: number): DreamColor {
  let dh = b.h - a.h;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  return { h: (a.h + dh * t + 360) % 360, s: a.s + (b.s - a.s) * t };
}

/** Prévia animada de 20 pontos: modo, velocidade, segmentos, direção e brilho da cena. */
export function DreamPreview({ scene }: { scene: DreamScene }) {
  const [time, setTime] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const start = performance.now();
    const id = window.setInterval(() => setTime((performance.now() - start) / 1000), 50);
    return () => window.clearInterval(id);
  }, []);

  const rate = 0.4 + (scene.speed / 100) * 3; // passos por segundo
  const tick = time * rate;
  const cs = scene.colors.length ? scene.colors : [{ h: 0, s: 0 }];
  const dir = isReverse(scene) ? -1 : 1;
  const segmented = isSegmented(scene);
  const span = DOTS / cs.length; // pontos por cor
  const alongStrip = (i: number, offset: number) => {
    const pos = (((i - offset * dir) / span) % cs.length + cs.length) % cs.length;
    const k = Math.floor(pos);
    return mix(cs[k], cs[(k + 1) % cs.length], pos - k);
  };

  let light = 1; // fator de brilho da animação
  const colorAt = (i: number): DreamColor => {
    switch (scene.mode) {
      case 0: // estático
        return segmented ? cs[Math.floor(i / span) % cs.length] : cs[0];
      case 1: { // salto: troca de cor a cada passo
        const k = Math.floor(tick / 2) % cs.length;
        return segmented ? cs[(Math.floor(i / span) + k) % cs.length] : cs[k];
      }
      case 2: { // respiração
        const cycle = tick / 3;
        light = 0.25 + 0.75 * (0.5 - 0.5 * Math.cos((cycle % 1) * Math.PI * 2));
        const k = Math.floor(cycle) % cs.length;
        return segmented ? cs[(Math.floor(i / span) + k) % cs.length] : cs[k];
      }
      case 3: { // piscar
        const k = Math.floor(tick / 1.5);
        light = k % 2 === 0 ? 1 : 0.12;
        const c = Math.floor(k / 2) % cs.length;
        return segmented ? cs[(Math.floor(i / span) + c) % cs.length] : cs[c];
      }
      case 11: // arco-íris
        return { h: (((i * 18 - tick * 25 * dir) % 360) + 360) % 360, s: 100 };
      default: // fluxo
        return segmented ? alongStrip(i, tick) : alongStrip(0, tick);
    }
  };

  const dots = Array.from({ length: DOTS }, (_, i) => colorAt(i));
  const bright = (0.35 + 0.65 * (scene.bright / 100)) * light;
  return (
    <i className="dream-dots" aria-hidden>
      {dots.map((c, i) => (
        <em key={i} style={{ opacity: bright, background: `hsl(${c.h} ${c.s}% ${70 - c.s * 0.2}%)`, boxShadow: `0 0 6px hsl(${c.h} ${c.s}% 55% / .6)` }} />
      ))}
    </i>
  );
}
