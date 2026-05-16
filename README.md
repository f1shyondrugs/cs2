# CS2 Trade-Up Calculator

Web app to plan Counter-Strike 2 trade-up contracts: input 10 skins, see outcome probabilities, predicted float/wear, Steam Market prices, expected value, and profit.

Inspired by tools like [TradeUpSpy](https://www.tradeupspy.com/calculator).

## Features

- **10-slot contract builder** with skin search and rarity filters
- **Per-slot float** and wear controls
- **Collection odds** — how many inputs from each collection affect output pool
- **Outcome probabilities** — equal split within each collection at the next rarity tier
- **Predicted output float** from averaged normalized input floats
- **Live Steam prices** via the public Community Market `priceoverview` API (cached, rate-limited)

## Quick start

```bash
npm install
npm run dev
```

- Frontend: http://localhost:5173
- API: http://localhost:3001

On first run, skin/collection data is downloaded from [ByMykel/CSGO-API](https://github.com/ByMykel/CSGO-API) and cached in `data/`.

## How trade-ups work here

1. All 10 inputs must share the same rarity (Consumer → Industrial → … → Classified).
2. Each input’s collection counts as one “ticket” (e.g. 7 Phoenix + 3 Breakout → 70% / 30%).
3. Within a collection, every skin one tier higher has equal chance.
4. Output float: average of normalized input floats, mapped to the outcome skin’s min/max range.

**Note:** Covert → knife/glove trade-ups use different rules and are not included yet.

## Steam pricing

**Default (no key):** [Community Market `priceoverview`](https://steamcommunity.com/market/priceoverview/) in EUR. Rate limit defaults to **190 requests per 5 minutes** (tune with `STEAM_RATE_LIMIT_MAX` / `STEAM_RATE_LIMIT_WINDOW_MS` in `.env`).

**Optional `STEAM_API_KEY`:** From [steamcommunity.com/dev/apikey](https://steamcommunity.com/dev/apikey). The app tries `ISteamEconomy/GetMarketPrices` once (~30 min cache) to load many prices in one call. That endpoint often does **not** include every market listing; missing items still use Community Market.

Copy `.env.example` to `.env` and set your key if you want to try bulk loading.

Why calculate was slow: each **new** outcome skin used to wait ~3.5s per Steam call. It now uses your cached input prices, prefetches outcomes when 10 slots are filled, and respects the 200/5min budget (~1.6s between fresh calls instead of 3.5s).

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | API + Vite dev server |
| `npm run build` | Production build |
| `npm start` | Run production server |
| `npm run fetch-data` | Refresh cached skin JSON |

## Tech stack

- **Frontend:** React + Vite
- **Backend:** Express (TypeScript)
- **Data:** ByMykel CSGO-API (skins & collections)
