import { useEffect, useState } from "react";
import { Leaf, Zap } from "lucide-react";
import { getMode, onMode, setMode, Mode } from "../lib/mode";
import { t } from "../lib/i18n";

/** Cápsula Power (roxo) / Econômico (verde). */
export function ModeSwitch() {
  const [mode, set] = useState<Mode>(getMode());
  useEffect(() => onMode(set), []);
  const pick = (m: Mode) => setMode(m).catch(() => {});
  return (
    <div className="mode-switch" role="radiogroup" aria-label={t("mode.label")}>
      <button role="radio" aria-checked={mode === "power"} className={"power" + (mode === "power" ? " on" : "")} onClick={() => pick("power")}>
        <Zap size={15} /> {t("mode.power")}
      </button>
      <button role="radio" aria-checked={mode === "economy"} className={"economy" + (mode === "economy" ? " on" : "")} onClick={() => pick("economy")}>
        <Leaf size={15} /> {t("mode.economy")}
      </button>
    </div>
  );
}
