# FoodGrader 🥗

**Which one should I buy?** FoodGrader gives any packaged food an **A–F grade** for your
goal, compares two foods and tells you which to buy (and why), tracks what you eat each
day, and grades your shopping list. Three tabs:

- **⚖️ Compare** — two foods side by side, a verdict with reasons and trade-offs.
- **📅 Today** — a food log: calories against your target, FDA daily values for sugar,
  saturated fat, sodium, protein and fiber, a calorie-weighted **food GPA** for the day,
  and a 7-day chart of calories and GPA. Change servings, undo, look back at past days.
- **🛒 List** — a shopping list of graded foods and plain items, a **list grade**, check
  items off in the store, clear them, share or copy the list.

- **Search by name** ("Cheerios", "red bull"), **scan a barcode** (Android Chrome),
  **type the barcode number** (same search box), or **enter the Nutrition Facts label by
  hand** (works for any food). Search shows your saved foods and the built-in products
  instantly, then US brand-name foods from USDA.
- **Two food databases:** [Open Food Facts](https://world.openfoodfacts.org) (worldwide),
  then [USDA FoodData Central](https://fdc.nal.usda.gov) (~450,000 US brands) as a backup.
- **My foods:** labels you type in are saved on your phone, so you enter each food once.
- **Private by design:** the log, list, saved labels and settings stay in your browser's
  local storage. There is no server and no account; the log keeps the last 90 days.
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
| Unit tests (thresholds, edge cases, goals, label conversion, safety) | `npm test` — 55 tests |
| Browser end-to-end tests (demo, goals, search, both databases, errors, code injection, vandalized entries, manual entry, corrections, settings, My foods, food log, food GPA, shopping list) | `npm run e2e` — 29 checks |

Details, including every disagreement and the bugs the checks caught:
[docs/verification-report.md](docs/verification-report.md).

## Run it

It's a static site — no build step, no API keys.

```bash
npm start            # serves on http://localhost:8080
npm test             # unit + real-product agreement tests (Node 20+)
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
js/storage.js, js/dom.js    saved data (localStorage) and small DOM helpers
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
