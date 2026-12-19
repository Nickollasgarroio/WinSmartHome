import { DeviceIcon } from "./DeviceIcon";
import { useEffect, useRef, useState } from "react";
import { Minus, Plus, Loader2, Pause, Power, Save, Snowflake, Sparkles, Sun, Trash2, X } from "lucide-react";
import { api, CATEGORY_LABELS, Device, modeLabel } from "../lib/api";
import { buildCommands, Caps, capsFor, EFFECTS, Intent, refreshDevice, stateOf } from "../lib/devices";
import { log } from "../lib/logger";
import { DreamPreview } from "./DreamPreview";
import { DREAM_PRESETS, DreamScene, encodeScene, loadCustomScenes, saveCustomScenes, sceneFromRaw } from "../lib/dreamlight";

const SWATCHES: { h: number; s: number }[] = [
  { h: 0, s: 100 }, { h: 28, s: 100 }, { h: 52, s: 100 }, { h: 120, s: 100 }, { h: 180, s: 100 },
  { h: 230, s: 100 }, { h: 275, s: 100 }, { h: 320, s: 70 },
];

/** Painel com todos os controles que o aparelho suporta. */
export function DevicePanel({ device, onClose, onChange, onRemove }: { device: Device; onRemove: (id: string) => Promise<void>; onClose: () => void; onChange: (d: Device) => void }) {
  const [d, setD] = useState(device);
  const [caps, setCaps] = useState<Caps | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const [customScenes, setCustomScenes] = useState<DreamScene[]>(loadCustomScenes);
  const [sceneName, setSceneName] = useState("");
  const [tab, setTab] = useState<"light" | "scenes">("light");
  const [sceneMsg, setSceneMsg] = useState<string | null>(null);

  function storeScenes(list: DreamScene[]) {
    setCustomScenes(list);
    saveCustomScenes(list);
  }

  async function saveCurrentScene() {
    if (!caps?.dream) return;
    try {
      const status = await api.deviceStatus(d.id);
      const raw = status.find((s) => s.code === caps.dream)?.value;
      const scene = typeof raw === "string" ? sceneFromRaw(raw, sceneName.trim() || `Minha cena ${customScenes.length + 1}`) : null;
      if (!scene) return setSceneMsg("Não foi possível ler a cena atual da fita.");
      storeScenes([...customScenes, scene]);
      setSceneName("");
      setSceneMsg(`Cena "${scene.name}" salva.`);
    } catch (e) {
      setSceneMsg(`Falha ao ler a fita: ${e}`);
    }
  }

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

  async function remove() {
    setRemoving(true);
    setError(null);
    try {
      await onRemove(d.id);
    } catch (e) {
      setError(String(e));
      setRemoving(false);
    }
  }

  if (confirming) {
    return (
      <div className="modal-bg">
        <div className="modal panel-device" role="alertdialog" aria-modal="true" aria-labelledby="remove-title">
          <h3 id="remove-title">Excluir {d.name}?</h3>
          <p className="hint">O dispositivo será removido da conta Tuya / Smart Life e de todos os cômodos. Para usá-lo novamente, será necessário pareá-lo de novo.</p>
          {error && <div className="alert" role="alert">{error}</div>}
          <div className="chips">
            <button className="btn ghost" autoFocus disabled={removing} onClick={() => { setConfirming(false); setError(null); }}>Cancelar</button>
            <button className="btn ghost danger" disabled={removing} onClick={remove}>
              <Trash2 size={15} /> {removing ? "Excluindo..." : "Confirmar exclusão"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const cur = (code: string) => d.status.find((s) => s.code === code)?.value;
  const setEnum = (code: string, value: string) => send([{ code, value }]);

  const isLight = !!(caps?.bright || caps?.colour || caps?.temp);
  const showLight = !caps?.dream || tab === "light";
  const pairedLightControls = !!(caps?.temp && (caps.bright || caps.colour) && bright !== null);

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className={`modal panel-device${isLight ? " light-panel" : ""}${pairedLightControls ? " paired-light-controls" : ""}`} onClick={(e) => e.stopPropagation()}>
        <button className="modal-x" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        <div className="pd-head">
          <DeviceIcon device={d} />
          <div>
            <h3>{d.name}</h3>
            <p className="hint">{CATEGORY_LABELS[d.category] ?? d.product_name} · {d.online ? "online" : "offline"}{busy && <Loader2 size={12} className="spin" style={{ marginLeft: 6 }} />}</p>
          </div>
          {caps?.power && (
            <button className={`power-btn ${st?.on ? "on" : ""}`} onClick={() => apply({ power: !st?.on })} aria-label="Ligar/desligar" aria-pressed={!!st?.on}>
              <Power size={22} />
            </button>
          )}
        </div>

        {!caps && <div className="scan"><Loader2 size={16} className="spin" /> Lendo recursos do aparelho…</div>}
        {error && <div className="alert">{error}</div>}

        {caps?.dream && (
          <div className="panel-tabs" role="tablist">
            <button role="tab" aria-selected={tab === "light"} onClick={() => setTab("light")}><Sun size={15} /> Luz</button>
            <button role="tab" aria-selected={tab === "scenes"} onClick={() => setTab("scenes")}><Sparkles size={15} /> Cenas</button>
          </div>
        )}

        {showLight && caps && (caps.bright || caps.colour) && bright !== null && (
          <label className="ctl-row device-control paired-light-control">
            <span className="device-control-title"><Sun size={15} /> Brilho <b>{bright}%</b></span>
            <input type="range" min={1} max={100} value={bright} className="slider bright" style={{ backgroundImage: `linear-gradient(90deg, var(--cyan) ${bright}%, #283549 ${bright}%)` }}
              onChange={(e) => { const v = +e.target.value; setBright(v); apply({ brightness: v }, 350); }} />
            <div className="device-scale"><span>1%</span><span>100%</span></div>
          </label>
        )}

        {showLight && caps?.temp && (
          <label className="ctl-row device-control paired-light-control">
            <span className="device-control-title"><Snowflake size={15} /> Temperatura da luz {white !== null && <b>{white < 30 ? "quente" : white > 70 ? "frio" : "neutro"}</b>}</span>
            <input type="range" min={0} max={100} value={white ?? 50} className="slider temp"
              onChange={(e) => { const v = +e.target.value; setWhite(v); apply({ white: v }, 350); }} />
            <div className="device-scale"><span>Quente</span><span>Frio</span></div>
          </label>
        )}

        {showLight && caps?.colour && (
          <div className="ctl-row device-control">
            <span className="device-control-title">Cor {st?.mode === "colour" && <i className="dot" style={{ background: `hsl(${hue ?? 0} 90% 55%)` }} />}</span>
            <input type="range" min={0} max={359} value={hue ?? 0} aria-label="Cor" className="slider hue"
              onChange={(e) => { const v = +e.target.value; setHue(v); apply({ color: { h: v, s: 100 } }, 350); }} />
            <div className="swatches">
              {SWATCHES.map((c) => (
                <button key={c.h} style={{ background: `hsl(${c.h} ${c.s}% 55%)` }} onClick={() => { setHue(c.h); apply({ color: c }); }} aria-label={`Cor ${c.h}`} />
              ))}
              {caps.temp && <button className="white" onClick={() => apply({ white: 50 })} aria-label="Branco" />}
            </div>
          </div>
        )}

        {showLight && isLight && (caps?.colour || caps?.temp) && (
          <div className="ctl-row device-effects">
            <span><Sparkles size={15} /> Efeitos</span>
            <div className="device-preset-grid">
              {Object.entries(EFFECTS)
                .filter(([, fx]) => !fx.units || caps?.scene || caps?.colour)
                .filter(([, fx]) => !fx.static?.color || caps?.colour)
                .map(([k, fx]) => <button key={k} className="chip fx" onClick={() => apply({ effect: k })}>{fx.label}</button>)}
            </div>
          </div>
        )}

        {caps?.dream && tab === "scenes" && (
          <div className="ctl-row device-effects">
            <div className="dream-grid">
              {[...customScenes, ...DREAM_PRESETS].map((sc) => (
                <div key={sc.id} className="dream-card-wrap">
                  <button className="dream-card" aria-pressed={cur(caps.dream!) === encodeScene(sc)} onClick={() => apply({ dreamScene: sc })}>
                    <b>{sc.name}</b>
                    <DreamPreview scene={sc} />
                  </button>
                  {sc.custom && (
                    <button className="dream-del" aria-label={`Excluir ${sc.name}`} onClick={() => storeScenes(customScenes.filter((x) => x.id !== sc.id))}><X size={13} /></button>
                  )}
                </div>
              ))}
            </div>
            <div className="dream-save">
              <input value={sceneName} placeholder="Nome da cena atual" onChange={(e) => setSceneName(e.target.value)} />
              <button className="chip fx" onClick={saveCurrentScene}><Save size={14} /> Salvar cena atual</button>
            </div>
            {sceneMsg && <small className="muted">{sceneMsg}</small>}
          </div>
        )}

        {caps?.effects.map((fx) => (
          <div key={fx.code} className="ctl-row device-effects">
            <span><Sparkles size={15} /> Cenas do aparelho</span>
            <div className="device-preset-grid">
              {fx.options.map((o) => <button key={o} className="chip fx" aria-pressed={cur(fx.code) === o} onClick={() => apply({ deviceEffect: { code: fx.code, value: o } })}>{o.replace(/_/g, " ")}</button>)}
            </div>
          </div>
        ))}

        {caps?.setTemp && (
          <div className="climate">
            <div className="stepper">
              <button aria-label="Diminuir temperatura" onClick={() => apply({ temperature: (st?.temperature ?? 22) - 1 })}><Minus size={18} /></button>
              <div><span>Temperatura</span><b>{st?.temperature ?? "--"} <small>°C</small></b></div>
              <button aria-label="Aumentar temperatura" onClick={() => apply({ temperature: (st?.temperature ?? 22) + 1 })}><Plus size={18} /></button>
            </div>
            {caps.acMode && (
              <div className="climate-options">
                <span>Modo</span>
                {caps.acMode.options.map((o) => (
                  <button key={o} aria-pressed={cur(caps.acMode!.code) === o} onClick={() => setEnum(caps.acMode!.code, o)}>{modeLabel(o)}</button>
                ))}
              </div>
            )}
            {caps.fan && (
              <div className="climate-options">
                <span>Ventilação</span>
                {caps.fan.options.map((o) => (
                  <button key={o} aria-pressed={cur(caps.fan!.code) === o} onClick={() => setEnum(caps.fan!.code, o)}>{modeLabel(o)}</button>
                ))}
              </div>
            )}
          </div>
        )}

        {(caps?.position || caps?.control) && (
          <div className="ctl-row device-control">
            <span className="device-control-title">Cortina {st?.position !== undefined && <b>{st.position}% aberta</b>}</span>
            {caps.position && (
              <input type="range" min={0} max={100} defaultValue={st?.position ?? 0} aria-label="Abertura da cortina" className="slider bright"
                onChange={(e) => apply({ position: +e.target.value }, 400)} />
            )}
            <div className="device-preset-grid">
              <button className="chip fx" onClick={() => apply({ curtain: "open" })}>Abrir</button>
              <button className="chip fx" onClick={() => apply({ curtain: "stop" })}><Pause size={13} /> Parar</button>
              <button className="chip fx" onClick={() => apply({ curtain: "close" })}>Fechar</button>
            </div>
          </div>
        )}
        {d.id.startsWith("lg:") ? (
          <p className="hint">Para excluir este dispositivo, use o aplicativo LG ThinQ no celular.</p>
        ) : (
          <button className="btn ghost danger" disabled={busy} onClick={() => {
            window.clearTimeout(timer.current);
            setError(null);
            setConfirming(true);
          }}>
            <Trash2 size={15} /> Excluir dispositivo
          </button>
        )}
      </div>
    </div>
  );
}
