# ReceiptRadar

On-device receipt tracking: snap a photo, OCR it locally, and never miss a
return window or warranty deadline again.

- **Local-first** — every receipt, photo and deadline lives in your browser's
  IndexedDB. No account, no cloud, no telemetry.
- **On-device OCR** — Tesseract.js runs in a Web Worker; the WASM core and
  English language data ship with the app, so nothing is fetched at runtime.
- **Return + warranty deadlines** — computed from a bundled store-policy
  table (Amazon, Best Buy, Costco, Target, Walmart, IKEA, …), with a 30-day /
  12-month default for unknown stores. Per-receipt and per-item overrides win.
- **Timeline** — all deadlines sorted soonest-first; closing-soon (≤7 days)
  and expired states at a glance.
- **CSV export** — your data, your escape hatch.

## Commands

```sh
bun install          # install dependencies
bun run dev          # dev server
bun run lint         # ESLint
bun run typecheck    # tsc --noEmit
bun test             # unit + integration tests (Vitest)
bun run build        # production build → dist/
bun run test:e2e     # Playwright E2E (requires `bun run build` first)
```

## Deployment

`docker build -t receiptradar .` produces an nginx-served image from `dist/`.
See `Dockerfile` and `flake.nix`.
