# FoodGrader 🥗

**Which one should I buy?** Scan (or type in) two foods, pick your goal, and FoodGrader
gives each an **A–F grade** and tells you which one to buy — and why.

- **Scan a barcode** (Android Chrome), **type the barcode number** (any phone), or
  **enter the Nutrition Facts label by hand** (works for any food, including US products
  the database doesn't have).
- **Goals:** general health, cut sugar, cut salt, more protein, more fiber.
- **Plain-English verdict:** "Buy Quaker Oats — it has less sugar (1 g vs 29 g per 100 g)…",
  plus trade-offs ("Coke Zero contains artificial sweeteners").
- **Works offline** for the three built-in demo pairs.

## How the grade works

FoodGrader implements the official **2023 Nutri-Score** algorithm (the front-of-pack label
used in France, Germany, Spain and others), computed per 100 g / 100 ml:

| Bad (cost points) | Good (earn points) |
|---|---|
| Calories, sugar, saturated fat, salt, artificial sweeteners (drinks) | Protein, fiber, fruit/vegetables/legumes |

Score = bad points − good points → A / B / C / D / F (Nutri-Score's E is shown as F).
Special rules for drinks, water, cheese, red meat, and fats/nuts are included.
With the **General** goal the grade equals the official Nutri-Score. Other goals make one
nutrient count double (e.g. *Cut sugar*: sugar points ×2).

**Safety rule:** missing data can only make a grade *worse*. If a label is missing sugar,
saturated fat, salt or calories, FoodGrader refuses to grade instead of guessing.

**Bad-data rule:** Open Food Facts is crowd-edited, so entries can be mistyped or vandalised.
Impossible numbers (more than 100 g of something per 100 g, more calories than pure fat,
a drink saltier than seawater, ...) mean no grade: the app hides the entry's name, asks you
to type the label in, and links to the entry so it can be fixed.

## Verification

| Check | Result |
|---|---|
| Scoring logic vs. official Nutri-Score, 228 real products | **228/228 (100%)** |
| Full pipeline from raw nutrition facts | **223/224 (99.6%)** graded products match, never more than one grade off, never more generous than official |
| Bad data caught | 4 real entries with impossible numbers refused (the official system graded them anyway) |
| Unit tests (thresholds, edge cases, goals, label conversion, safety) | `npm test` — 29 tests |
| Browser end-to-end tests (demo, goals, lookups, errors, code injection, vandalised entries, manual entry) | `npm run e2e` — 14 checks |

Details, including every disagreement and the bugs the checks caught:
[docs/verification-report.md](docs/verification-report.md).

## Run it

It's a static site — no build step, no API keys.

```bash
npm start            # serves on http://localhost:8080
npm test             # unit + real-product agreement tests (Node 20+)
npm run e2e          # browser tests (needs Playwright)
npm run report       # regenerate docs/verification-report.md
node scripts/fetch-sample.mjs   # re-download the real-product sample
```

The camera needs HTTPS, so host it on GitHub Pages (Settings → Pages → Deploy from branch
`main`, folder `/`) and open the link on your phone.

## Project layout

```
index.html, css/style.css   the app
js/grader.js                scoring engine (pure functions, fully tested)
js/off.js                   Open Food Facts lookup and data mapping
js/app.js                   user interface
js/samples.js               bundled real products for the offline demo
test/                       unit tests + real-product agreement tests
test-e2e/                   browser tests
scripts/                    sample download and verification report
docs/                       verification report and presentation guide
```

## Credits and limits

Product data © Open Food Facts contributors, [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/).
Nutri-Score is a public algorithm from Santé publique France. FoodGrader is a class project
and general information, **not medical or diet advice**. Nutri-Score compares foods within
the same aisle; it does not know about allergies, portion sizes, or individual medical needs.
