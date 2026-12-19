# Install and operation guide

Athletic OS is a **web app that installs to your iPhone home screen** (a PWA). After the first load it
runs fully offline. Your data lives **only on the phone** in the browser's database (IndexedDB). No
server stores anything. The Mac is needed only to build and publish the app, not to use it.

```
Mac (build once)  ──push──►  GitHub Pages (static files, HTTPS, free)  ──first load──►  iPhone
                                                                                         │
                                                         all data stays here ◄───────────┘
```

---

## 1. One-time setup on the Mac

Requirements: macOS, **Node.js 20 or newer** (built and tested with Node 24.20 / npm 11.19), and git.

```bash
node -v
```

If Node is missing, install the LTS version from nodejs.org (free). Then, in the project folder:

```bash
npm ci
```

That command installs the exact dependency versions from `package-lock.json` into `node_modules/`
(about 165 MB, removable at any time). Nothing is installed globally.

Check that it works:

```bash
npm test
```

```bash
npm run build
```

`npm test` runs 71 tests (about 2 seconds). `npm run build` type-checks and writes the finished app
to `dist/` (about 1.7 MB).

---

## 2. Try it on the Mac (optional)

```bash
npm run preview
```

This starts a small web server for `dist/` at http://localhost:4173.

- **Purpose:** look at the built app in a desktop browser.
- **Resources:** one Node process, roughly 50–80 MB RAM, no CPU when idle.
- **Stop it:** press `Ctrl + C` in the terminal where it runs. Nothing keeps running afterwards,
  and nothing starts at login.

Use Chrome's or Safari's responsive mode at 375 × 812 to see the phone layout.

`npm run dev` is the same idea for development (hot reload, port 5173). Stop it with `Ctrl + C` too.

> **Why not open it on the iPhone from the Mac's address?** iOS only allows the camera (barcode
> scanning), offline caching and storage persistence on **HTTPS** pages. `http://<mac-ip>:4173`
> is not HTTPS, so on the phone the scanner and offline mode would not work. Use step 3 for the
> real phone install.

---

## 3. Publish to GitHub Pages (free HTTPS hosting)

Do this once. It needs a free GitHub account. (Done on 2026-12-19: the app is live at
https://caelybsides15.github.io/athletic-os/.) The repository is **public**: anyone with the link can
read the *code* and load the app. **Your personal data is never uploaded**: it exists only on your
phone.

1. Create an empty public repository on github.com, for example `athletic-os`.
2. In the project folder, connect and push the code:

   ```bash
   git remote add origin https://github.com/<your-user>/athletic-os.git
   ```

   ```bash
   git push -u origin main
   ```

3. Test, build and publish the `dist/` folder to a `gh-pages` branch:

   ```bash
   npm run deploy
   ```

   (`scripts/deploy.sh`: runs the tests, builds, and force-pushes only the built files to
   `gh-pages`. No extra tools are installed.)

4. On GitHub, open **Settings → Pages**, set **Source** to "Deploy from a branch", choose the
   `gh-pages` branch and the `/ (root)` folder, then Save.
5. After about a minute the app is at `https://<your-user>.github.io/athletic-os/`.

The build uses relative paths (`base: './'`), so it works under any repository name.

---

## 4. Install on the iPhone

1. Open the GitHub Pages address in **Safari**. Other iOS browsers cannot add a full home-screen app.
2. Tap **Share → Add to Home Screen → Add**.
3. Open the app **from the home-screen icon** from now on.
   - It runs full-screen and works offline.
   - Storage belongs to the home-screen app. It is separate from Safari's tab, so data entered in a
     Safari tab does not appear in the home-screen app.
4. The first time you scan a barcode, iOS asks for camera access. Allow it. You can change this later
   under Settings → Safari → Camera, or in the app's own settings, depending on iOS version.
5. Do a test: log a set, a food and a check-in, close the app fully, reopen it, and check the data
   is still there.

### Optional: free USDA key

Food search uses the USDA's shared `DEMO_KEY`, which allows only a few searches per hour. A free
personal key allows 1,000 per hour. Request it yourself at
https://fdc.nal.usda.gov/api-key-signup (name and email), then paste it in **Body → Data → USDA
FoodData Central API key**. The key is stored only on the phone.

---

## 5. Daily operation

| Task | Where |
|---|---|
| Start a workout | Today → **Start**, or Train → a program day |
| Log a set | type load, reps, RIR → **✓** (✓ with empty reps repeats last time's reps) |
| Finish a workout | **Finish session** → session RPE → see next-time suggestions |
| Log food | Eat → **+ Log food** → search your foods, USDA, Open Food Facts, scan, or meal prep |
| Plan the week's prep | Prep → Plan (+/−) → Shop (grocery list, share/copy) → Cook → Stock |
| Eat a prepared portion | Today → Ready to eat → **Eat** (Undo appears for a few seconds) |
| Morning check-in | Today → Check-in (10 s), weight on Body → Check-in |
| Trends and insights | Body → Trends / Insights |

---

## 6. Updating the app

On the Mac, after changing code or pulling updates:

```bash
npm ci && npm run deploy
```

On the phone, the next time the app opens online, a banner says **"A new version is ready."** Tap
**Update**. Updates never delete data. Database changes, if any in future versions, are applied as
numbered migrations (current schema version: 1).

---

## 7. Backup and restore

**Back up at least weekly.** If the phone is lost or reset, or you delete the home-screen app, every
record that was not backed up is lost. The Today screen reminds you when no backup exists or the last
one is older than 7 days.

- **Back up:** Body → Data → **Back up now**. The iOS share sheet opens. Choose **Save to Files**
  (iCloud Drive or On My iPhone) or AirDrop it to the Mac. The file is JSON, named like
  `athletic-os-backup-2026-12-19.json`.
- **Restore:** Body → Data → **Restore…** → pick the file. The app validates it: app id, schema
  version, row counts and required fields. It shows what it contains and asks for confirmation, then
  **replaces** everything in one step. A broken file changes nothing.
- **Spreadsheet export:** Body → Data → CSV buttons (food log, sets, activities, body measurements,
  check-ins, recipes).

A backup is private health data. Keep it in your own storage, and do not commit it to the public
repository. `backups/` is git-ignored for that reason.

---

## 8. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Scanner shows a black box or an error | Camera permission denied, or the page is not HTTPS. Allow the camera; open the app from the GitHub Pages icon, not a LAN address. You can always type the barcode digits. |
| Barcode "not found" | Open Food Facts has no entry. Use **Enter the label manually**; the barcode is saved with the food, so the next scan finds it. |
| USDA search error mentioning the rate limit | `DEMO_KEY` used up. Wait an hour or add your free key (section 4). |
| Searches fail with no connection | USDA/OFF need internet. Your saved foods, recipes and logs work offline. |
| Data seems missing after opening from Safari | Safari tabs and the home-screen app have separate storage. Always use the icon. |
| The "new version" banner never appears | Open the app while online, wait a few seconds, then close it fully and reopen it. |
| Something looks wrong after an update | Restore the latest backup (section 7). Report the defect with the steps. |

---

## 9. Removing the app

- **Phone:** long-press the icon → Remove App → Delete. This **deletes all data** stored by the app.
  Make a backup first if you want to keep it.
- **Hosting:** GitHub → repository → Settings → Pages → disable, or delete the repository.
- **Mac:** delete the project folder. `node_modules/` and `dist/` are inside it. Nothing was installed
  elsewhere, and no service or login item was created.
