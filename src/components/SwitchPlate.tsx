import { useState } from "react";
import { Pencil } from "lucide-react";
import { Device } from "../lib/api";
import { keyLabel } from "../lib/devices";
import { t } from "../lib/i18n";
import { RenameField } from "./RenameField";

/** Interruptor de parede desenhado: uma placa com uma tecla física por canal do aparelho. */
export function SwitchPlate({ device, codes, disabled, onToggle, onRename }: {
  device: Device; codes: string[]; disabled: boolean;
  onToggle: (codes: string[], on: boolean) => void;
  onRename: (code: string, name: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const isOn = (code: string) => device.status.find((s) => s.code === code)?.value === true;

  return (
    <div className="ctl-row device-control plate-box">
      <div className="plate-head">
        <span>{t("panel.keys")}</span>
        {codes.length > 1 && (
          <>
            <button disabled={disabled} onClick={() => onToggle(codes, true)}>{t("panel.allOn")}</button>
            <button disabled={disabled} onClick={() => onToggle(codes, false)}>{t("panel.allOff")}</button>
          </>
        )}
      </div>
      <div className="plate" style={{ gridTemplateColumns: `repeat(${Math.min(codes.length, 4)}, minmax(0, 1fr))` }}>
        {codes.map((code) => {
          const on = isOn(code);
          return (
            <button key={code} className="plate-key" role="switch" aria-checked={on} aria-label={keyLabel(device, code)} disabled={disabled}
              onClick={() => onToggle([code], !on)}>
              <i className="plate-led" />
            </button>
          );
        })}
      </div>
      {editing ? (
        <RenameField key={editing} value={device.key_names?.[editing] ?? ""} placeholder={keyLabel({ ...device, key_names: {} }, editing)}
          label={t("panel.renameOf", { name: keyLabel(device, editing) })}
          onSave={(name) => onRename(editing, name)} onClose={() => setEditing(null)} />
      ) : (
        <div className="plate-names" style={{ gridTemplateColumns: `repeat(${Math.min(codes.length, 4)}, minmax(0, 1fr))` }}>
          {codes.map((code) => (
            <button key={code} onClick={() => setEditing(code)} title={t("panel.renameOf", { name: keyLabel(device, code) })}>
              <span>{keyLabel(device, code)}</span>
              <small>{isOn(code) ? t("common.on") : t("common.off")}</small>
              <Pencil size={12} aria-hidden />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
