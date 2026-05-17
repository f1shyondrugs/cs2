import type { Skin } from "../../shared/types";
import { getRarityStyle } from "../../shared/rarities";
import { getPrimaryMarketUrl } from "../utils/marketLinks";
import { PriceWithSource } from "./PriceWithSource";
import type { PriceQuote, PriceSourceId } from "../../shared/pricing";
import { defaultFloatForWear, wearAbbrev, wearFromFloat } from "../utils/float";
import type { SlotState } from "../types/slot";

interface Props {
  slotIndex: number;
  slot: SlotState;
  price: number | null | undefined;
  marketHashName?: string;
  priceQuote?: PriceQuote;
  enabledSources?: PriceSourceId[];
  priceLoading?: boolean;
  onUpdate: (patch: Partial<SlotState>) => void;
  onRemove: () => void;
}

export function SlotEditor({
  slotIndex,
  slot,
  price,
  marketHashName = "",
  priceQuote,
  enabledSources = [],
  priceLoading,
  onUpdate,
  onRemove,
}: Props) {
  if (!slot.skin) {
    return (
      <div className="slot-editor empty">
        <p>
          <strong>Slot {slotIndex + 1}</strong> — search above and pick a skin to add it here.
        </p>
      </div>
    );
  }

  const skin = slot.skin;
  const rs = getRarityStyle(skin.rarity.id);

  const setFloat = (float: number) => {
    const clamped = Math.max(skin.min_float, Math.min(skin.max_float, float));
    onUpdate({ float: clamped, wear: wearFromFloat(skin, clamped) });
  };

  return (
    <div
      className="slot-editor"
      style={
        {
          "--rarity-color": rs.color,
          "--rarity-bg": rs.bg,
          "--rarity-border": rs.border,
        } as React.CSSProperties
      }
    >
      <div className="slot-editor-header">
        <img src={skin.image} alt="" />
        <div className="slot-editor-info">
          <span className="slot-editor-label">Slot {slotIndex + 1}</span>
          <h3 style={{ color: rs.color }}>
            {(() => {
              const url = getPrimaryMarketUrl(
                marketHashName,
                priceQuote?.buySource ?? null,
                enabledSources
              );
              return url ? (
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="market-item-link"
                >
                  {skin.name}
                  <span className="market-item-link-icon" aria-hidden>
                    ↗
                  </span>
                </a>
              ) : (
                skin.name
              );
            })()}
          </h3>
          <span className="slot-editor-meta">
            {wearAbbrev(slot.wear)} · {skin.collections[0]?.name ?? "—"}
          </span>
        </div>
        <div className="slot-editor-price">
          {priceLoading ? (
            <span className="muted">…</span>
          ) : (
            <PriceWithSource
              price={price ?? priceQuote?.buyPrice}
              marketHashName={marketHashName}
              source={priceQuote?.buySource ?? null}
              bySource={priceQuote?.bySource}
              enabledSources={enabledSources}
              pickMode="lowest"
              iconSize={18}
              floatPrice={priceQuote?.floatPrice}
            />
          )}
        </div>
        <button type="button" className="slot-editor-remove" onClick={onRemove}>
          Remove
        </button>
      </div>

      <div className="slot-editor-controls">
        <div className="control-group">
          <span className="control-label">Wear</span>
          <div className="wear-row">
            {skin.wears.map((w) => (
              <button
                key={w.id}
                type="button"
                className={`wear-btn ${slot.wear === w.name ? "active" : ""}`}
                onClick={() =>
                  onUpdate({ wear: w.name, float: defaultFloatForWear(w.name) })
                }
              >
                {wearAbbrev(w.name)}
              </button>
            ))}
          </div>
        </div>

        <div className="control-group">
          <span className="control-label">Float</span>
          <div className="float-row">
            <input
              type="number"
              className="float-input"
              min={skin.min_float}
              max={skin.max_float}
              step={0.0001}
              value={slot.float}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                if (!isNaN(v)) setFloat(v);
              }}
            />
            <input
              type="range"
              min={skin.min_float}
              max={skin.max_float}
              step={0.001}
              value={slot.float}
              onChange={(e) => setFloat(parseFloat(e.target.value))}
            />
          </div>
        </div>

        <label className="st-toggle">
          <input
            type="checkbox"
            checked={slot.stattrak ?? false}
            onChange={(e) => onUpdate({ stattrak: e.target.checked })}
          />
          StatTrak™
        </label>
      </div>
    </div>
  );
}
