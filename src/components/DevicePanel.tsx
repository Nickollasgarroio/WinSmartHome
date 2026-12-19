import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Loader2, Pause, Power, Snowflake, Sparkles, Sun, X } from "lucide-react";
import { api, CATEGORY_LABELS, Device, iconUrl, modeLabel } from "../lib/api";
import { buildCommands, Caps, capsFor, EFFECTS, Intent, refreshDevice, stateOf } from "../lib/devices";
import { log } from "../lib/logger";

const SWATCHES: { h: number; s: number }[] = [
  { h: 0, s: 100 }, { h: 28, s: 100 }, { h: 52, s: 100 }, { h: 120, s: 100 }, { h: 180, s: 100 },
  { h: 230, s: 100 }, { h: 275, s: 100 }, { h: 320, s: 70 },
];

/** Painel com todos os controles que o aparelho suporta. */
export function DevicePanel({ device, onClose, onChange }: { device: Device; onClose: () => void; onChange: (d: Device) => void }) {
  const [d, setD] = useState(device);
  const [caps, setCaps] = useState<Caps | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    capsFor(device).then(setCaps);
    refreshDevice(device).then(setD);
  }, [device]);

  const st = caps ? stateOf(d, caps) : null;
  // Valores locais dos sliders (respondem na hora; o comando vai após uma pausa)
  const [bright, setBright] = useState<number | null>(null);
  const [white, setWhite] = useState<number | null>(null);
  const [hue, setHue] = useState<number | null>(null);
  useEffect(() => {
    if (!st) return;
    setBright(st.brightness ?? null);
    setWhite(st.white ?? null);
    setHue(st.color?.h ?? null);
  }, [caps, d]); // eslint-disable-line react-hooks/exhaustive-deps

  async function apply(intent: Intent, debounce = 0) {
    if (!caps) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      await send(buildCommands(d, caps, intent));
    }, debounce);
  }

  async function send(cmds: { code: string; value: unknown }[]) {
      if (!cmds.length) return;
      setBusy(true);
      try {
        await api.sendCommands(d.id, cmds);
        setError(null);
        // Atualiza o status localmente e confirma com a Tuya
        const nd = { ...d, status: d.status.map((s) => ({ ...s, value: cmds.find((c) => c.code === s.code)?.value ?? s.value })) };
        cmds.forEach((c) => { if (!nd.status.some((s) => s.code === c.code)) nd.status.push({ code: c.code, value: c.value }); });
        setD(nd);
        onChange(nd);
        window.setTimeout(() => refreshDevice(nd).then((r) => { setD(r); onChange(r); }), 1500);
      } catch (e) {
        setError(String(e));
        log("error", d.id.startsWith("lg:") ? "lg" : "tuya", `${d.name}: ${e}`);
      } finally {
        setBusy(false);
      }
  }

  const cur = (code: string) => d.status.find((s) => s.code === code)?.value;
  const setEnum = (code: string, value: string) => send([{ code, value }]);

  const isLight = !!(caps?.bright || caps?.colour || caps?.temp);

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal panel-device" onClick={(e) => e.stopPropagation()}>
        <button className="modal-x" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        <div className="pd-head">
          <div className="dev-icon">{iconUrl(d) ? <img src={iconUrl(d)} alt="" /> : <Power size={22} />}</div>
          <div>
            <h3>{d.name}</h3>
            <p className="hint">{CATEGORY_LABELS[d.category] ?? d.product_name} · {d.online ? "online" : "offline"}{busy && <Loader2 size={12} className="spin" style={{ marginLeft: 6 }} />}</p>
          </div>
          {caps?.power && (
            <button className={`power-btn ${st?.on ? "on" : ""}`} onClick={() => apply({ power: !st?.on })} aria-label="Ligar/desligar">
              <Power size={22} />
            </button>
          )}
        </div>

        {!caps && <div className="scan"><Loader2 size={16} className="spin" /> Lendo recursos do aparelho…</div>}
        {error && <div className="alert">{error}</div>}

        {caps && (caps.bright || caps.colour) && bright !== null && (
          <label className="ctl-row">
            <span><Sun size={15} /> Brilho <b>{bright}%</b></span>
            <input type="range" min={1} max={100} value={bright} className="slider bright"
              onChange={(e) => { const v = +e.target.value; setBright(v); apply({ brightness: v }, 350); }} />
          </label>
        )}

        {caps?.temp && (
          <label className="ctl-row">
            <span><Snowflake size={15} /> Branco {white !== null && <b>{white < 30 ? "quente" : white > 70 ? "frio" : "neutro"}</b>}</span>
            <input type="range" min={0} max={100} value={white ?? 50} className="slider temp"
              onChange={(e) => { const v = +e.target.value; setWhite(v); apply({ white: v }, 350); }} />
          </label>
        )}

        {caps?.colour && (
          <div className="ctl-row">
            <span>Cor {st?.mode === "colour" && <i className="dot" style={{ background: `hsl(${hue ?? 0} 90% 55%)` }} />}</span>
            <input type="range" min={0} max={359} value={hue ?? 0} className="slider hue"
              onChange={(e) => { const v = +e.target.value; setHue(v); apply({ color: { h: v, s: 100 } }, 350); }} />
            <div className="swatches">
              {SWATCHES.map((c) => (
                <button key={c.h} style={{ background: `hsl(${c.h} ${c.s}% 55%)` }} onClick={() => { setHue(c.h); apply({ color: c }); }} aria-label={`Cor ${c.h}`} />
              ))}
              {caps.temp && <button className="white" onClick={() => apply({ white: 50 })} aria-label="Branco" />}
            </div>
          </div>
        )}

        {isLight && (caps?.colour || caps?.temp) && (
          <div className="ctl-row">
            <span><Sparkles size={15} /> Efeitos</span>
            <div className="chips">
              {Object.entries(EFFECTS)
                .filter(([, fx]) => !fx.units || caps?.scene || caps?.colour)
                .filter(([, fx]) => !fx.static?.color || caps?.colour)
                .map(([k, fx]) => <button key={k} className="chip fx" onClick={() => apply({ effect: k })}>{fx.label}</button>)}
            </div>
          </div>
        )}

        {caps?.effects.map((fx) => (
          <div key={fx.code} className="ctl-row">
            <span><Sparkles size={15} /> Cenas do aparelho</span>
            <div className="chips">
              {fx.options.map((o) => <button key={o} className="chip fx" onClick={() => apply({ deviceEffect: { code: fx.code, value: o } })}>{o.replace(/_/g, " ")}</button>)}
            </div>
          </div>
        ))}

        {caps?.setTemp && (
          <div className="ctl-row">
            <span>Temperatura</span>
            <div className="stepper">
              <button onClick={() => apply({ temperature: (st?.temperature ?? 22) - 1 })}><ChevronDown size={18} /></button>
              <b>{st?.temperature ?? "--"} °C</b>
              <button onClick={() => apply({ temperature: (st?.temperature ?? 22) + 1 })}><ChevronUp size={18} /></button>
            </div>
            {caps.acMode && (
              <div className="chips">
                {caps.acMode.options.map((o) => (
                  <button key={o} className={`chip fx ${cur(caps.acMode!.code) === o ? "on" : ""}`} onClick={() => setEnum(caps.acMode!.code, o)}>{modeLabel(o)}</button>
                ))}
              </div>
            )}
            {caps.fan && (
              <div className="chips">
                <span className="hint">Vento</span>
                {caps.fan.options.map((o) => (
                  <button key={o} className={`chip fx ${cur(caps.fan!.code) === o ? "on" : ""}`} onClick={() => setEnum(caps.fan!.code, o)}>{modeLabel(o)}</button>
                ))}
              </div>
            )}
          </div>
        )}

        {(caps?.position || caps?.control) && (
          <div className="ctl-row">
            <span>Cortina {st?.position !== undefined && <b>{st.position}% aberta</b>}</span>
            {caps.position && (
              <input type="range" min={0} max={100} defaultValue={st?.position ?? 0} className="slider bright"
                onChange={(e) => apply({ position: +e.target.value }, 400)} />
            )}
            <div className="chips">
              <button className="chip fx" onClick={() => apply({ curtain: "open" })}>Abrir</button>
              <button className="chip fx" onClick={() => apply({ curtain: "stop" })}><Pause size={13} /> Parar</button>
              <button className="chip fx" onClick={() => apply({ curtain: "close" })}>Fechar</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
