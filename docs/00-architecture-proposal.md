# Personal Athletic OS — Architecture Approval Checkpoint (Stages 1–7)

Status: **awaiting approval**. No application code has been written yet.
Date: 2026-12-19

---

## 0. What was actually done, and what was not

**Done (verified):**
- Shallow-cloned (last 30 commits) all five repositories and read source directly: models, services, helpers, manifests, license files, fixtures.
- Ran live HTTP requests against Open Food Facts and USDA FoodData Central to check CORS headers and rate-limit headers.
- Searched for platform documentation (iOS web app storage, camera) and MyFitnessPal export rules.

**Not done (no pretending):**
- I did **not** install or run any of the five applications, or their test suites.
- I did **not** review issue trackers or PRs in depth. Maintenance status comes from commit dates and release tags only.
- I have **not** tested anything on a real iPhone. iOS camera behavior in a home-screen web app is a known risk (§6.4). I will verify it on your phone early in implementation.
- The evidence on iOS storage quotas and on the "persistent storage" grant is mixed. It is treated as a risk, not a settled fact.

### Versions examined

| Repo | Commit | Commit date | Version |
|---|---|---|---|
| wger-project/wger | `44761f131632771281559471d0d62094585e0e2f` | 2026-12-10 | `2.8.0-dev.6` (wger/version.py) |
| simonoppowa/OpenNutriTracker | `5048a9b57f4ab08b17699af556c280f7f058e07c` | 2026-11-09 | `2.7.0+69` (pubspec.yaml) |
| mealie-recipes/mealie | `9d5c28cbab6a7e2922244e3f33059a96313ee5df` | 2026-12-18 | `v3.33.0` |
| TandoorRecipes/recipes | `40f34e2454c46e0a69838cd57d0358da0ecb4694` | 2026-12-14 | `2.7.8` |
| GoldenCheetah/GoldenCheetah | `f7bc44b2b641538a1d60fc690e47a23608cbd599` | 2026-12-18 | `snapshot` tag |

All five were committed to within the last six weeks, so all are actively maintained.

---

## 1. Stage one — repository findings

### 1.1 wger (AGPL-3.0; exercise data CC-BY-SA 3/4 and CC0)

- **Architecture:** Django 6 + DRF monolith with Postgres, Redis and Celery (`pyproject.toml`: `celery[redis]`, `django-redis`, `psycopg`). The default install is a Docker compose stack. There is a separate Flutter mobile app. It also uses PowerSync for offline sync (`wger/manager/powersync.py`, `wger/utils/powersync.py`).
- **Training model (verified):**
  - `manager/models/log.py::WorkoutLog` holds weight, reps, rir, rest and notes. It also stores the **targets** (`weight_target`, `repetitions_target`, `rir_target`) next to the actual values, plus a `weight_unit`/`repetitions_unit` foreign key and a link to the `session`.
  - `session.py::WorkoutSession` holds start and end times and an `impression`.
  - The routine structure runs Routine → Day → Slot → SlotEntry (`slot_entry.py`).
  - Progression rules live in `abstract_config.py::AbstractChangeConfig`. Each rule has an `iteration`, an operation (+, −, replace), a step (absolute or percent), a `repeat` flag, and `requirements` (log conditions).
- **1RM:** `manager/one_rep_max.py` uses Brzycki, returns `None` outside 1 ≤ reps < 37, and adds RIR to reps. This is a small, sound reference design.
- **Nutrition:** `nutrition/models/ingredient.py`. `energy`, `protein`, `carbohydrates` and `fat` are **non-nullable**, stored per 100 g. So "unknown" cannot be told apart from "0". That fails your requirement. `NutritionLog` references the live `ingredient` with no snapshot, so editing an ingredient silently rewrites history.
- **Exercise database (the most valuable asset):**
  - `exercises/fixtures/translations.json` has 2,429 translations, 872 of them English. `exercise-base-data.json` has 872 exercises, each with category, muscles, equipment and `variation_group`.
  - Licenses are recorded per row: CC-BY-SA 4 (1,606), CC-BY-SA 3 (344), CC0 (85), and none (394).
- **Reuse verdict:**
  - Import the **exercise dataset** as data, with attribution and share-alike kept for those rows.
  - Port the 1RM logic as a pattern.
  - Borrow the "target vs actual on every set" idea.
  - Do **not** run wger. It needs Postgres, Redis, Celery and a server that stays on, and its nutrition model is unsuitable.

### 1.2 OpenNutriTracker (GPL-3.0)

- **Architecture:** Flutter app with local Hive CE storage (`hive_ce`). It uses `mobile_scanner` for barcodes and `supabase_flutter` for its backend food search, read with an anonymous key (`lib/core/utils/env.dart`). It is on the iOS App Store.
- **Data model (verified):**
  - `MealNutrimentsDBO` stores `energyKcal100`, `carbohydrates100`, `fat100` and `proteins100` as **nullable doubles** (`double?`). This is the right way to model "missing".
  - `IntakeDBO` embeds a full `MealDBO` **snapshot** inside each intake, so history stays fixed after a food is edited. This is the correct pattern, and I will adopt it.
  - Food sources include OFF, FDC (`MealSourceDBO.fdc`), and backend codes such as `fdc_sr_legacy`.
- **Integration boundary:** There is none. Data lives in Hive on the phone, and there is no API, so it cannot be integrated with other modules.
- **Reuse verdict:** Copy the design patterns: nullable nutrients, a snapshot on each log, the OFF/FDC source split, and OFF micronutrient repair. Reuse no code. Dart/Flutter code cannot be used in a web app. A native iOS build would need Xcode and free provisioning that expires every 7 days without the $99/yr developer program.

### 1.3 Mealie (AGPL-3.0)

- **Architecture:** FastAPI + SQLAlchemy + Alembic, with a Nuxt/Vue frontend, deployed by Docker.
- **Recipe model (verified):**
  - `db/models/recipe/nutrition.py` stores recipe nutrition as **free-text strings** per recipe (`calories: str`, `protein_content: str`). Nutrition is **not computed from ingredients**.
  - `IngredientFoodModel` (`db/models/recipe/ingredient.py`) has no nutrient fields. It has aliases, substitutions, labels and `on_hand`.
- **Shopping list:** `services/household_services/shopping_lists.py::merge_items` merges items by food and unit, converting to a standard unit. This is a good reference for grocery aggregation.
- **Import:** URL import uses the `recipe-scrapers==15.14.0` library (MIT). It also has an ingredient parser (`ingredient-parser-nlp==2.10.0`) and an optional OpenAI parser.
- **Reuse verdict:**
  - Mealie contributes the **workflow model**: meal plan → shopping list with unit-aware merging, and recipe scaling.
  - `recipe-scrapers` is the best import library, but it is Python, so it needs a server or a Mac-side script (§6.6).
  - Do not run Mealie. Its nutrition is not computed, which defeats batch-portion logging.

### 1.4 Tandoor Recipes (AGPL-3.0 **plus Commons Clause**)

- **Architecture:** Django + Vue 3, with Postgres or SQLite.
- **Food model (verified):**
  - In `cookbook/models.py`, `Food` has `properties_food_amount` (default 100), `properties_food_unit`, `fdc_id` and `open_data_slug`.
  - `PropertyType`/`Property`/`FoodProperty` form a generic nutrient system.
  - `UnitConversion` defines conversions per food, which covers volume to mass.
- **Nutrition calculation (verified):** `cookbook/helper/property_helper.py::calculate_recipe_properties` sums `(amount_in_food_unit / properties_food_amount) × property_amount` and carries a `missing_value` flag. This is the right algorithm: computed from ingredients, with an explicit marker for unknowns. It also has `fdc_helper.py` for USDA import.
- **Missing:** There is no cooked-batch, cooked-weight or portion-inventory concept (no such fields in `models.py`).
- **License:** The Commons Clause forbids *selling* the software. That is harmless for personal use, but it makes Tandoor not OSI-open. I will **copy no Tandoor code**. I will reimplement the published algorithm idea, which is a calculation method and not copyrightable expression.
- **Reuse verdict:** Use it as the **reference design for nutrition computed from ingredients and per-food unit conversion**.

### 1.5 GoldenCheetah (GPL-3.0)

- **Architecture:** Qt/C++ desktop application. Nothing is reusable in a web or phone context.
- **Analytics examined:**
  - `Metrics/PMCData.cpp`: exponentially weighted load with τ = 7 days (STS) and 42 days (LTS). The decay is `exp(-1/τ)` (line 134).
  - `Metrics/Banister.h`: impulse-response fitness/fatigue fit with p0, k1, k2, t1, t2.
  - `Metrics/TRIMPPoints.cpp`: TRIMP from heart rate, including a session-RPE variant.
  - `Metrics/HrvMetrics.cpp`: SDNN, SDANN and related metrics computed from RR intervals.
  - `Core/Measures.cpp`: generic time-series "measures" groups (weight, HRV and so on) with metric and imperial units.
- **Transfer verdict** (detail in §5):
  - Keep: the **measures concept** (typed daily series with units and source), and **rolling or exponentially weighted load displays** as descriptive summaries only.
  - Exclude: Banister/PMC "fitness, fatigue and form" as physiological claims, power/TSS metrics, HR-TRIMP (you have no HR stream), and RR-interval HRV (you have no RR data).

### 1.6 Capability-to-source matrix

| Capability | Best source | Decision | Evidence |
|---|---|---|---|
| Exercise catalog (≈870 exercises, muscles, equipment, variations) | wger fixtures | **Reuse data** (CC-BY-SA attribution kept) | `exercises/fixtures/*.json` |
| Set/rep/load/RIR logging with targets | wger `WorkoutLog` | **Adapt design**, implement independently | `manager/models/log.py` |
| Routine and progression rules | wger `AbstractChangeConfig` | **Simplify**: double progression with suggestions only | iteration rule engine is overkill for one user |
| e1RM | wger `one_rep_max.py` | **Adapt** (Epley/Brzycki, capped reps, RIR-adjusted) | |
| Barcode scanning | ONT `mobile_scanner` | **Reuse library equivalent**: a JS/WASM ZXing decoder (native `BarcodeDetector` is absent in iOS Safari) | |
| Food database | OFF + USDA FDC | **Integrate via API** (both verified CORS `*`) plus a **bundled USDA subset** for offline use | live headers, §6.5 |
| Nullable nutrients, log snapshot | ONT | **Adapt design** | `meal_nutriments_dbo.dart`, `intake_dbo.dart` |
| Recipe nutrition from ingredients, missing flag | Tandoor | **Reimplement algorithm** | `property_helper.py` |
| Per-food unit conversions (cup → g) | Tandoor `UnitConversion` | **Reimplement** | |
| Meal plan → grocery aggregation | Mealie | **Reimplement** (mass-normalized, simpler) | `shopping_lists.py::merge_items` |
| URL recipe import | Mealie `recipe-scrapers` | **Deferred**: needs a server; MVP gets paste-text import | CORS |
| Batch cooking → portions → inventory | none of the five | **Build new**: the central integration | |
| Training-load trends | GoldenCheetah PMC | **Adapt as descriptive sRPE rolling sums only** | `PMCData.cpp` |
| HRV, TRIMP, Banister, power metrics | GoldenCheetah | **Omit** (no inputs, invalid transfer) | |
| Body measures series | GoldenCheetah Measures | **Adapt concept** | `Core/Measures.cpp` |
| Mealie vs Tandoor overlap | — | **One recipe system** using Tandoor's computed-nutrition model, Mealie's planning and shopping flow, and a batch layer neither has | |

---

## 2. Stage two — architecture selection

### 2.1 The deciding constraint

Your MacBook is not always on, and the iPhone is the primary interface. **Any design where the phone depends on the Mac being awake fails at the gym and the store.** So the phone must hold the authoritative data and work offline.

### 2.2 Alternatives evaluated

- **A. Run existing apps and integrate them through APIs.** wger + Mealie (or Tandoor) in Docker on the Mac, plus ONT on the phone.
- **B. Single local-first PWA.** One TypeScript web app, installed to the iPhone home screen, with data stored on the phone (IndexedDB). It is served as static files over HTTPS and calls OFF/FDC directly. No server.
- **C. Hybrid.** One small server on the Mac (FastAPI + SQLite) with a PWA front end, reached through Tailscale.
- **D. Native or cross-platform app** (SwiftUI, Flutter, React Native).

Scores run 1–5, higher is better.

| Criterion | A | **B** | C | D |
|---|---|---|---|---|
| Development complexity | 2 (glue between 3 schemas) | **4** | 3 | 2 |
| Data consistency | 1 (3 databases, no shared IDs) | **5** (one store) | 4 | 5 |
| iPhone usability | 2 (3 UIs) | **4** | 4 | 5 |
| Offline | 1 (Mac must be on) | **5** | 2 (needs sync layer) | 5 |
| Sync reliability | 1 | **4** (nothing to sync; backups) | 2 | 4 |
| Hosting needs | 1 (Docker, Postgres, Redis, always-on) | **5** (static files) | 2 | 3 |
| Resource use (Mac) | 1 (≈1–2 GB RAM for containers, estimated) | **5** (none at rest) | 3 | 4 |
| Recurring cost | 4 | **5** ($0) | 5 | 2 ($99/yr, or re-sign every 7 days) |
| Security | 2 (several network services) | **4** (no server holding data) | 3 | 5 |
| Maintainability | 1 (4 upstream upgrade paths) | **4** | 3 | 3 |
| License fit | 3 | **4** | 4 | 4 |
| Ease of modification | 2 | **4** | 3 | 2 |
| **Total** | 21 | **53** | 38 | 44 |

**Selected: B, a local-first PWA.**

Rejected:
- **A** gives you five apps forced together: no shared IDs, and it breaks when the Mac sleeps.
- **C** reintroduces the always-on Mac.
- **D** is blocked by Apple signing costs. Its only real advantage is HealthKit.

### 2.3 Platform feasibility (iOS home-screen web app)

| Capability | Feasible? | Notes |
|---|---|---|
| Camera barcode scanning | **Likely**, must verify on device | `getUserMedia` needs HTTPS. Home-screen camera has had WebKit bugs. **Fallback: type the barcode digits**, which is always available. |
| Offline storage | **Yes**, with caveats | Home-screen web apps are exempt from Safari's 7-day inactivity eviction. A storage-pressure purge is still possible, so **regular backups are mandatory, not optional** (§6.7). |
| Background sync | **No** | iOS gives web apps no background sync. Not needed, because there is no server to sync with. |
| Notifications | Partial | Web Push works for home-screen apps since iOS 16.4 but needs a push server. **Excluded from the MVP.** Use iOS Reminders or Calendar for cooking and check-in reminders. |
| Apple Health read | **No** | HealthKit has no web API. Alternative: import the manual "Export All Health Data" zip, which is valuable later. |

### 2.4 Proposed stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript (strict) | One language end to end; type safety for unit handling |
| UI | React 19 + Vite | Most common, so best AI-assisted maintainability; Vite builds static files |
| Storage | IndexedDB via **Dexie** (Apache-2.0) | Mature on Safari, small, indexed queries, versioned schema migrations. Considered **SQLite-WASM/OPFS** instead: real constraints, but heavier and with more iOS edge cases. Integrity is enforced in a tested domain layer. |
| Offline shell | Service worker (vite-plugin-pwa / Workbox) | App loads with no network |
| Barcode | `zxing-wasm` or `@zxing/library` | Pure client; license checked at install |
| Charts | Small dependency (uPlot or plain SVG) | Low CPU |
| Tests | Vitest + fast-check (property-based) + Playwright (WebKit engine, iPhone viewport) | Playwright WebKit is closer to Safari than Chrome emulation. Not a substitute for the real device. |
| Repo license | **AGPL-3.0-or-later** | Lets us port wger snippets; compatible with GPL-3 sources; no effect on personal use |

---

## 3. Stage three — unified data model

### 3.1 Canonical rules

- **IDs:** Every record has a UUIDv7, plus `createdAt`, `updatedAt` and `deletedAt` (soft delete, for undo and any future merge sync).
- **Units:**
  - Mass is stored as **grams**, load as **kg**, energy as **kcal**, volume as **ml**.
  - Each logged set also keeps the **exactly entered value and unit** (`135 lb` stays `135 lb`), so nothing changes through float round-trips.
  - Conversion uses lb = 0.45359237 kg exactly and oz = 28.349523125 g.
- **Nutrients:** Stored per 100 g. Each nutrient is a `number | null`, where **null means unknown and 0 means a known zero**. Every food records its `source` (usda / off / custom / label) and a `verified` flag set by you.
- **Immutability:** Food, recipe and exercise *definitions* are edited by creating a new **version**. Every log row stores **resolved values** (grams eaten, nutrients eaten, load type at the time), so later edits cannot rewrite history.

### 3.2 Entity-relationship diagram

```mermaid
erDiagram
  FOOD ||--|{ FOOD_VERSION : "edits create"
  FOOD_VERSION ||--o{ FOOD_UNIT : "cup, slice, package to grams"
  RECIPE ||--|{ RECIPE_VERSION : "edits create"
  RECIPE_VERSION ||--|{ RECIPE_INGREDIENT : has
  RECIPE_INGREDIENT }o--|| FOOD_VERSION : uses
  MEAL_PLAN_ENTRY }o--|| RECIPE_VERSION : plans
  MEAL_PLAN_ENTRY ||--o| BATCH : "cooked as"
  GROCERY_LIST ||--|{ GROCERY_ITEM : contains
  GROCERY_ITEM }o--|| FOOD : "aggregated by"
  BATCH }o--|| RECIPE_VERSION : "made from"
  BATCH ||--|{ BATCH_INGREDIENT : "actuals and substitutions"
  BATCH_INGREDIENT }o--|| FOOD_VERSION : uses
  BATCH ||--|{ PORTION : "divided into"
  FOOD_LOG }o--o| FOOD_VERSION : "food source"
  FOOD_LOG }o--o| PORTION : "portion source"
  EXERCISE ||--o{ EXERCISE : "variation of"
  PROGRAM ||--|{ PROGRAM_DAY : has
  PROGRAM_DAY ||--|{ PLANNED_EXERCISE : has
  PLANNED_EXERCISE }o--|| EXERCISE : prescribes
  SESSION ||--|{ SESSION_EXERCISE : contains
  SESSION_EXERCISE }o--|| EXERCISE : performs
  SESSION_EXERCISE ||--|{ SET_LOG : has
  ACTIVITY }o--|| ACTIVITY_TYPE : "wrestling, BJJ, run"
  DAILY_CHECKIN ||--o{ MEASUREMENT : "same day"
```

### 3.3 Nutrition and batch invariants (the central integration)

1. **Batch totals come from raw ingredient actuals:** `batch.nutrients[k] = Σ (ingredient_g / 100 × per100[k])`. If any contributing ingredient's value for `k` is null, the total is flagged **incomplete** and the known lower bound is shown.
2. **Cooked weight changes density, not energy.** Water loss does not remove calories. If you record `cooked_g`, then `portion.nutrients = batch.nutrients × portion_g / cooked_g`. Without a cooked weight, a portion is a **fraction of the batch**: equal division, or uneven portions entered by fraction.
3. **Portions are inventory:**
   - Σ portion masses (or fractions) ≤ the batch total. The difference is "unportioned remainder".
   - Each portion has a status: available, partly eaten, eaten or discarded.
4. **No double-counting:**
   - A `FOOD_LOG` references **either** a food version **or** a portion, never both.
   - Eating a portion creates a log of `fraction ≤ remaining fraction` and decrements the portion in the **same transaction**.
   - Logs carry an idempotency key, so a double-tapped submit is a no-op.
5. **History never changes:**
   - Editing a recipe creates a new `RECIPE_VERSION`. Existing batches point at the old version.
   - Every log stores its computed grams and nutrients.
   - **Correcting** a past log is an explicit edit of that log, shown as edited.
6. **Substitutions** happen at the batch level: `BATCH_INGREDIENT` may differ from the recipe. The recipe itself is unchanged.
7. **Volume units** (cups) convert only through a `FOOD_UNIT` with a known gram weight. Without one, the quantity is flagged and excluded from totals rather than guessed.

### 3.4 Training invariants

- Each exercise has:
  - `loadType`: barbell, dumbbell (load recorded **per hand**), machine/cable, bodyweight, weighted bodyweight or assisted bodyweight.
  - `laterality`: bilateral, or unilateral (sets can be logged per side).
  - `variationOf`: links variations to a parent exercise.
- `SET_LOG` stores the entered load and unit, reps, an optional RIR, a set type (warm-up, working, drop, failure), and the **loadType at log time**.
- **Effective load** for bodyweight exercises = bodyweight on that date (nearest weigh-in within ±7 days; otherwise *unknown*) + added weight, or − assistance. It is computed, never stored over the entered value.
- **Substitutions:** A session exercise may replace a planned one and keeps a `replacesPlannedId`. Its history shows under the exercise actually performed.
- **Activities:**
  - Wrestling, BJJ and similar sports are logged as type, duration, session RPE (CR-10), optional rounds and notes.
  - Runs also take distance and pace.
  - They are never squeezed into sets and reps.

### 3.5 Recovery model

- `DAILY_CHECKIN`, one per date. All fields are nullable, and each field records its **source**: reported, measured or imported.
  - Essential (≈10 s): sleep hours, sleep quality, energy, soreness, stress (1–5 each).
  - Optional: motivation, fatigue, resting HR, HRV, notes.
- `MEASUREMENT`: body weight, waist and other circumferences, each with a timestamp, a unit and a source.

---

## 4. Stage four — product design

### 4.1 Navigation

Five tabs along the bottom, sized for the thumb: **Today · Train · Eat · Prep · Body**.

### 4.2 Wireframes (iPhone, 390 pt wide)

```
┌ TODAY  Sat Dec 19 ───────────┐  ┌ TRAIN  Push A ─── 00:41 ─────┐
│ ▸ Push A planned  [Start]    │  │ Incline DB Press  (per hand) │
│ Remaining  1,180 kcal        │  │ Last: 60×10, 60×9, 60×8 @1RIR│
│ ████████░░ P 92/150 g        │  │ ┌────┬──────┬────┬────┬───┐  │
│ ███████░░░ C 190/305 g       │  │ │Set │ lb   │Reps│RIR │ ✓ │  │
│ █████░░░░░ F 38/70 g         │  │ │ 1  │[ 60 ]│[10]│[ 2]│ ✓ │  │
│ Meal inventory               │  │ │ 2  │[ 60 ]│[ 9]│[ 1]│ ○ │  │
│  Teriyaki chicken ×4 [Eat]   │  │ └────┴──────┴────┴────┴───┘  │
│  Cajun beef rice  ×2 [Eat]   │  │ [+ Set] [Swap exercise] [⋯]  │
│ Check-in: not done [10 s ▸]  │  │ ▸ Next: Cable Fly            │
│ Weight 7-day avg 139.6 lb    │  │           [Finish session]   │
└ Today Train Eat Prep Body ───┘  └──────────────────────────────┘

┌ EAT ─────────────────────────┐  ┌ PREP  Week of Dec 21 ────────┐
│ [🔍 Search food…]   [▦ Scan] │  │ 1 Plan   2 Shop   3 Cook     │
│ Recent / Frequent            │  │ Teriyaki chicken    ×5  [−+] │
│  Eggs, large      2   [+]    │  │ Cajun beef rice     ×5  [−+] │
│  Whole milk     240 ml [+]   │  │ Est. 10 portions · $38.40    │
│ Logged today                 │  │   $3.84/portion · 52 g P avg │
│  Breakfast  620 kcal  ▾      │  │ [Generate grocery list ▸]    │
│  Lunch: Teriyaki ×1  710     │  │ Cook: Teriyaki — raw total   │
│   ⚠ 1 item has unknown fat   │  │  3,410 g → cooked [ 2,780 g] │
│ [+ Custom food]              │  │  Portions: [5 equal] [custom]│
└──────────────────────────────┘  └──────────────────────────────┘
```

### 4.3 Workflows and timing targets

| Workflow | Minimum input | Updates | Target time | Error recovery |
|---|---|---|---|---|
| Log a set | weight and reps pre-filled from last time; tap ✓ | session, exercise history | ≤ 3 s per set | edit any set; undo toast |
| Finish session | 1 tap; optional session RPE | PR and e1RM changes, progression hints | ≤ 10 s | reopen session |
| Log a meal-prep portion | tap Eat on an inventory item | food log + inventory in one transaction | **≤ 3 s** | undo restores the portion |
| Log a recent food | tap + on a recent item, adjust quantity | food log | ≤ 5 s | edit or delete |
| Scan a barcode | scan → confirm grams | food cache + log | ≤ 15 s (first time), ≤ 5 s after | manual digits; "fix nutrition" |
| Weekly prep | choose recipes and portion counts → list → cook → weigh → divide | plan, grocery list, batch, portions | ≤ 5 min of app time per week | edit batch until a portion is eaten; after that, edits are versioned |
| Daily check-in | 5 sliders | check-in series | ≤ 10 s | edit the day |
| Activity (BJJ, wrestling, run) | type, minutes, RPE | activity load | ≤ 10 s | edit |

---

## 5. Stage five — analytics: what is shown, what is excluded

Every metric is labeled in the UI as **Measured**, **Reported**, **Calculated**, **Estimate** or **Suggestion**. A full methods doc with formulas and citations comes with implementation.

| Metric | Formula | Basis | Limits | Decision it supports |
|---|---|---|---|---|
| e1RM (Estimate) | Epley `w×(1+(reps+RIR)/30)`, only when reps+RIR ≤ 10 | Accuracy falls with higher reps (LeSuer 1997; Reynolds 2006) | ±5–10 % error; exercise-specific; meaningless on machines across brands | Is strength on a lift trending up? |
| Best set / rep PRs (Measured) | max load at a given rep count | direct | none beyond logging accuracy | progression evidence |
| Weekly hard sets per muscle (Calculated) | count of working sets at RIR ≤ 4; secondary muscles count 0.5 | dose-response for hypertrophy (Schoenfeld 2017; Pelland 2024 meta-regression) | muscle mapping is approximate | is volume in a sensible range, and is it changing? |
| Double-progression hint (Suggestion) | when all working sets hit the top of the rep range at target RIR in **2 consecutive sessions**, suggest the smallest load increment | standard practice; RIR-based autoregulation (Helms 2016; Zourdos 2016) | a hint, never auto-applied | add load next time? |
| Session load, sRPE (Calculated) | RPE(CR-10) × minutes; 7- and 28-day sums shown side by side | Foster 2001; valid across team and combat sports (Haddad 2017 review) | RPE is subjective; no physiology claim | is this week much heavier than usual? |
| Body-weight trend (Calculated) | 7-day mean + linear slope over 14–28 days, shown only with ≥ 8 weigh-ins | daily swings of ±1–2 lb are mostly water and gut content | needs consistent morning weigh-ins | is the bulk or cut rate on target (e.g. ~0.25–0.5 %/wk for lean gain)? |
| Nutrition adherence (Calculated) | days within ±10 % kcal and ≥ 90 % protein; protein in g/kg | Morton 2018: benefit plateaus around 1.6 g/kg (CI to 2.2) | depends on logging completeness, shown as % of days logged | am I hitting targets consistently? |
| Wellness items (Reported) | each item vs your own 28-day baseline; flagged only when ≥ 14 observations and \|z\| ≥ 1.5 for 2+ days | subjective measures respond to load (Saw 2016 systematic review) | no composite "readiness score" is invented | did something change that is worth noticing? |
| Resting HR / HRV (Measured, optional) | lnRMSSD 7-day mean vs 60-day mean ± 0.5 SD | Plews 2013; Buchheit 2014 | only with consistent morning device readings; otherwise hidden | context only |
| Relationships (Calculated) | lagged scatter plus Spearman ρ, n shown, only with ≥ 20 paired days | — | **correlation, labeled as not causal** | exploration |

**Explicitly excluded:**
- GoldenCheetah CTL/ATL/TSB as "fitness, fatigue and form". Banister's parameters cannot be fit reliably for one person's mixed resistance and grappling training, and the outputs read as physiology they are not.
- Acute:chronic workload ratio as an injury predictor (statistically flawed: Impellizzeri 2020; Lolli 2019).
- Power, TSS and HR-TRIMP.
- Any composite readiness or recovery score.
- Body-fat estimates from formulas.
- Weight-cut guidance. No feature recommends a rapid cut; the app will refuse to set targets below a safe floor without an explicit override note.

---

## 6. Stages six and seven — scope, deployment, risks

### 6.1 Essential (MVP) and acceptance criteria

1. **Foundation:** offline PWA, Dexie schema v1, settings (units, targets 2450 / 150 / 305 / 70).
   - *AC:* loads in airplane mode after first install; data survives app restart and phone reboot.
2. **Training:** exercise library (wger import plus custom), programs, live session logging, history per exercise, e1RM, PRs, progression hints.
   - *AC:* a 20-set session is logged with ≤ 3 s per set at iPhone size.
   - *AC:* dumbbell per-hand, unilateral, bodyweight and assisted loads compute correctly in tests.
   - *AC:* editing a past set updates PRs.
3. **Activities:** wrestling, BJJ, runs and other sports with session RPE.
   - *AC:* weekly sRPE sums match hand calculation.
4. **Nutrition:** search (bundled USDA + OFF), barcode, custom foods, food units, recents, daily remaining.
   - *AC:* unknown nutrients render as "?" and never as 0.
   - *AC:* editing a food leaves past logs unchanged.
   - *AC:* scanning a known product shows OFF data marked "crowdsourced — verify".
5. **Recipes:** structured recipes, versions, scaling, computed nutrition with completeness flag, cost per portion, paste-text ingredient import.
   - *AC:* matches independently calculated reference cases to ±0.5 kcal.
6. **Prep:** weekly plan → aggregated grocery list (with optional prices) → batch with actual quantities and substitutions → cooked weight → equal or custom portions → inventory → one-tap eat.
   - *AC:* end-to-end test proves no double-counting, correct inventory, and history kept after a recipe edit.
7. **Body:** 10-second check-in, weight and measurements, trend charts with sample-size gating.
   - *AC:* no flag is shown with fewer than 14 observations.
8. **Data ownership:**
   - Full JSON backup (schema-versioned) plus CSV exports per domain; restore with validation.
   - A backup reminder appears in Today when the last backup is more than 7 days old.
   - *AC:* backup → wipe → restore round-trips byte-identical data.

**Subsequent:**
- Apple Health export.xml import (weight, RHR, HRV, sleep).
- Recipe URL import via a Mac-side `recipe-scrapers` script, or a free proxy.
- MyFitnessPal CSV import.
- Optional Mac ↔ phone sync.
- Calisthenics skill progressions (tracked as levels).
- Natural-bodybuilding peak-week planning — deliberately later and conservative.

**Excluded:** social features, leaderboards, chatbot or AI models, subscriptions, a readiness score, Banister modeling, push notifications.

### 6.2 Deployment and iPhone access

You build once on the Mac, then publish the static `dist/` folder to free HTTPS static hosting. On the iPhone: Safari → Share → **Add to Home Screen**. After that it runs offline, and the Mac is only needed to change code. **Your data never leaves the phone** except:
- barcode and search queries to OFF and USDA (no personal data sent, generic User-Agent);
- backup files you save yourself to Files / iCloud Drive.

Hosting options (this is **Question 1**):
- **(a) GitHub Pages.** Free, simplest. Requires the code repository to be *public*. The code holds no personal data; your data is on the phone.
- **(b) Cloudflare Pages.** Free, and the repo can stay private. Needs a Cloudflare account.
- **(c) Tailscale Serve from your Mac.** Free personal plan, private to your devices, valid HTTPS. Install and updates only work while the Mac is on; daily use still works offline. Adds the Tailscale app on both devices.

### 6.3 Resources and cost (estimates; measured values come in the verification report)

- **iPhone:** app bundle ≈ 0.5–1 MB, bundled USDA subset ≈ 1–3 MB, a year of data likely < 10 MB.
- **Mac:** **0 % CPU and 0 MB RAM when idle**, because nothing runs. A dev server only runs while building.
- **Required recurring cost: $0.**
  - The USDA API key is free (1,000 requests/hr per IP).
  - The OFF API is free (100 product reads/min).
- **Optional costs:**
  - a custom domain (~$10–15/yr);
  - the Apple Developer Program ($99/yr), only if a native app and HealthKit are ever wanted.

### 6.4–6.7 Major risks

| Risk | Mitigation |
|---|---|
| **Camera barcode in a home-screen web app on your iOS version** may misbehave | Test on your phone in implementation step 4; manual digit entry always works; if needed, open the scanner in a Safari tab |
| **OFF data accuracy** is crowdsourced | Marked unverified until you confirm it; correcting a food takes one tap and creates a new version |
| **USDA bundled data license** is reported as public domain/CC0 by third parties | Confirm on fdc.nal.usda.gov before bundling; otherwise use API-only lookups |
| **Recipe URL import** is blocked by browser CORS | MVP: paste text. Later: a Mac script using `recipe-scrapers` that produces an importable file |
| **iOS storage purge** under extreme storage pressure | Request persistent storage; weekly backup reminder; one-tap export to iCloud Drive; restore tested |
| **MyFitnessPal history:** export is Premium-only | If you lack Premium, the alternatives are the website's printable report (not machine-readable) or starting fresh. Your recurring foods get re-added quickly via recents. |
| Data on **two devices** | MVP treats the phone as the single source of truth. The Mac can open a restored backup read-only. |

### 6.8 Implementation sequence and effort (AI-assisted, estimated)

| Step | Scope | Estimate |
|---|---|---|
| 1 | Foundation, schema, units library with property tests | 0.5 d |
| 2 | Training slice | 1.5 d |
| 3 | Food and nutrition slice | 1.5 d |
| 4 | Barcode and on-device check | 0.5 d |
| 5 | Recipes | 1 d |
| 6 | Prep, batches and inventory | 1.5 d |
| 7 | Body and recovery | 0.5 d |
| 8 | Analytics | 1 d |
| 9 | Backup, restore and export | 0.5 d |
| 10 | Real-iPhone pass, performance measurement, docs | 1 d |
| | **Total** | **≈ 10 working sessions** |

**Ongoing maintenance:** expected to be near zero. Dependency updates are optional, because nothing faces the internet except static files.

---

## 7. Decisions needed from you

1. **Hosting:** (a) GitHub Pages with a public code repo, (b) Cloudflare Pages with a private repo, or (c) Tailscale from your Mac. *My recommendation: (a).*
2. **Mac logging:** Is phone-only logging acceptable for the MVP, with no Mac ↔ phone sync? *Recommendation: yes. Sync would add real complexity.*
3. **Devices and history:** Do you own an Apple Watch or other wearable? That decides whether the Health import moves into the MVP. Do you have MyFitnessPal Premium for a history export? *Assumption if you don't say: no to both.*

Everything else follows the assumptions above. They are low-impact and can be reversed.
