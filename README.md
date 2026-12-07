# DPD Log

A personal iPhone web app for logging DPD shifts, seeing what each day earned, and exporting a pay period to Excel.

## What it does

- **Log**: after a shift, pick the route at the top (it starts on the last one you used), enter parcels delivered, collections completed and parcels collected (type, or tap/hold the − / + buttons), then **Save shift**. A pop-up shows what you earned and how it was worked out.
- **History**: last-4-weeks total, this week, average shift, a daily earnings chart (tap a bar), and every shift grouped by week. Tap a shift to edit or delete it.
- **Export**: pick a date range (defaults to 4 weeks; choosing a From date sets To = 27 days later) or use a shortcut, then **Share Excel file** to send it by email, WhatsApp, Files, etc. The `.xlsx` has a *Daily Log* sheet (route, counts, rates, live formulas and totals) and a *Summary* sheet (weekday/weekend split, weekly and per-route breakdowns).
- **Settings**: your driver number (saved until you change it, printed on every export), your routes, pay rates, an optional pay-period start date (adds “This/Last pay period” export shortcuts), and backup/restore.

Earnings = parcels delivered × delivery rate (weekday £1.20, weekend £1.40)
+ collections × £1.20 (covers the first parcel at each collection)
+ extra parcels × 5p, where extra parcels = parcels collected − collections.

These are the default rates; change them in Settings if they ever change.
Each shift stores the rates it was saved with, so changing rates later doesn't rewrite past pay.

## Install on iPhone

The app is hosted with GitHub Pages at **https://lewieslygraphics-design.github.io/DPD-Driverlog/**.

One-time setup on GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main`, folder `/ (root)` → Save**. The site is live a minute or two later.

1. Open the link above in **Safari**.
2. Tap **Share → Add to Home Screen**.
3. Open it from the Home Screen icon. It runs full-screen and works offline.

Updates pushed to `main` appear the next time the app is opened with signal (open it twice if a change doesn't show at once).

## Your data

Data is stored on the phone (browser `localStorage`). Nothing is sent anywhere. Use **Settings → Back up data** now and then; **Restore from backup** brings it back (for example on a new phone).

## Files

| File | Purpose |
|---|---|
| `index.html` | Page structure |
| `styles.css` | Liquid-glass theme |
| `app.js` | App logic |
| `xlsx-lite.js` | Built-in Excel writer (no outside libraries) |
| `sw.js` | Offline support. Bump `CACHE` when you change files so phones pick up the update. |
| `manifest.webmanifest`, `icons/` | Home Screen name and icons (`coin.webp` is the in-app logo; `icon-*.png` are the Home Screen icons) |
