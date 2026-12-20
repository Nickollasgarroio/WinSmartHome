import { ReactNode, useEffect, useState } from "react";
import { Check, ExternalLink, RefreshCw, Trash2 } from "lucide-react";
import { AppConfig } from "../lib/api";
import { aiKeyStatus, aiModels, aiSetKey, aiTest, PROVIDERS, suggestModel } from "../lib/ai";
import { t } from "../lib/i18n";
import { log } from "../lib/logger";

type Props = { cfg: AppConfig; setCfg: (c: AppConfig) => void; ollama: ReactNode; guided?: boolean };

/** Escolha do provedor de IA (Ollama local ou nuvem com chave do usuário). */
export function AiProviders({ cfg, setCfg, ollama, guided }: Props) {
  const provider = cfg.ai_provider || "ollama";
  const info = PROVIDERS.find((p) => p.id === provider) ?? PROVIDERS[0];
  const [keys, setKeys] = useState<Record<string, boolean>>({});
  const [keyInput, setKeyInput] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const model = cfg.ai_models?.[provider] || "";
  const setModel = (m: string) => setCfg({ ...cfg, ai_models: { ...cfg.ai_models, [provider]: m } });

  useEffect(() => { aiKeyStatus().then(setKeys).catch(() => {}); }, []);

  async function loadModels(p = provider) {
    if (p === "ollama") return;
    setBusy(true);
    try {
      const list = await aiModels(p);
      setModels(list);
      if (!cfg.ai_models?.[p] && list.length) setCfg({ ...cfg, ai_provider: p, ai_models: { ...cfg.ai_models, [p]: suggestModel(p, list) } });
    } catch (e) {
      setModels([]);
      setMsg({ ok: false, text: String(e) });
    } finally { setBusy(false); }
  }

  useEffect(() => {
    setMsg(null);
    setModels([]);
    if (provider !== "ollama" && keys[provider]) loadModels();
  }, [provider, keys[provider]]); // eslint-disable-line react-hooks/exhaustive-deps

  async function saveKey(value: string) {
    setBusy(true);
    try {
      await aiSetKey(provider, value);
      setKeyInput("");
      setKeys(await aiKeyStatus());
      setMsg({ ok: true, text: value ? t("ai.keySaved") : t("ai.keyRemoved") });
    } catch (e) { setMsg({ ok: false, text: String(e) }); }
    finally { setBusy(false); }
  }

  async function test() {
    setBusy(true);
    setMsg(null);
    try { setMsg({ ok: true, text: await aiTest(provider, model) }); }
    catch (e) { setMsg({ ok: false, text: String(e) }); log("warn", "ai", `Provider test failed (${provider})`); }
    finally { setBusy(false); }
  }

  return (
    <div className="panel">
      <h3>{t("ai.title")}</h3>
      <p className="hint">{guided ? t("ai.guided") : t("ai.info")}</p>
      <label>
        {t("ai.provider")}
        <select value={provider} onChange={(e) => { setCfg({ ...cfg, ai_provider: e.target.value }); log("info", "ai", `Provider selected: ${e.target.value}`); }}>
          {PROVIDERS.map((p) => (
            <option key={p.id} value={p.id}>{t(`ai.p.${p.id}`)} · {p.id === "ollama" ? t("ai.local") : p.free ? t("ai.freeKey") : t("ai.paidKey")}</option>
          ))}
        </select>
      </label>
      {provider === "ollama" ? ollama : (
        <>
          <p className="hint">
            {t("ai.cloudNote")}{" "}
            {info.keyUrl && <a href={info.keyUrl} target="_blank">{t("ai.getKey")} <ExternalLink size={12} /></a>}
          </p>
          {keys[provider] ? (
            <span className="ok-line">
              <Check size={16} /> {t("ai.keyStored")}
              <button className="btn ghost" disabled={busy} onClick={() => saveKey("")}><Trash2 size={14} /> {t("ai.removeKey")}</button>
            </span>
          ) : (
            <form className="wake-add" onSubmit={(e) => { e.preventDefault(); if (keyInput.trim()) saveKey(keyInput); }}>
              <input type="password" autoComplete="off" value={keyInput} onChange={(e) => setKeyInput(e.target.value)} placeholder={t("ai.keyPlaceholder")} />
              <button className="btn" type="submit" disabled={busy || !keyInput.trim()}>{t("ai.saveKey")}</button>
            </form>
          )}
          {keys[provider] && (
            <label>
              {t("ai.model")}
              <div style={{ display: "flex", gap: 8 }}>
                <select value={model} onChange={(e) => setModel(e.target.value)} style={{ flex: 1 }}>
                  {!model && <option value="">{t("ai.chooseModel")}</option>}
                  {model && !models.includes(model) && <option value={model}>{model}</option>}
                  {models.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
                <button className="btn ghost" type="button" disabled={busy} onClick={() => loadModels()} aria-label={t("ai.refreshModels")}><RefreshCw size={14} /></button>
                <button className="btn ghost" type="button" disabled={busy || !model} onClick={test}>{t("ai.test")}</button>
              </div>
            </label>
          )}
          <p className="hint">{t("ai.privacy")}</p>
        </>
      )}
      {msg && <span className={msg.ok ? "ok" : "err"}>{msg.ok && <Check size={14} />} {msg.text}</span>}
    </div>
  );
}
