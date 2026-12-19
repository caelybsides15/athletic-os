# Athletic OS

A personal, local-first training, nutrition and meal-prep app for one athlete. It runs on an iPhone
home screen, works offline, keeps every record on the phone, and costs $0 per month.

Five tabs:

- **Today:** next workout, macros left, ready-to-eat portions, morning check-in.
- **Train:** programs, set logging with RIR, rest timer, e1RM history, next-session suggestions.
  The exercise library comes from wger.
- **Eat:** food diary with USDA and Open Food Facts search, barcode scanner, custom foods, history
  that never changes when foods are edited.
- **Prep:** recipes with cost and protein-per-dollar, weekly plan, grocery list, batch cooking into
  portions, inventory.
- **Body:** weight trend, adherence, personal-baseline wellness changes, relationship explorer,
  backup/restore, CSV export.

No accounts, social features, chatbot, subscriptions, readiness scores or weight-cut advice.

## Quick start (Mac)

```bash
npm ci
```

```bash
npm test
```

```bash
npm run build && npm run preview
```

Then open http://localhost:4173. Stop the preview with `Ctrl + C`. For the iPhone install, see the
guide.

## Documents

| Doc | What it covers |
|---|---|
| [docs/01-install-and-operate.md](docs/01-install-and-operate.md) | install, start/stop, iPhone install, update, backup/restore, troubleshooting, removal |
| [docs/02-architecture.md](docs/02-architecture.md) | how it is built, data model, what came from each source project |
| [docs/03-scientific-methods.md](docs/03-scientific-methods.md) | every formula, its gates and limits, what was excluded and why, references |
| [docs/04-verification-report.md](docs/04-verification-report.md) | tests, hand-checked calculations, measured performance, defects, what is still unverified |
| [docs/05-operating-cost.md](docs/05-operating-cost.md) | $0/month breakdown and limits |
| [docs/00-architecture-proposal.md](docs/00-architecture-proposal.md) | the approved proposal and repository investigation |

## License

AGPL-3.0-or-later (see [LICENSE](LICENSE)). Exercise data is from wger under CC-BY-SA 3.0/4.0 and
CC0; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Not medical advice. Analytics describe your own data and label every number as measured, reported,
calculated, estimate or suggestion.
