# FoodGrader — 5-minute presentation guide

## The talk (about 5:00)

| Time | Slide / action | What to say |
|---|---|---|
| 0:00–0:30 | **Hook.** Hold up two snacks from the vending machine. | "Quick vote: which one is healthier? Hands up for the left… right…" |
| 0:30–0:50 | **Problem.** | "Nutrition labels have 15 numbers in tiny print. Nobody does that math at a vending machine. My roommate wanted an app that does it for you." |
| 0:50–2:20 | **Live demo** on your phone, mirrored to the screen. | Search or scan both snacks (e.g. type "red bull") → grades → verdict. Switch goal to *More protein* and show the answer can change. Then tap **Granola bar vs chips**: "The 'healthy' granola bar wins… with a D." |
| 2:20–3:10 | **Validation — am I building the right thing?** | Survey results (below) and what you changed because of them. |
| 3:10–4:10 | **Verification — am I building it right?** | "I checked it against the official grades on 228 real products: 100% on the math, 99.6% end to end." Show the confusion table. Tell the Nesquik or vandalized-Coke story. |
| 4:10–4:50 | **Insights.** | 3 lessons (below). |
| 4:50–5:00 | **Close.** | Reveal the answer to the opening vote. QR code to the app. |

**Backup plan:** the three demo pairs work with no internet. Also record a 60-second screen
video of the demo the night before.

## Validation (you must do this part — don't make up numbers)

Ask 10–15 students before the talk (a Google Form takes 5 minutes):

1. When you buy a snack, how do you decide if it's healthy? (free text)
2. Do you read the Nutrition Facts label? (never / sometimes / always)
3. What does "healthy" mean for *you*? (less sugar / less salt / more protein / more fiber / fewer calories / other)
4. Would you use an app that compares two foods and tells you which to buy? (1–5)

Then a **hallway test**: give 3–5 people the app with two real snacks and *no instructions*.
Watch silently and write down where they get stuck.

Report it honestly: "X of Y said they never read labels", "Z different definitions of healthy
→ that's why there's a goal picker", "2 of 4 testers didn't know where the barcode number
was → I added the placeholder example". If a result surprised you, say so; that's an insight.

## Verification (already done — numbers from `npm run report`)

- **228 / 228** official scores reproduced exactly from the official inputs.
- **223 / 224** graded products match starting from raw label data; the 1 difference is
  deliberate (the database guesses fiber that isn't on the label; FoodGrader won't).
- **4** real entries refused for impossible data (e.g. 420 g sugar per 100 g).
- Never more than one grade off, and **never more generous** than the official grade.
- **141 / 142** US foods get the same grade from the printed label as from USDA's separate
  per-100 g listing.
- 45 unit tests including hand-calculated examples, and 22 automated browser tests
  (including code injection through a product name and a vandalized entry).

## Insights worth sharing

1. **The scariest bug was silent.** Hot chocolate powder got a **B**. The database stores powders
   "as prepared", so the app read empty values as zero. Nothing crashed; it was just wrong.
   Only checking against real-world answers caught it. → Rule: *missing data can only make
   a grade worse.*
2. **Someone vandalized a can of Coke.** Open Food Facts is crowd-edited. Scanning a real Coke
   returned an insulting name and 44,092 g of fat per 100 g, and the app graded it anyway.
   Worse, another real Coke entry quietly lists 31.7 g of salt per 100 ml (saltier than
   seawater). → Impossible numbers now mean no grade. Those checks then found 4 more broken
   entries that the official system had graded without complaint.
   *Tip: show a screenshot of this, not the live entry; it may have been fixed by then.*
3. **AI writes the code fast; knowing what "right" means is the human job.** Building the app
   took an afternoon. Deciding what to compare it against (the official Nutri-Score), and
   building 228 real test cases, is what made it trustworthy.
4. **"Healthy" isn't one thing.** An athlete and someone watching blood pressure should get
   different answers about the same yogurt, so the goal picker became a core feature.
5. **Even the government's data had mistakes.** The USDA listed Froot Loops' nutrients twice, and
   the first set was wrong (20 g of protein per 100 g in Froot Loops?). The app now reads the
   per-serving label numbers instead, the same ones printed on the box.
6. **The real test was a can of Red Bull on my desk.** The app said 0 mg of sodium; the can says
   105. The database entry contradicted itself ("salt 0 g" and "sodium 41 mg"), and its sugar
   was from the European recipe. No automated test would have caught that; holding the screen
   next to the real label did. → The app now uses the higher sodium figure, and anyone can fix
   a product's numbers from their package in one tap.
7. **Data coverage is a product decision.** My roommate's snacks mostly weren't found: the open
   database is strongest for European products. Adding the USDA's database as a backup, and
   saving hand-typed labels as "My foods", fixed that. Even then, the two databases disagree
   on some products (a Clif bar is a C in one and a D in the other), because different
   people entered slightly different numbers.

## Demo checklist

- [ ] App open on your phone (GitHub Pages link), brightness up, screen mirroring tested
- [ ] Two real snacks, with their barcodes tried the night before (or labels typed in)
- [ ] Goal set back to *General health*
- [ ] Backup video on the laptop
