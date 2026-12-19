# Scientific methods

Every number the app shows has one label:

| Label | Meaning | Example |
|---|---|---|
| **Measured** | from an instrument | scale weight, tape measure, chest-strap HRV |
| **Reported** | your own rating or recall | sleep quality 1–5, session RPE |
| **Calculated** | exact arithmetic on recorded data | kcal eaten, volume load, 7-day average |
| **Estimate** | a model with known error | e1RM, weight trend, recipe nutrition from reference data |
| **Suggestion** | a rule-based proposal, never applied automatically | next-session load |

The app does **not** produce readiness scores, injury-risk ratios, body-fat percentages, medical
interpretations, or weight-cut advice. Calorie targets below 1,800 kcal are refused (a settings
floor).

Code references are to `src/domain/`. Each formula has unit tests with hand-computed values, and
the core ones also have property tests (`tests/`).

---

## 1. Units and food quantities (`units.ts`, `nutrition.ts`)

- Exact conversions: 1 lb = 0.45359237 kg; 1 oz = 28.349523125 g; 1 US cup = 236.5882365 ml.
- Nutrients are stored per 100 g. A label given per serving is converted with the label's serving
  grams. kJ is converted to kcal at 4.184. Open Food Facts salt becomes sodium as salt ÷ 2.5, OFF's own convention (chemically ÷ 2.54; the 1.6 % difference is negligible).
- **Volume is never silently converted to mass.** "1 cup rice" counts only if the food has a
  "cup" unit with grams or a density; otherwise the app asks for grams.
- **Missing ≠ zero.** A sum over foods with an unknown value reports which nutrients are
  incomplete, and the total is shown as a lower bound (`≥`).
- Plausibility check for label or crowdsourced data: warn when label kcal and Atwater kcal
  (4/4/9) differ by > 20 % *and* > 30 kcal per 100 g, or protein + carbs + fat > 105 g per 100 g.
  Atwater factors are themselves approximate (fiber, alcohol and sugar alcohols differ), so this
  is a warning, not a correction.

### Recipes and batch cooking

Batch nutrition = sum of the **raw** ingredients actually used, from each food's current version at
cook time. A portion's share is `portion grams ÷ total cooked grams` when you weigh it; otherwise
the batch is split equally. Cooking changes water, not energy, so weighing cooked food against raw
reference values (a common error) is avoided.

Limits: reference values (USDA) are averages and real products vary. Oil left in the pan, and fat
rendered and poured off, are not modelled.

## 2. Strength training (`training.ts`)

### Effective load

| Load type | Effective load used for e1RM and PRs |
|---|---|
| Barbell / weighted machine plate-loaded | bar + plates as entered |
| Dumbbell | per hand (what one limb moved) |
| Machine (stack) | as entered, **no e1RM**: stack numbers are not comparable across machines |
| Bodyweight | that day's body weight (no weight logged within ±7 days → no value) |
| Weighted bodyweight | body weight + added load |
| Assisted | body weight − assistance; progress = less assistance |

Volume load (kg × reps) counts both hands for bilateral dumbbell lifts. It is compared only within
one exercise.

### Estimated 1RM

Epley: `e1RM = load × (1 + reps_to_failure / 30)`, where `reps_to_failure = reps + RIR`. It is
computed only when reps to failure ≤ 10, because estimate error rises with higher reps
(LeSuer et al., 1997; Reynolds et al., 2006). Typical error is ±5–10 %, so the value is labeled an
**estimate** and is meaningful only for tracking one exercise over time. RIR ratings are
reasonably accurate close to failure and less so far from it (Zourdos et al., 2016; Helms et al.,
2016), which is a second reason to cap.

### Hard sets per muscle

A hard set is a non-warm-up set with RIR ≤ 4 (or RIR not recorded). The primary muscle counts 1 and
secondary muscles 0.5. This is a common convention for comparing weekly volume (Schoenfeld et al.,
2017 dose-response; Baz-Valle et al., 2022) and is shown as a count, not a target.

### Progression suggestion (double progression)

- **Needs 2 sessions** of the exercise with working sets, so one good or bad day does not drive a
  change.
- **Increase** by the smallest increment (defaults: 5 lb barbell, dumbbell per hand and machine; 2.5 lb
  weighted; editable per program exercise) when, in both sessions, every working set reached the top of the rep range without
  being harder than the planned RIR, at the same or a harder load.
- **Hold or reduce ~5–10 %** when, in both sessions, sets fell below the rep range at RIR ≤ 1.
- **Otherwise add reps.**

The suggestion is shown after a session with its reason and dates, and is never auto-applied.

## 3. Training load (`analytics.ts`)

**Session-RPE load** (Foster et al., 2001): `RPE (1–10) × minutes`, in arbitrary units. It is
reported for the last 7 days and as the average week of the last 28 days, **descriptively only**.

Excluded on purpose:
- **Acute:chronic workload ratio (ACWR).** Its injury-prediction claims rest on statistical
  artifacts: mathematical coupling and ratio instability (Impellizzeri et al., 2020; Lolli et al.,
  2019).
- **Banister impulse-response / Performance Manager Chart (CTL/ATL/TSB).** These were built and
  validated for endurance power or heart-rate data. sRPE for lifting and grappling does not satisfy
  their assumptions, and no "form" number is reported.
- **Readiness / recovery scores.** There is no validated composite for this population and these
  inputs.

## 4. Body weight

- Daily value = mean of that day's weigh-ins.
- **7-day average** requires at least 4 days with data in the window.
- **Trend:** ordinary least-squares slope of the daily values over 28 days, shown as lb/week with a
  95 % confidence interval. It requires at least 8 weigh-in days spanning at least 14 days, because
  day-to-day changes of 1–2 lb are mostly water, sodium and gut content.
- Context text, not a prescription: lean-gain rates of about 0.25–0.5 % body weight per week are
  commonly used for trained lifters (Iraki et al., 2019).

## 5. Nutrition adherence

Over the last 28 days, the app counts days with energy within ±10 % of your target, and days with
protein ≥ 90 % of your target. **Unlogged days are excluded, not counted as zero.** Protein context:
gains in lean mass plateau around 1.6 g/kg/day on average, with an upper confidence bound of about
2.2 g/kg (Morton et al., 2018). Targets are yours to set; the app does not prescribe them.

## 6. Wellness changes (personal baseline)

For each check-in item (sleep hours, sleep quality, energy, soreness, stress, motivation,
fatigue, resting HR; HRV is stored and exported but not yet analyzed):

- the baseline is the previous 28 days and needs ≥ 14 observations;
- an item is flagged only if **each of the last 2 days** is ≥ 1.5 SD from the baseline mean in the
  same direction;
- a zero-variance baseline is never flagged.

This describes a change from *your* normal, in the spirit of self-report monitoring
(Saw et al., 2016). It is not a diagnosis, and the screen says so.

## 7. Relationships (explorer)

Spearman rank correlation between two daily series, same day or next day. It requires ≥ 20 paired
days. It is always labeled **"association, not cause"**: an exam week, for example, can drive both
poor sleep and low training load.

---

## Not implemented (and why)

| Idea | Reason |
|---|---|
| Body-fat % from BMI, photos or the Navy formula | errors too large for decisions; waist circumference trend is offered instead |
| HRV-guided training | needs a validated measurement routine and a device; manual HRV entry is stored and exported for later analysis |
| Calorie burn from workouts | lifting/grappling energy estimates are poor; targets stay fixed and are set by you |
| Weight-class cut planning | conflicts with the safety rules; no feature encourages rapid loss |

## References

- Baz-Valle E, et al. (2022). A systematic review of the effects of different resistance training volumes on muscle hypertrophy. *J Hum Kinet* 81:199–210.
- Foster C, et al. (2001). A new approach to monitoring exercise training. *J Strength Cond Res* 15(1):109–115.
- Helms ER, et al. (2016). Application of the repetitions in reserve-based rating of perceived exertion scale for resistance training. *Strength Cond J* 38(4):42–49.
- Impellizzeri FM, et al. (2020). Acute:chronic workload ratio: conceptual issues and fundamental pitfalls. *Int J Sports Physiol Perform* 15(6):907–913.
- Iraki J, et al. (2019). Nutrition recommendations for bodybuilders in the off-season: a narrative review. *Sports* 7(7):154.
- LeSuer DA, et al. (1997). The accuracy of prediction equations for estimating 1-RM performance in the bench press, squat, and deadlift. *J Strength Cond Res* 11(4):211–213.
- Lolli L, et al. (2019). Mathematical coupling causes spurious correlation within the conventional acute-to-chronic workload ratio calculations. *Br J Sports Med* 53(15):921–922.
- Morton RW, et al. (2018). A systematic review, meta-analysis and meta-regression of the effect of protein supplementation on resistance training-induced gains in muscle mass and strength. *Br J Sports Med* 52(6):376–384.
- Reynolds JM, et al. (2006). Prediction of one repetition maximum strength from multiple repetition maximum testing and anthropometry. *J Strength Cond Res* 20(3):584–592.
- Saw AE, et al. (2016). Monitoring the athlete training response: subjective self-reported measures trump commonly used objective measures. *Br J Sports Med* 50(5):281–291.
- Schoenfeld BJ, et al. (2017). Dose-response relationship between weekly resistance training volume and increases in muscle mass. *J Sports Sci* 35(11):1073–1082.
- Zourdos MC, et al. (2016). Novel resistance training-specific rating of perceived exertion scale measuring repetitions in reserve. *J Strength Cond Res* 30(1):267–275.

Citations are from my training knowledge and were not re-checked against the papers during this
build. Verify any you rely on.
