import { useState } from "react";
import { Check } from "lucide-react";
import { AppConfig } from "../lib/api";
import { t } from "../lib/i18n";
import { defaultFeeds, getWeather, weatherDesc } from "../lib/info";

type Props = { cfg: AppConfig; setCfg: (c: AppConfig) => void };

/** Cidade do clima (vazio = automático) e feeds de notícias. */
export function InfoSettings({ cfg, setCfg }: Props) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [feeds, setFeeds] = useState((cfg.news_feeds || []).join("\n"));

  async function testWeather() {
    setMsg(null);
    try {
      const w = await getWeather(cfg.weather_city || "");
      setMsg({ ok: true, text: `${w.place}: ${Math.round(w.temp)} °C, ${weatherDesc(w.code)}` });
    } catch (e) { setMsg({ ok: false, text: String(e) }); }
  }

  return (
    <div className="panel">
      <h3>{t("info.title")}</h3>
      <label>
        {t("info.city")}
        <div style={{ display: "flex", gap: 8 }}>
          <input value={cfg.weather_city || ""} placeholder={t("info.cityAuto")} style={{ flex: 1 }}
            onChange={(e) => setCfg({ ...cfg, weather_city: e.target.value })} />
          <button className="btn ghost" type="button" onClick={testWeather}>{t("info.testWeather")}</button>
        </div>
      </label>
      <p className="hint">{t("info.cityHint")}</p>
      {msg && <span className={msg.ok ? "ok" : "err"}>{msg.ok && <Check size={14} />} {msg.text}</span>}
      <label>
        {t("info.feeds")}
        <textarea rows={3} value={feeds} placeholder={defaultFeeds()[0]}
          onChange={(e) => {
            setFeeds(e.target.value);
            setCfg({ ...cfg, news_feeds: e.target.value.split("\n").map((s) => s.trim()).filter((s) => s.startsWith("http")) });
          }} />
      </label>
      <p className="hint">{t("info.feedsHint")}</p>
    </div>
  );
}
