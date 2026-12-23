/** Zoom e deslocamento de um elemento direto no estilo, sem renderizar o React a cada movimento. */
import { MouseEvent, PointerEvent, useCallback, useEffect, useRef, useState } from "react";

const MAX = 4;
const STEP = 1.4;
const DRAG_PX = 4;

export function usePanZoom() {
  const view = useRef<HTMLDivElement>(null);
  const target = useRef<HTMLDivElement>(null);
  const pos = useRef({ z: 1, x: 0, y: 0 });
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const swallow = useRef(false);
  const [zoom, setZoom] = useState(1);
  const [moved, setMoved] = useState(false);

  const apply = useCallback((z: number, x: number, y: number) => {
    const el = target.current;
    if (!el) return;
    // O centro da planta nunca se afasta mais que meia planta: ela não se perde de vista
    const limit = (v: number, size: number) => { const c = (size * (z - 1)) / 2; const m = (size * z) / 2; return Math.min(m, Math.max(-m, v + c)) - c; };
    pos.current = { z, x: limit(x, el.offsetWidth), y: limit(y, el.offsetHeight) };
    el.style.transform = `translate(${pos.current.x}px, ${pos.current.y}px) scale(${z})`;
    el.style.setProperty("--zoom", String(z));
    setZoom(z);
    setMoved(z !== 1 || pos.current.x !== 0 || pos.current.y !== 0);
  }, []);

  /** Aproxima mantendo parado o ponto indicado (ou o centro da área). */
  const zoomBy = useCallback((factor: number, at?: { x: number; y: number }) => {
    const el = target.current;
    const v = view.current;
    if (!el || !v) return;
    const { z, x, y } = pos.current;
    const nz = Math.min(MAX, Math.max(1, z * factor));
    const area = v.getBoundingClientRect();
    const p = at ?? { x: area.left + area.width / 2, y: area.top + area.height / 2 };
    const r = el.getBoundingClientRect();
    const k = nz / z - 1;
    apply(nz, x - (p.x - r.left) * k, y - (p.y - r.top) * k);
  }, [apply]);

  const reset = useCallback(() => apply(1, 0, 0), [apply]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    // Precisa de preventDefault, que o onWheel do React não permite
    const wheel = (e: WheelEvent) => { e.preventDefault(); zoomBy(Math.exp(-e.deltaY * 0.0015), { x: e.clientX, y: e.clientY }); };
    v.addEventListener("wheel", wheel, { passive: false });
    return () => v.removeEventListener("wheel", wheel);
  }, [zoomBy]);

  const handlers = {
    onPointerDown: (e: PointerEvent) => {
      swallow.current = false;
      if (e.button === 0) drag.current = { id: e.pointerId, x: e.clientX - pos.current.x, y: e.clientY - pos.current.y, moved: false };
    },
    onPointerMove: (e: PointerEvent) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      const x = e.clientX - d.x;
      const y = e.clientY - d.y;
      if (!d.moved) {
        if (Math.hypot(x - pos.current.x, y - pos.current.y) < DRAG_PX) return;
        d.moved = true;
        view.current?.setPointerCapture(e.pointerId);
      }
      apply(pos.current.z, x, y);
    },
    onPointerUp: () => { swallow.current = !!drag.current?.moved; drag.current = null; },
    onPointerCancel: () => { drag.current = null; },
    // O clique que encerra um arrasto não seleciona nada
    onClickCapture: (e: MouseEvent) => { if (swallow.current) { swallow.current = false; e.stopPropagation(); } },
  };

  return { view, target, handlers, moved, canIn: zoom < MAX, canOut: zoom > 1, zoomIn: () => zoomBy(STEP), zoomOut: () => zoomBy(1 / STEP), reset };
}
