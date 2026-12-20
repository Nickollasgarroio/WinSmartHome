import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Loader2, Play, Plus, Save, Wand2, X } from "lucide-react";
import { DreamPreview } from "./DreamPreview";
import { aiScenePrompt, blankScene, DREAM_MODES, DreamScene, dotColor, isReverse, isSegmented, makeFlags, parseAiScene } from "../lib/dreamlight";
import { getLang, LANGUAGES, t } from "../lib/i18n";
import { log } from "../lib/logger";

/**
 * Editor de padrões próprios da fita dreamcolor: cores, quantidade, modo, velocidade, brilho,
 * segmentos e direção, com prévia animada. A IA (Ollama) pode montar o padrão a partir de um
 * pedido em linguagem natural; o resultado só vai para a fita quando a pessoa testa ou salva.
 */
export function DreamEditor({ initial, onTry, onSave, onClose }: {
  initial?: DreamScene;
  onTry: (sc: DreamScene) => Promise<void>;
  onSave: (sc: DreamScene) => void;
  onClose: () => void;
}) {
  const [sc, setSc] = useState<DreamScene>(() => (initial ? { ...initial, raw: undefined, colors: [...initial.colors] } : blankScene(t("panel.myScene", { n: 1 }))));
  const [sel, setSel] = useState(0);
  const [ask, setAsk] = useState("");
  const [busy, setBusy] = useState<"ai" | "try" | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const patch = (p: Partial<DreamScene>) => setSc((s) => ({ ...s, ...p, raw: undefined }));
  const setColor = (i: number, p: Partial<{ h: number; s: number }>) => patch({ colors: sc.colors.map((c, k) => (k === i ? { ...c, ...p } : c)) });
  const color = sc.colors[Math.min(sel, sc.colors.length - 1)];
  const segmented = isSegmented(sc);
  const reverse = isReverse(sc);

  async function generate() {
    const model = localStorage.ollamaModel;
    if (!model) return setMsg(t("dreamEd.noModel"));
    const lang = LANGUAGES.find((l) => l.code === getLang())?.name ?? "English";
    setBusy("ai");
    setMsg(t("asst.askingOllama"));
    log("info", "dream", `AI pattern requested (${ask.length} chars)`);
    try {
      const raw = await invoke<string>("ask_ollama", { model, prompt: ask, groups: [], system: aiScenePrompt(lang) });
      const next = parseAiScene(raw, sc.name);
      setSc(next);
      setSel(0);
      setMsg(t("dreamEd.aiReady"));
      log("info", "dream", `AI pattern ready: mode ${next.mode}, ${next.colors.length} colors, speed ${next.speed}`);
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      log("warn", "dream", `AI pattern failed: ${text}`);
      setMsg(t("dreamEd.aiFail", { error: text }));
    } finally {
      setBusy(null);
    }
  }

  async function tryOnStrip() {
    setBusy("try");
    setMsg(null);
    try {
      await onTry(sc);
      setMsg(t("dreamEd.sent"));
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="dream-editor" role="dialog" aria-label={t("dreamEd.title")}>
      <div className="dream-editor-head">
        <b>{t("dreamEd.title")}</b>
        <button className="dream-del" aria-label={t("common.close")} onClick={onClose}><X size={14} /></button>
      </div>

      <div className="dream-ai">
        <input value={ask} placeholder={t("dreamEd.aiPlaceholder")} onChange={(e) => setAsk(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && ask.trim() && !busy) generate(); }} />
        <button className="chip fx" disabled={!ask.trim() || !!busy} onClick={generate}>
          {busy === "ai" ? <Loader2 size={14} className="spin" /> : <Wand2 size={14} />} {t("dreamEd.aiCreate")}
        </button>
      </div>

      <div className="dream-card static">
        <input className="dream-name" value={sc.name} aria-label={t("panel.sceneName")} onChange={(e) => patch({ name: e.target.value })} />
        <DreamPreview scene={sc} />
      </div>

      <div className="dream-field">
        <span>{t("dreamEd.colors", { n: sc.colors.length })}</span>
        <div className="dream-swatches">
          {sc.colors.map((c, i) => (
            <button key={i} className="dream-swatch" aria-pressed={i === sel} aria-label={t("panel.colorN", { h: Math.round(c.h) })}
              style={{ background: dotColor(c) }} onClick={() => setSel(i)} />
          ))}
          {sc.colors.length < 8 && (
            <button className="dream-swatch add" aria-label={t("dreamEd.addColor")} onClick={() => { patch({ colors: [...sc.colors, { h: (color.h + 60) % 360, s: 100 }] }); setSel(sc.colors.length); }}><Plus size={14} /></button>
          )}
          {sc.colors.length > 1 && (
            <button className="dream-swatch add" aria-label={t("dreamEd.removeColor")} onClick={() => { patch({ colors: sc.colors.filter((_, k) => k !== sel) }); setSel(Math.max(0, sel - 1)); }}><X size={14} /></button>
          )}
        </div>
      </div>
      <label className="dream-field">
        <span>{t("panel.color")}</span>
        <input type="range" min={0} max={359} value={color.h} className="slider hue" onChange={(e) => setColor(sel, { h: +e.target.value })} />
      </label>
      <label className="dream-field">
        <span>{t("dreamEd.saturation")} <b>{color.s}%</b></span>
        <input type="range" min={0} max={100} value={color.s} className="slider bright"
          style={{ backgroundImage: `linear-gradient(90deg, hsl(${color.h} 0% 85%), hsl(${color.h} 100% 50%))` }} onChange={(e) => setColor(sel, { s: +e.target.value })} />
      </label>

      <div className="dream-field">
        <span>{t("panel.mode")}</span>
        <div className="climate-options">
          {DREAM_MODES.map((m) => (
            <button key={m.id} aria-pressed={sc.mode === m.id} onClick={() => patch({ mode: m.id })}>{t(`dreamEd.mode.${m.key}`)}</button>
          ))}
        </div>
      </div>
      <label className="dream-field">
        <span>{t("dreamEd.speed")} <b>{sc.speed}</b></span>
        <input type="range" min={1} max={100} value={sc.speed} className="slider bright" onChange={(e) => patch({ speed: +e.target.value })} />
      </label>
      <label className="dream-field">
        <span>{t("panel.brightness")} <b>{sc.bright}%</b></span>
        <input type="range" min={1} max={100} value={sc.bright} className="slider bright" onChange={(e) => patch({ bright: +e.target.value })} />
      </label>
      <div className="dream-field">
        <span>{t("dreamEd.layout")}</span>
        <div className="climate-options">
          <button aria-pressed={segmented} onClick={() => patch({ flags: makeFlags(true, reverse) })}>{t("dreamEd.segmented")}</button>
          <button aria-pressed={!segmented} onClick={() => patch({ flags: makeFlags(false, reverse) })}>{t("dreamEd.whole")}</button>
        </div>
      </div>
      <div className="dream-field">
        <span>{t("dreamEd.direction")}</span>
        <div className="climate-options">
          <button aria-pressed={!reverse} onClick={() => patch({ flags: makeFlags(segmented, false) })}>{t("dreamEd.forward")}</button>
          <button aria-pressed={reverse} onClick={() => patch({ flags: makeFlags(segmented, true) })}>{t("dreamEd.reverse")}</button>
        </div>
      </div>

      <div className="dream-save">
        <button className="chip fx" disabled={!!busy} onClick={tryOnStrip}>{busy === "try" ? <Loader2 size={14} className="spin" /> : <Play size={14} />} {t("dreamEd.try")}</button>
        <button className="chip fx" disabled={!!busy || !sc.name.trim()} onClick={() => onSave({ ...sc, name: sc.name.trim(), custom: true })}><Save size={14} /> {t("common.save")}</button>
      </div>
      <small className="muted">{msg ?? t("dreamEd.hint")}</small>
    </div>
  );
}
