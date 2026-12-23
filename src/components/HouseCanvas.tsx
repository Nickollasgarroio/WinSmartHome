import { useEffect, useRef, useState } from "react";
import { HouseRenderer, loadHouse, RoomLight } from "../lib/house";
import { t } from "../lib/i18n";

/** Casa 3D com a luz de cada cômodo. Abre já no estado atual e anima só as mudanças. */
export function HouseCanvas({ lights }: { lights: Record<string, RoomLight> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<HouseRenderer | null>(null);
  const latest = useRef(lights);
  latest.current = lights;
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    let alive = true;
    loadHouse().then((images) => {
      if (!alive) return;
      renderer.current = new HouseRenderer(canvas.current!, images);
      renderer.current.setLights(latest.current, 0);
      setState("ready");
    }).catch(() => { if (alive) setState("error"); });
    return () => { alive = false; renderer.current?.dispose(); renderer.current = null; };
  }, []);

  useEffect(() => { renderer.current?.setLights(lights); }, [lights]);

  return (
    <>
      <canvas ref={canvas} className={`house ${state}`} aria-hidden="true" />
      {state === "error" && <div className="alert plan-error" role="alert">{t("home.planError")}</div>}
    </>
  );
}
