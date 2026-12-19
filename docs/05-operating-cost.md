# Operating cost report

**Recurring software cost: $0 per month.** Nothing was purchased, no paid API was activated, and no
subscription was started while building this.

| Item | Cost | Limits that matter | If the limit is hit |
|---|---|---|---|
| Hosting: GitHub Pages (public repository) | $0 | 1 GB site size (app is 1.7 MB); about 100 GB/month bandwidth (one person uses a few MB) | not realistic for one user |
| Database | $0 | on the phone (IndexedDB) | — |
| USDA FoodData Central API | $0 | `DEMO_KEY` is shared and rate-limited (a 10/hour limit was seen in testing); a free personal key gives 1,000 requests/hour | add the free key |
| Open Food Facts API | $0 | fair use; the app sends a descriptive user agent and only queries on demand | — |
| Exercise library (wger data) | $0 | bundled in the app; CC-BY-SA attribution shown | — |
| Barcode scanning | $0 | runs on the phone (zxing-wasm) | — |
| Apple Developer Program | **not needed** ($99/yr avoided) | the PWA is installed from Safari, not the App Store | — |
| Node.js, npm packages, Vite | $0 | open source, on the Mac only | — |
| Domain name | not needed | uses `<user>.github.io` | optional, about $10–15/yr, only if wanted |

## One-time costs

None required. The approved defaults excluded a wearable and MyFitnessPal Premium.

## Time cost (realistic)

- Setup and first deploy: 30–60 minutes, following [01-install-and-operate.md](01-install-and-operate.md).
- Weekly: about 1 minute to back up.
- Updates: only when you choose to change something.

## Things that could change the cost later (all optional, all need your approval)

| Option | Cost | Why you might |
|---|---|---|
| Private repository with Pages | GitHub Pro, about $4/month | hide the code; your data is never in the repo either way |
| Sync between phone and Mac | $0 with a self-hosted option, or a paid service | approved default was phone-only |
| Offline USDA food database bundled in the app | $0, but adds about 10–30 MB to the app | search foods without internet; needs a one-time download that would be confirmed with you first |

Prices are approximate as of December 2026 and were not re-checked against the vendors' current
pages during this build.
