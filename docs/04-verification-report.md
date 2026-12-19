# Verification report

Date: 2026-12-19. Build: commit `d653d8b` (code identical to the report commit). Environment: MacBook (Apple
silicon), macOS, Node 24.20, Chromium-based in-app browser.

**Not tested on an iPhone.** Everything below was run on the Mac. Section 5 lists what only a real
phone can confirm.

## 1. Automated checks

| Check | Command | Result |
|---|---|---|
| Unit, property and workflow tests | `npm test` | **72 passed, 0 failed** (6 files) |
| Type check (strict, `noUncheckedIndexedAccess`) | `npx tsc --noEmit` | clean |
| Production build | `npm run build` | succeeds; 16 precached files, 1.66 MB |
| Dependency vulnerabilities (shipped code) | `npm audit --omit=dev` | 0 |

### What the tests cover

| File | Covers |
|---|---|
| `tests/nutrition.test.ts` | exact unit conversions; fraction/range parsing; per-serving → per-100 g; unknown-vs-zero propagation; volume refused without density; batch fractions sum to 1 (property test); ingredient-line parsing |
| `tests/training.test.ts` | effective load for all 6 load types (hand-computed); e1RM against Epley by hand and the >10-rep cut-off; hard-set counting; progression rules including assisted direction; rep-max table |
| `tests/analytics.test.ts` | OLS slope against a known line; trend gates; rolling-mean gates; sRPE; wellness flag needs 2 consecutive days and ≥14 baseline days, single bad day and missing day not flagged; Spearman (including lag) against hand-ranked data; adherence excludes unlogged days |
| `tests/workflow.test.ts` | food → recipe → plan → grocery list → cook (with substitution) → portions → eat → delete restores the portion → undo; editing a food does not change past logs; unequal portion weights; backup round-trip; corrupt/foreign/newer-schema backups rejected with nothing changed; rapid plan taps |
| `tests/training-db.test.ts` | programmed session carries loads forward, rotates the program day and suggests progression; substitution moves history to the performed exercise; editing a past set updates history; invalid input rejected; set ✓ sees a just-typed value and never invents reps |
| `tests/body.test.ts` | concurrent check-in saves keep every field; reported/measured provenance; validation ranges; weight stored in kg |

## 2. Calculations verified by hand in the running app

| Case | App showed | Hand calculation |
|---|---|---|
| 6 oz USDA chicken breast (112 kcal/100 g) | 170.1 g · 191 kcal · P 38 | 6 × 28.3495 = 170.10 g; 1.701 × 112 = 190.5 |
| Recipe: 907 g chicken + 500 g rice (365 kcal/100 g), 5 servings | 568 kcal · P 48 · $1.53 / serving · 31 g P/$ | (1016 + 1825)/5 = 568.2; (204.1 + 35.7)/5 = 48.0; ($6.66 + $0.99)/5 = $1.53; 239.8/7.65 = 31.3 |
| Grocery list for 5 planned portions | chicken 2 lb ($6.66, 1 × 3 lb pack), rice 1.1 lb ($0.99) | 9.99 × 2/3 = 6.66; 4.50 × 1.102/5 = 0.99 |
| Cooked with 950 g chicken instead of 907 g, 2000 g cooked, 5 portions | 578 kcal · P 50 per 400 g portion | (950 × 1.12 + 1825)/5 = 577.8; (213.75 + 35.65)/5 = 49.9 |
| Day total after chicken + 1 portion | 768 kcal · 88 g P | 190.5 + 577.8 = 768.3; 38.3 + 49.9 = 88.2 |
| USDA item with no carb value | "C ?" in results, carbs counted as incomplete | stored `null`, not 0 |

## 3. Workflows exercised in the browser at iPhone size (375 × 812)

| Workflow | Result |
|---|---|
| Create a program from the wger library (Bench Press, Assisted Pull-Up) | OK |
| Start from Today → log sets → ✓ → finish with session RPE → summary | OK, after fixes D2 and D3 below |
| Load carries down to empty sets; assisted-load column labeled "assist lb" | OK |
| Next-time suggestion after first session | "Not enough history yet" (correct: needs 2) |
| USDA live search → save with price → log 6 oz | OK; double tap on Log created one entry |
| Paste-list recipe import: matched food, created missing food, removed a line | OK |
| Plan → Shop → Cook (changed grams, cooked weight) → Stock | OK, after fix D4 |
| Eat portion from Today (double tap) → Undo | one portion logged; Undo restored stock and totals (after fix D5) |
| Check-in rapid taps | every value kept (after fix D1) |
| Body Trends / Insights / Data with little data | correct "needs N more days" messages; no NaN; no console errors |
| Weight 139.2 lb saved and shown | OK |

Not exercised in the browser (unit/workflow-tested only): backup download through the share sheet,
restore from a picked file, CSV downloads, Open Food Facts search and barcode lookup against the live
service, the camera scanner, the activity logger, the exercise detail chart with real history.

## 4. Measured performance (Mac, Chromium, built app via `vite preview`)

| Metric | Value | Notes |
|---|---|---|
| Time to Today screen with targets | 25–29 ms (5 runs) | warm start, files from the service-worker cache; M-series Mac; **iPhone will be slower** |
| JS heap after load | 21.6 MB | Chromium `performance.memory` |
| Long tasks (> 50 ms) during load | 0 | |
| Storage used (app files + test data) | 4.1 MB | `navigator.storage.estimate()` |
| Download on first visit | 1.66 MB raw (about 600 KB compressed) | main JS 141 KB gz, barcode wasm 419 KB gz (loaded only when scanning), exercises 37 KB gz |
| Idle CPU | none by design | no timers except the workout clock (1 s) during an open session and the rest timer |

Estimates, not measured: a year of daily use (about 5 sets × 4 sessions/week, 6 food logs/day,
daily check-in) adds roughly 5–10 MB of IndexedDB data, well within iOS limits.

## 5. Not verified (needs a real iPhone)

1. Home-screen install, offline launch and the update banner on iOS Safari (WebKit; the tests ran
   on Chromium).
2. The camera barcode scanner (getUserMedia in a standalone PWA) and decode speed.
3. The share sheet for backups and CSV, and file picking for restore.
4. Storage persistence over weeks; WebKit's eviction exemption for home-screen apps.
5. Touch ergonomics with the on-screen keyboard (number pad covering fields).
6. Open Food Facts response mapping on many real products (unit-tested on sample shapes only).
7. Performance on the phone.

Suggested first-week check on the phone: install, log for 3 days, make a backup, delete and
reinstall the app, restore, and confirm everything is back.

## 6. Defects found and fixed during verification

| # | Defect | Found by | Fix | Regression test |
|---|---|---|---|---|
| D1 | Rapid check-in taps kept only the last field changed (lost update) | browser | read-modify-write in one transaction; same fix for settings, plan and grocery checks | `body.test.ts` concurrent saves |
| D2 | ✓ right after typing reps sometimes said "Enter reps first" (stale read) | browser | `toggleSetDone` reads the row inside the transaction | `training-db.test.ts` set completion |
| D3 | ✓ with empty reps could fill in the top of the rep range (an invented number) | review | fills only from last session's reps, else refuses | same |
| D4 | Five quick + taps on the plan stored 1 portion | browser | `adjustPlanned` applies a delta inside the transaction | `workflow.test.ts` quick taps |
| D5 | Double tap on Eat showed an error that hid the Undo toast | browser | 800 ms per-batch tap guard (inventory was already safe) | manual |
| D6 | Assisted exercises: lowering assistance blocked the "increase" suggestion | doc review | compare assistance in the reverse direction | `training.test.ts` assisted |
| D7 | `startSession` failed: settings table missing from the transaction | tests | added to the transaction scope | `training-db.test.ts` |

## 7. Known limitations (open)

- No sync. Data entered on one device stays there (approved default).
- Set-type cycling (W/D/F) on a fast double tap advances once, not twice. This is harmless.
- USDA `DEMO_KEY` is rate-limited (a 10-per-hour limit was seen in testing); a free personal key is
  recommended.
- Open Food Facts data is crowdsourced. The plausibility warning catches only gross errors.
- The exercise library is English only, and wger fixtures from the pinned commit are static until
  `npm run data:exercises` is re-run.
- Recipe import parses ingredient lists, not recipe web pages (no scraping, no server).
- No charts for weekly hard sets per muscle yet (calculated in the domain layer; not on screen).
