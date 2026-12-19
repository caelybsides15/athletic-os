# Architecture (as built)

This describes what was implemented. The approved proposal and the investigation of the five
source projects are in [00-architecture-proposal.md](00-architecture-proposal.md).

## Shape

One static, offline-first web app (PWA). No backend, no account, no sync.

```
┌──────────────────────────── iPhone (Safari home-screen app) ────────────────────────────┐
│  UI (React 19)          src/ui/            5 tabs: Today · Train · Eat · Prep · Body    │
│        │ calls                                                                          │
│  Services               src/services/      transactions, validation, versioning         │
│        │ uses                    │ uses                                                 │
│  Domain (pure functions) src/domain/      units, nutrition, training, analytics         │
│        │                         │                                                      │
│  Database (Dexie → IndexedDB)  src/db/schema.ts   18 tables, schema v1                   │
│  Service worker (Workbox)      caches the app shell, wasm and exercise data offline     │
└────────────────────────────┬────────────────────────────────────────────────────────────┘
                             │ only when the user searches or scans (HTTPS, CORS)
             USDA FoodData Central API          Open Food Facts API
```

### Layers and rules

| Layer | Folder | Rule |
|---|---|---|
| Domain | `src/domain/` | Pure TypeScript. No database, no dates from the clock, no I/O. All the math lives here and is unit/property tested. |
| Database | `src/db/` | Table definitions and ids (UUIDv7, time-ordered). |
| Services | `src/services/` | All writes. Multi-row or read-then-write changes run in one IndexedDB `rw` transaction. Inputs are validated here, not only in the UI. |
| UI | `src/ui/` | Reads through live queries (re-render when data changes); writes only through services. |

### Where the five projects show up

| Source | What was transferred | How |
|---|---|---|
| wger | Exercise library (847 exercises with muscles, equipment, license and author); workout → exercise → set model; RIR logging; program days | `scripts/build-exercises.mjs` converts wger's fixtures into `src/data/exercises.json`. Data only, attribution kept per exercise. No code copied. |
| OpenNutriTracker | Meal-slot food diary, barcode → product lookup, per-100 g model, recent foods | Re-implemented. OFF and USDA mapping in `src/services/sources.ts`. |
| Mealie | Recipe import from a pasted ingredient list, ingredient-line parsing, meal plan → shopping list | Re-implemented (`parseIngredientLine`, `groceryList`). |
| Tandoor | Food/recipe nutrition from linked foods, plan by week, shopping check-off | Ideas only. Tandoor's Commons Clause forbids reuse, so none of its code was copied. |
| GoldenCheetah | Session-RPE load, personal-baseline comparison, longitudinal charts | Only the parts valid for lifting/grappling; see [03-scientific-methods.md](03-scientific-methods.md). PMC/Banister, ACWR and readiness scores deliberately excluded. |

## Data model (key ideas)

Full definitions: `src/db/schema.ts`.

- **Units stored:** grams, kg, kcal, mg sodium, cm. Display units (lb/oz) are converted at the edge
  with exact factors.
- **Unknown ≠ zero:** every nutrient is `number | null`. Sums return `{values, incomplete[]}`, and
  the UI shows `≥` for a lower bound and `?` for an unknown value.
- **Immutable versions:** editing a food or recipe creates a new `FoodVersion` / `RecipeVersion`.
  Food logs store a **snapshot** of the nutrients eaten, so later edits never change history. An
  edit can opt in to "recalculate with corrected version" for a single log.
- **Batches and portions:** cooking stores the actual raw ingredients used (substitutions included)
  and total nutrients from raw weights. Each portion gets a fraction (`grams / cooked weight`, or an
  equal split), so water lost in cooking is not mistaken for calories lost.
- **Inventory safety:** eating a portion is transactional and idempotent (`idempotencyKey` is unique
  on `foodLogs`). Deleting the log returns the portion to stock, and Undo re-consumes it.
- **Sessions snapshot** exercise name, load type and laterality, and each set stores the body weight
  of that day. Later exercise edits or weight changes do not rewrite past e1RM or volume.
- **Provenance:** check-ins mark each field `reported` or `measured`. Foods carry their source (USDA,
  OFF, custom, label) and a "verified against label" flag.

## Concurrency (found and fixed in testing)

The UI fires writes faster than the screen re-renders. Every read-modify-write therefore runs inside
one transaction, and `+/−` and ✓ controls send *deltas* or *toggles* that the service resolves from
the current row, never an absolute value computed from a stale screen. Regression tests cover each
case (`tests/workflow.test.ts`, `tests/body.test.ts`, `tests/training-db.test.ts`).

## Offline and storage

- The Workbox service worker precaches 16 files (1.66 MB): app code, the barcode decoder wasm and
  the exercise library. Updates are applied only when the user taps **Update**.
- `navigator.storage.persist()` is requested at start. Separately, WebKit exempts home-screen web
  apps from Safari's 7-day storage eviction. Neither protects against deleting the app or losing the
  phone; backups do.
- Network calls are only the explicit USDA/OFF searches and lookups. No analytics, telemetry, fonts
  or CDNs.

## Dependencies (runtime)

| Package | Version | License | Why |
|---|---|---|---|
| react, react-dom | 19.3.1 | MIT | UI |
| dexie | 4.4.7 | Apache-2.0 | IndexedDB transactions and live queries |
| zxing-wasm | 3.1.9 | MIT (ZXing-C++ Apache-2.0) | Barcode decoding on-device |
| workbox-window (via vite-plugin-pwa) | 7.4.1 | MIT | Service-worker update prompt |

Dev only: TypeScript 7, Vite 8, vitest 5, fast-check 5, fake-indexeddb 6, vite-plugin-pwa 2,
@vitejs/plugin-react 6. `npm audit --omit=dev`: 0 vulnerabilities (2026-12-19).

## Source map

```
src/domain/    units.ts nutrition.ts training.ts analytics.ts
src/db/        schema.ts ids.ts
src/services/  training.ts food.ts prep.ts body.ts backup.ts settings.ts sources.ts library.ts
src/ui/        App.tsx kit.tsx styles.css components/{Scanner,FoodForms}.tsx
               screens/{Today,Train,Eat,Prep,Body}.tsx
src/data/      exercises.json (generated from wger, CC-BY-SA / CC0)
scripts/       build-exercises.mjs
tests/         nutrition training analytics workflow training-db body (+ helpers)
```

## Changing the schema later

Add a new `this.version(n + 1).stores({...}).upgrade(tx => ...)` block in `src/db/schema.ts`, bump
`SCHEMA_VERSION`, and add a test that restores a version-n backup and checks the upgrade. Backups
from newer versions are refused by older app versions (`validateBackup`).
