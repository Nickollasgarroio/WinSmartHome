import { useState } from "react";
import { Check, Loader2, X } from "lucide-react";
import { t } from "../lib/i18n";

/** Campo de renomear no lugar do título. Enter salva, Esc cancela; vazio volta ao nome original. */
export function RenameField({ value, placeholder, label, onSave, onClose }: {
  value: string; placeholder: string; label: string; onSave: (name: string) => Promise<void>; onClose: () => void;
}) {
  const [name, setName] = useState(value);
  const [saving, setSaving] = useState(false);

  async function submit() {
    if (saving) return;
    if (name.trim() === value.trim()) return onClose();
    setSaving(true);
    try {
      await onSave(name.trim());
      onClose();
    } catch {
      setSaving(false); // o painel mostra o erro; o texto digitado fica
    }
  }

  return (
    <form className="rename-field" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <input autoFocus maxLength={60} value={name} placeholder={placeholder} aria-label={label} disabled={saving}
        onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }} />
      <button type="submit" className="icon-btn" disabled={saving} aria-label={t("common.save")} title={t("common.save")}>
        {saving ? <Loader2 size={15} className="spin" /> : <Check size={16} />}
      </button>
      <button type="button" className="icon-btn" disabled={saving} onClick={onClose} aria-label={t("common.cancel")} title={t("common.cancel")}><X size={16} /></button>
    </form>
  );
}
