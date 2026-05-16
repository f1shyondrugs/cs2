import { useEffect, useState } from "react";
import type { PriceSourceId } from "../../shared/pricing";
import {
  loadEnabledSources,
  loadPriceSettingsOpen,
  resolveEnabledSources,
  saveEnabledSources,
  savePriceSettingsOpen,
} from "../utils/priceSettings";
import { PriceSourceIcon } from "./PriceSourceIcon";

export interface PriceSourceMeta {
  id: PriceSourceId;
  name: string;
  description: string;
  available: boolean;
}

interface PriceSettingsProps {
  sourcesMeta: PriceSourceMeta[];
  enabled: PriceSourceId[];
  saved: PriceSourceId[];
  onSavedChange: (saved: PriceSourceId[]) => void;
}

export function PriceSettings({
  sourcesMeta,
  enabled,
  saved,
  onSavedChange,
}: PriceSettingsProps) {
  const [open, setOpen] = useState(() => loadPriceSettingsOpen());

  const setPanelOpen = (next: boolean) => {
    setOpen(next);
    savePriceSettingsOpen(next);
  };

  const toggle = (id: PriceSourceId) => {
    const meta = sourcesMeta.find((s) => s.id === id);
    if (!meta?.available) return;
    const nextSaved = saved.includes(id)
      ? saved.filter((s) => s !== id)
      : [...saved, id];
    if (!nextSaved.length) return;
    onSavedChange(nextSaved);
  };

  return (
    <div className="price-settings">
      <button
        type="button"
        className="btn btn-secondary price-settings-toggle"
        onClick={() => setPanelOpen(!open)}
      >
        <span className="price-settings-toggle-label">Price sources</span>
        <span className="price-settings-enabled-icons">
          {enabled.map((id) => (
            <PriceSourceIcon key={id} source={id} size={20} />
          ))}
        </span>
      </button>
      {open && (
        <div className="price-settings-panel">
          <p className="price-settings-hint">
            Each market uses its <strong>lowest</strong> listing. Contract cost picks the{" "}
            <strong>cheapest</strong> market; outcome value picks the <strong>highest</strong>{" "}
            market (best place to sell). Steam is fetched slowly so both markets stay reliable.
            Hover any price to compare. Your
            selection is saved in this browser.
          </p>
          <ul className="price-sources-list">
            {sourcesMeta.map((s) => {
              const checked = saved.includes(s.id);
              const disabled = !s.available;
              const comingSoon =
                s.id === "csmoney" || s.id === "skinmonkey" || s.description === "Coming soon";
              return (
                <li key={s.id}>
                  <label className={disabled ? "disabled" : ""}>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={() => toggle(s.id)}
                    />
                    <span className="source-name">
                      <PriceSourceIcon source={s.id} size={20} showLabel />
                    </span>
                    <span className={`source-desc${comingSoon ? " source-desc-soon" : ""}`}>
                      {comingSoon ? "Coming soon" : s.description}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

export function usePriceSourcesState(
  sourcesMeta: PriceSourceMeta[]
): [PriceSourceId[], PriceSourceId[], (saved: PriceSourceId[]) => void] {
  const [saved, setSaved] = useState<PriceSourceId[]>(() => loadEnabledSources());
  const [enabled, setEnabled] = useState<PriceSourceId[]>(() => loadEnabledSources());

  useEffect(() => {
    if (!sourcesMeta.length) return;
    const available = sourcesMeta.filter((s) => s.available).map((s) => s.id);
    const stored = loadEnabledSources();
    setSaved(stored);
    setEnabled(resolveEnabledSources(stored, available));
  }, [sourcesMeta]);

  const applySaved = (next: PriceSourceId[]) => {
    saveEnabledSources(next);
    setSaved(next);
    if (sourcesMeta.length) {
      const available = sourcesMeta.filter((s) => s.available).map((s) => s.id);
      setEnabled(resolveEnabledSources(next, available));
    } else {
      setEnabled(next);
    }
  };

  return [enabled, saved, applySaved];
}
