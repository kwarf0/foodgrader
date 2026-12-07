# FoodGrader 🥗

**Which one should I buy?** FoodGrader gives any packaged food an **A–F grade** for your
goal, compares two foods and tells you which to buy (and why), tracks what you eat each
day, and grades your shopping list. Three tabs:

- **⚖️ Compare** — two foods side by side, a verdict with reasons and trade-offs.
- **📅 Today** — a food log: calories against your target, FDA daily values for sugar,
  saturated fat, sodium, protein and fiber, a calorie-weighted **food GPA** for the day,
  and a 7-day chart of calories and GPA. Change servings, undo, look back at past days. Tap ⓘ on
  any food for its details: what you ate against today's targets, and why it got its grade.
- **🛒 List** — a shopping list of graded foods and plain items, a **list grade**, check
  items off in the store, clear them, share or copy the list.

- **Search by name** ("Cheerios", "red bull"), **scan a barcode** (Android Chrome),
  **type the barcode number** (same search box), or **enter the Nutrition Facts label by
  hand** (works for any food). Search shows your saved foods and the built-in products
  instantly, then US brand-name foods from USDA.
- **Two food databases:** [Open Food Facts](https://world.openfoodfacts.org) (worldwide),
  then [USDA FoodData Central](https://fdc.nal.usda.gov) (~450,000 US brands) as a backup.
- **My foods:** labels you type in are saved on your phone, so you enter each food once.
- **Accounts (optional):** sign in with Google or email + password to keep your food log,
  shopping list, saved labels and calorie target in your account and use them on any device,
  live-synced. Without an account everything stays on the device. Signing in moves what the
  device already has into the account; signing out removes it from the device. Each person
  can only ever read their own data (enforced and tested by `firestore.rules`).
- **Gaining weight, too:** most diet apps assume you want to eat less. The built-in **Gain weight**
  goal makes calories count half as much (so healthy calorie-dense foods like peanut butter aren't
  punished: F → C) and protein count 1.5×, and turns the calorie target into a goal to reach
  ("650 cal to go" → "Calorie goal reached ✓") instead of a limit. Custom goals can do the same.
- **Custom goals:** besides the built-in goals, make your own (e.g. "Gym days"): choose how
  much sugar, sodium, saturated fat, calories, protein and fiber count (½× to 3×), whether
  protein always counts, and your own daily targets for the Today tab. A live preview shows how
  real foods would grade. "Customize" turns any built-in goal into an editable copy.
- **Fix wrong data:** "Doesn't match your package? Fix it" opens the label form pre-filled with
  the database's numbers. Your corrected version is used for that barcode from then on.
- **Goals:** general health, cut sugar, cut salt, more protein, more fiber.
- **American units:** nutrition per serving, calories, sodium in mg, fl oz.
- **Plain-English verdict:** "Buy Quaker Oats — it has less sugar (0.7 g vs 8.9 g per oz)…",
  plus trade-offs ("Diet Coke contains artificial sweeteners").
- **Works offline** for the three built-in demo pairs (Coke vs Diet Coke, Quaker Oats vs
  Froot Loops, Nature Valley vs Lay's).

## How the grade works

FoodGrader implements the official **2023 Nutri-Score** algorithm, the front-of-package
grade used in France, Germany, Spain and other European countries. The math works per
100 g / 100 ml (that's how the formula is defined); the app shows everything in US units.

| Bad (cost points) | Good (earn points) |
|---|---|
| Calories, sugar, saturated fat, sodium, artificial sweeteners (drinks) | Protein, fiber, fruits & veggies |

Score = bad points − good points → A / B / C / D / F (Nutri-Score's E is shown as F).
Special rules for drinks, water, cheese, red meat, and fats/nuts are included.
With the **General** goal the grade equals the official Nutri-Score. Other goals make one
nutrient count double (e.g. *Cut sugar*: sugar points ×2).

**Safety rule:** missing data can only make a grade *worse*. If a label is missing sugar,
saturated fat, sodium or calories, FoodGrader refuses to grade instead of guessing.

**Bad-data rule:** Open Food Facts is crowd-edited, so entries can be mistyped or vandalized.
Impossible numbers (more than 100 g of something per 100 g, more calories than pure fat,
a drink saltier than seawater, ...) mean no grade: the app hides the entry's name, asks you
to type the label in, and links to the entry so it can be fixed.

## Accounts setup (Firebase)

Accounts use Firebase Authentication and Cloud Firestore (free tier). Until
`js/firebase-config.js` has a config, the app runs without accounts.

1. [console.firebase.google.com](https://console.firebase.google.com) → **Create a project**.
2. **Build → Authentication → Get started** → enable **Email/Password** and **Google**.
   Under **Settings → Authorized domains**, add `kwarf0.github.io`.
3. **Build → Firestore Database → Create database** (production mode).
4. **Firestore → Rules**: replace everything with the contents of [`firestore.rules`](firestore.rules)
   and click **Publish**. Without this step nobody can save anything.
5. **⚙️ Project settings → Your apps → `</>` Web app** → copy the `firebaseConfig` object into
   `js/firebase-config.js` (its values are public by design; the rules protect the data).

Data model: `users/{uid}` holds `calorieTarget`, `list`, `myFoods` and `goals`; `users/{uid}/days/{date}`
holds that day's `entries`. The app keeps a local copy, so it stays fast and works offline;
changes made offline sync when the connection returns.

## The USDA key

US lookups work out of the box with the shared `DEMO_KEY`, which allows only a few lookups
per hour per network (on shared Wi-Fi it can run out). For more, get a free key at
https://api.data.gov/signup/ and paste it into **⚙️ Settings** (bottom of the page). It is
stored only in that browser's local storage; it is never in this repository.

## Verification

| Check | Result |
|---|---|
| Scoring logic vs. official Nutri-Score, 228 real products | **228/228 (100%)** |
| Full pipeline from raw nutrition facts | **223/224 (99.6%)** graded products match, never more than one grade off, never more generous than official |
| US products: printed label vs. USDA's separate per-100 g listing, 142 real foods | **141/142 (99.3%)** same grade |
| Bad data caught | 4 real entries with impossible numbers refused (the official system graded them anyway) |
| Unit tests (thresholds, edge cases, goals, label conversion, safety) | `npm test` — 71 tests |
| Browser end-to-end tests (demo, goals, search, both databases, errors, code injection, vandalized entries, manual entry, corrections, settings, My foods, food log, food GPA, shopping list) | `npm run e2e` — 37 checks |
| Database security rules: own data only, no reading others', no signed-out access, data shape and size limits. Deliberately loosening the rules makes these tests fail. | `npm run test:rules` — 7 tests |
| Accounts in a real browser: sign-up, moving guest data in, sync, reload, sign-out, two people on one phone, wrong-password errors, a second device in live sync, a change refused by out-of-date rules (kept, then retried), account deletion | `npm run e2e:accounts` — 14 checks |

Details, including every disagreement and the bugs the checks caught:
[docs/verification-report.md](docs/verification-report.md).

## Run it

It's a static site — no build step, no API keys.

```bash
npm start            # serves on http://localhost:8080
npm install          # test tools (Firebase emulators need Java)
npm test             # unit + real-product agreement tests (Node 20+)
npm run test:rules   # database security rules, against the Firestore emulator
npm run e2e:accounts # sign-in and sync in a browser, against the Auth + Firestore emulators
npm run e2e          # browser tests (needs Playwright)
npm run report       # regenerate docs/verification-report.md
npm run list         # regenerate docs/product-list.md
node scripts/fetch-sample.mjs        # re-download the Open Food Facts sample
USDA_API_KEY=... node scripts/fetch-usda-sample.mjs   # re-download the US sample
```

The camera needs HTTPS, so host it on GitHub Pages (Settings → Pages → Deploy from branch
`main`, folder `/`) and open the link on your phone.

## Project layout

```
index.html, css/style.css   the app
js/grader.js                scoring engine (pure functions, fully tested)
js/off.js                   Open Food Facts lookup and data mapping
js/usda.js                  USDA FoodData Central lookup (US backup)
js/units.js                 US display units (servings, calories, mg of sodium, fl oz)
js/app.js                   tabs and the Compare screen
js/views/today.js           Today: food log, daily values, food GPA, 7-day chart
js/views/list.js            shopping list
js/picker.js                "Add a food" dialog (search, barcode, scan, label, how much)
js/tracker.js               log and list math: totals, food GPA, history (pure, tested)
js/foods.js                 finding foods: barcodes, name search, results
js/storage.js, js/dom.js    saved data (localStorage, per account) and small DOM helpers
js/account.js               Firebase sign-in and two-way sync
js/account-ui.js            sign-in dialog and account button
js/sync-merge.js            merging guest data into an account (pure, tested)
js/goals.js                 custom goals: checking, describing, daily targets (pure, tested)
js/goal-editor.js           the goal editor with its live preview
js/firebase-config.js       your Firebase project's web config (null = no accounts)
firestore.rules             who may read and write what (tested in test-rules/)
vendor/firebase/            Firebase JS SDK 13.4.0 (Apache-2.0), served with the site
js/samples.js               bundled real US products for the offline demo
test/                       unit tests + real-product agreement tests
test-e2e/                   browser tests
scripts/                    sample download and verification report
docs/                       verification report and presentation guide
```

## Credits and limits

Product data © Open Food Facts contributors, [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/),
and USDA FoodData Central (public domain).
Nutri-Score is a public algorithm from Santé publique France. FoodGrader is a class project
and general information, **not medical or diet advice**. Nutri-Score compares foods within
the same aisle; it does not know about allergies, portion sizes, or individual medical needs.
