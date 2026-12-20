import { DeviceIcon } from "./DeviceIcon";
import { useEffect, useRef, useState } from "react";
import { Minus, Plus, Loader2, Pause, Pencil, Power, Save, Snowflake, Sparkles, Sun, Trash2, Wand2, X } from "lucide-react";
import { api, categoryLabel, Device, modeLabel } from "../lib/api";
import { buildCommands, Caps, capsFor, EFFECTS, featureLabel, Intent, refreshDevice, stateOf } from "../lib/devices";
import { log } from "../lib/logger";
import { DreamPreview } from "./DreamPreview";
import { DreamEditor } from "./DreamEditor";
import { DREAM_PRESETS, DreamScene, encodeScene, loadCustomScenes, saveCustomScenes, sceneFromRaw } from "../lib/dreamlight";
import { t } from "../lib/i18n";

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
  const [editing, setEditing] = useState<DreamScene | "new" | null>(null);

  function storeScenes(list: DreamScene[]) {
    setCustomScenes(list);
    saveCustomScenes(list);
  }

  async function saveCurrentScene() {
    if (!caps?.dream) return;
    try {
      const status = await api.deviceStatus(d.id);
      const raw = status.find((s) => s.code === caps.dream)?.value;
      const scene = typeof raw === "string" ? sceneFromRaw(raw, sceneName.trim() || t("panel.myScene", { n: customScenes.length + 1 })) : null;
      if (!scene) return setSceneMsg(t("panel.sceneReadFail"));
      storeScenes([...customScenes, scene]);
      setSceneName("");
      setSceneMsg(t("panel.sceneSaved", { name: scene.name }));
    } catch (e) {
      setSceneMsg(t("panel.stripReadFail", { error: String(e) }));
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
          <h3 id="remove-title">{t("panel.removeTitle", { name: d.name })}</h3>
          <p className="hint">{t("panel.removeHint")}</p>
          {error && <div className="alert" role="alert">{error}</div>}
          <div className="chips">
            <button className="btn ghost" autoFocus disabled={removing} onClick={() => { setConfirming(false); setError(null); }}>{t("common.cancel")}</button>
            <button className="btn ghost danger" disabled={removing} onClick={remove}>
              <Trash2 size={15} /> {removing ? t("panel.removing") : t("panel.confirmRemove")}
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
        <button className="modal-x" onClick={onClose} aria-label={t("common.close")}><X size={18} /></button>
        <div className="pd-head">
          <DeviceIcon device={d} />
          <div>
            <h3>{d.name}</h3>
            <p className="hint">{categoryLabel(d.category) ?? d.product_name} · {d.online ? t("common.online") : t("common.offline").toLowerCase()}{busy && <Loader2 size={12} className="spin" style={{ marginLeft: 6 }} />}</p>
          </div>
          {caps?.power && (
            <button className={`power-btn ${st?.on ? "on" : ""}`} onClick={() => apply({ power: !st?.on })} aria-label={t("panel.power")} aria-pressed={!!st?.on}>
              <Power size={22} />
            </button>
          )}
        </div>

        {!caps && <div className="scan"><Loader2 size={16} className="spin" /> {t("panel.loadingCaps")}</div>}
        {error && <div className="alert">{error}</div>}

        {caps?.dream && (
          <div className="panel-tabs" role="tablist">
            <button role="tab" aria-selected={tab === "light"} onClick={() => setTab("light")}><Sun size={15} /> {t("panel.tabLight")}</button>
            <button role="tab" aria-selected={tab === "scenes"} onClick={() => setTab("scenes")}><Sparkles size={15} /> {t("panel.tabScenes")}</button>
          </div>
        )}

        {showLight && caps && (caps.bright || caps.colour) && bright !== null && (
          <label className="ctl-row device-control paired-light-control">
            <span className="device-control-title"><Sun size={15} /> {t("panel.brightness")} <b>{bright}%</b></span>
            <input type="range" min={1} max={100} value={bright} className="slider bright" style={{ backgroundImage: `linear-gradient(90deg, var(--cyan) ${bright}%, #283549 ${bright}%)` }}
              onChange={(e) => { const v = +e.target.value; setBright(v); apply({ brightness: v }, 350); }} />
            <div className="device-scale"><span>1%</span><span>100%</span></div>
          </label>
        )}

        {showLight && caps?.temp && (
          <label className="ctl-row device-control paired-light-control">
            <span className="device-control-title"><Snowflake size={15} /> {t("panel.lightTemp")} {white !== null && <b>{white < 30 ? t("panel.warm") : white > 70 ? t("panel.cold") : t("panel.neutral")}</b>}</span>
            <input type="range" min={0} max={100} value={white ?? 50} className="slider temp"
              onChange={(e) => { const v = +e.target.value; setWhite(v); apply({ white: v }, 350); }} />
            <div className="device-scale"><span>{t("panel.warmScale")}</span><span>{t("panel.coldScale")}</span></div>
          </label>
        )}

        {showLight && caps?.colour && (
          <div className="ctl-row device-control">
            <span className="device-control-title">{t("panel.color")} {st?.mode === "colour" && <i className="dot" style={{ background: `hsl(${hue ?? 0} 90% 55%)` }} />}</span>
            <input type="range" min={0} max={359} value={hue ?? 0} aria-label={t("panel.color")} className="slider hue"
              onChange={(e) => { const v = +e.target.value; setHue(v); apply({ color: { h: v, s: 100 } }, 350); }} />
            <div className="swatches">
              {SWATCHES.map((c) => (
                <button key={c.h} style={{ background: `hsl(${c.h} ${c.s}% 55%)` }} onClick={() => { setHue(c.h); apply({ color: c }); }} aria-label={t("panel.colorN", { h: c.h })} />
              ))}
              <button className="white" onClick={() => apply(caps.temp ? { white: 50 } : { color: { h: 0, s: 0 } })} aria-label={t("panel.white")} />
            </div>
          </div>
        )}

        {showLight && isLight && (caps?.colour || caps?.temp) && (
          <div className="ctl-row device-effects">
            <span><Sparkles size={15} /> {t("panel.effects")}</span>
            <div className="device-preset-grid">
              {Object.entries(EFFECTS)
                .filter(([, fx]) => !fx.units || caps?.scene || caps?.colour)
                .filter(([, fx]) => !fx.static?.color || caps?.colour)
                .map(([k, fx]) => <button key={k} className="chip fx" onClick={() => apply({ effect: k })}>{t(fx.label)}</button>)}
            </div>
          </div>
        )}

        {caps?.dream && tab === "scenes" && (
          <div className="ctl-row device-effects">
            <div className="dream-grid">
              {[...customScenes, ...DREAM_PRESETS].map((sc) => (
                <div key={sc.id} className="dream-card-wrap">
                  <button className="dream-card" aria-pressed={cur(caps.dream!) === encodeScene(sc)} onClick={() => apply({ dreamScene: sc })}>
                    <b>{sc.custom ? sc.name : t(`dream.${sc.id}`)}</b>
                    <DreamPreview scene={sc} />
                  </button>
                  {sc.custom && (
                    <>
                      <button className="dream-del" aria-label={t("panel.deleteScene", { name: sc.name })} onClick={() => storeScenes(customScenes.filter((x) => x.id !== sc.id))}><X size={13} /></button>
                      <button className="dream-del dream-edit" aria-label={t("dreamEd.edit", { name: sc.name })} onClick={() => setEditing(sc)}><Pencil size={12} /></button>
                    </>
                  )}
                </div>
              ))}
            </div>
            {editing ? (
              <DreamEditor
                initial={editing === "new" ? undefined : editing}
                onTry={(sc) => send(buildCommands(d, caps, { dreamScene: sc }))}
                onSave={(sc) => {
                  const exists = customScenes.some((x) => x.id === sc.id);
                  storeScenes(exists ? customScenes.map((x) => (x.id === sc.id ? sc : x)) : [...customScenes, sc]);
                  log("info", "dream", `Pattern ${exists ? "updated" : "saved"}: mode ${sc.mode}, ${sc.colors.length} colors`);
                  setSceneMsg(t("panel.sceneSaved", { name: sc.name }));
                  setEditing(null);
                }}
                onClose={() => setEditing(null)}
              />
            ) : (
              <button className="chip fx" onClick={() => setEditing("new")}><Wand2 size={14} /> {t("dreamEd.new")}</button>
            )}
            <div className="dream-save">
              <input value={sceneName} placeholder={t("panel.sceneName")} onChange={(e) => setSceneName(e.target.value)} />
              <button className="chip fx" onClick={saveCurrentScene}><Save size={14} /> {t("panel.saveScene")}</button>
            </div>
            {sceneMsg && <small className="muted">{sceneMsg}</small>}
          </div>
        )}

        {caps?.effects.map((fx) => (
          <div key={fx.code} className="ctl-row device-effects">
            <span><Sparkles size={15} /> {t("panel.deviceScenes")}</span>
            <div className="device-preset-grid">
              {fx.options.map((o) => <button key={o} className="chip fx" aria-pressed={cur(fx.code) === o} onClick={() => apply({ deviceEffect: { code: fx.code, value: o } })}>{o.replace(/_/g, " ")}</button>)}
            </div>
          </div>
        ))}

        {caps?.setTemp && (
          <div className="climate">
            <div className="stepper">
              <button aria-label={t("panel.tempDown")} onClick={() => apply({ temperature: (st?.temperature ?? 22) - 1 })}><Minus size={18} /></button>
              <div><span>{t("panel.temperature")}</span><b>{st?.temperature ?? "--"} <small>°C</small></b></div>
              <button aria-label={t("panel.tempUp")} onClick={() => apply({ temperature: (st?.temperature ?? 22) + 1 })}><Plus size={18} /></button>
            </div>
            {caps.acMode && (
              <div className="climate-options">
                <span>{t("panel.mode")}</span>
                {caps.acMode.options.map((o) => (
                  <button key={o} aria-pressed={cur(caps.acMode!.code) === o} onClick={() => setEnum(caps.acMode!.code, o)}>{modeLabel(o)}</button>
                ))}
              </div>
            )}
            {caps.fan && (
              <div className="climate-options">
                <span>{t("panel.fan")}</span>
                {caps.fan.options.map((o) => (
                  <button key={o} aria-pressed={cur(caps.fan!.code) === o} onClick={() => setEnum(caps.fan!.code, o)}>{modeLabel(o)}</button>
                ))}
              </div>
            )}
          </div>
        )}

        {(caps?.position || caps?.control) && (
          <div className="ctl-row device-control">
            <span className="device-control-title">{t("panel.curtain")} {st?.position !== undefined && <b>{t("panel.curtainOpenPct", { n: st.position })}</b>}</span>
            {caps.position && (
              <input type="range" min={0} max={100} defaultValue={st?.position ?? 0} aria-label={t("panel.curtainLevel")} className="slider bright"
                onChange={(e) => apply({ position: +e.target.value }, 400)} />
            )}
            <div className="device-preset-grid">
              <button className="chip fx" onClick={() => apply({ curtain: "open" })}>{t("panel.open")}</button>
              <button className="chip fx" onClick={() => apply({ curtain: "stop" })}><Pause size={13} /> {t("panel.stop")}</button>
              <button className="chip fx" onClick={() => apply({ curtain: "close" })}>{t("panel.closeCurtain")}</button>
            </div>
          </div>
        )}
        {!!caps?.extras.length && (
          <div className="ctl-row device-control device-extras">
            <span className="device-control-title">{t("panel.moreControls")}</span>
            {caps.extras.map((x) => {
              const v = cur(x.code);
              if (x.kind === "bool") return (
                <label key={x.code} className="extra-row">
                  <span>{featureLabel(x.code)}</span>
                  <input type="checkbox" role="switch" checked={v === true} disabled={busy} onChange={(e) => send([{ code: x.code, value: e.target.checked }])} />
                </label>
              );
              if (x.kind === "enum") return (
                <div key={x.code} className="climate-options">
                  <span>{featureLabel(x.code)}</span>
                  {x.options.map((o) => <button key={o} aria-pressed={v === o} onClick={() => send([{ code: x.code, value: o }])}>{modeLabel(o)}</button>)}
                </div>
              );
              const r = x.range;
              const num = typeof v === "number" ? v : r.min;
              return (
                <label key={x.code} className="extra-row">
                  <span>{featureLabel(x.code)} <b>{num / 10 ** r.scale}</b></span>
                  <input type="range" className="slider bright" min={r.min} max={r.max} step={r.step} defaultValue={num}
                    onChange={(e) => { const val = +e.target.value; window.clearTimeout(timer.current); timer.current = window.setTimeout(() => send([{ code: x.code, value: val }]), 500); }} />
                </label>
              );
            })}
          </div>
        )}
        {d.id.startsWith("lg:") ? (
          <p className="hint">{t("panel.lgRemoveHint")}</p>
        ) : (
          <button className="btn ghost danger" disabled={busy} onClick={() => {
            window.clearTimeout(timer.current);
            setError(null);
            setConfirming(true);
          }}>
            <Trash2 size={15} /> {t("panel.removeDevice")}
          </button>
        )}
      </div>
    </div>
  );
}
