import { Cpu, Home, ListChecks, Mic, Settings, Terminal, Workflow } from "lucide-react";
import { VersionMenu } from "./VersionMenu";
import logo from "../logo.png";
import { t } from "../lib/i18n";

export type Page = "assistant" | "home" | "devices" | "lists" | "routines" | "console" | "settings";

const ITEMS: { id: Page; label: string; icon: typeof Mic }[] = [
  { id: "assistant", label: "nav.assistant", icon: Mic },
  { id: "home", label: "nav.home", icon: Home },
  { id: "devices", label: "nav.devices", icon: Cpu },
  { id: "lists", label: "nav.lists", icon: ListChecks },
  { id: "routines", label: "nav.routines", icon: Workflow },
  { id: "settings", label: "nav.settings", icon: Settings },
  { id: "console", label: "nav.console", icon: Terminal },
];

export function Sidebar({ page, onChange, connected }: { page: Page; onChange: (p: Page) => void; connected: boolean | null }) {
  return (
    <aside className="sidebar">
      <div className="brand" data-tauri-drag-region>
        <img src={logo} alt="" />
        <span>WinSmartHome</span>
      </div>
      <nav>
        {ITEMS.map(({ id, label, icon: Icon }) => (
          <button key={id} className={page === id ? "active" : ""} onClick={() => onChange(id)} title={t(label)}>
            <Icon size={20} strokeWidth={1.7} />
            <span className="nav-label">{t(label)}</span>
          </button>
        ))}
      </nav>
      <div className={`conn ${connected ? "ok" : connected === false ? "err" : ""}`}>
        <i />
        <span>{connected ? t("conn.ok") : connected === false ? t("conn.tuyaOff") : t("conn.checking")}</span>
      </div>
      <VersionMenu />
    </aside>
  );
}
