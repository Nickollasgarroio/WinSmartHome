import { useEffect, useState } from "react";
import { DreamColor, DreamScene } from "../lib/dreamlight";

const DOTS = 20;

/** Matiz e saturação interpolados pelo caminho mais curto do círculo de cores. */
function mix(a: DreamColor, b: DreamColor, t: number): DreamColor {
  let dh = b.h - a.h;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  return { h: (a.h + dh * t + 360) % 360, s: a.s + (b.s - a.s) * t };
}

/** Prévia animada: as cores da cena correm pela fita, na velocidade da cena. */
export function DreamPreview({ scene }: { scene: DreamScene }) {
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const start = performance.now();
    const step = 0.4 + (scene.speed / 100) * 3; // posições por segundo
    const id = window.setInterval(() => setOffset(((performance.now() - start) / 1000) * step), 50);
    return () => window.clearInterval(id);
  }, [scene.speed]);

  const cs = scene.colors.length ? scene.colors : [{ h: 0, s: 0 }];
  const span = DOTS / cs.length; // pontos por cor
  return (
    <i className="dream-dots" aria-hidden>
      {Array.from({ length: DOTS }, (_, i) => {
        const pos = (((i - offset) / span) % cs.length + cs.length) % cs.length;
        const k = Math.floor(pos);
        const c = mix(cs[k], cs[(k + 1) % cs.length], pos - k);
        return <em key={i} style={{ background: `hsl(${c.h} ${c.s}% ${70 - c.s * 0.2}%)`, boxShadow: `0 0 6px hsl(${c.h} ${c.s}% 55% / .6)` }} />;
      })}
    </i>
  );
}
