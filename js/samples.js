// Real US products from USDA FoodData Central (public domain), bundled so the demo
// works offline. Keyed by barcode without leading zeros.
export const SAMPLE_PAIRS = [
 {
  "label": "Coke vs Diet Coke",
  "codes": [
   "49000006346",
   "49000028911"
  ]
 },
 {
  "label": "Two cereals",
  "codes": [
   "30000010402",
   "38000198861"
  ]
 },
 {
  "label": "Granola bar vs chips",
  "codes": [
   "16000264601",
   "28400160148"
  ]
 }
];

export const SAMPLE_PRODUCTS = {
 "49000006346": {
  "source": "usda",
  "product": {
   "fdcId": 2743960,
   "gtinUpc": "00049000006346",
   "description": "Coca-Cola Can, 12 fl oz",
   "brandName": "Coca-Cola",
   "brandOwner": "Coca-Cola",
   "brandedFoodCategory": "Non Alcoholic Beverages - Ready to Drink",
   "servingSize": 355,
   "servingSizeUnit": "MLT",
   "householdServingFullText": "1 Can",
   "ingredients": "CARBONATED WATER, HIGH FRUCTOSE CORN SYRUP, CARAMEL COLOR, PHOSPHORIC ACID, NATURAL FLAVORS, CAFFEINE.",
   "labelNutrients": {
    "fat": {
     "value": 0
    },
    "saturatedFat": {
     "value": 0
    },
    "transFat": {
     "value": 0
    },
    "cholesterol": {
     "value": 0
    },
    "sodium": {
     "value": 46.2
    },
    "carbohydrates": {
     "value": 39
    },
    "sugars": {
     "value": 39
    },
    "protein": {
     "value": 0
    },
    "vitaminD": {
     "value": 0
    },
    "calcium": {
     "value": 0
    },
    "iron": {
     "value": 0
    },
    "potassium": {
     "value": 0
    },
    "addedSugar": {
     "value": 39
    },
    "calories": {
     "value": 138
    }
   },
   "publicationDate": "9/18/2025"
  }
 },
 "49000028911": {
  "source": "usda",
  "product": {
   "fdcId": 2742723,
   "gtinUpc": "00049000028911",
   "description": "Diet Coke Fridge Pack Cans, 12 fl oz, 12 Pack",
   "brandName": "Coca-Cola light/diet Coke",
   "brandOwner": "Coca-Cola",
   "brandedFoodCategory": "Non Alcoholic Beverages - Ready to Drink",
   "servingSize": 355,
   "servingSizeUnit": "MLT",
   "householdServingFullText": "1 Can",
   "ingredients": "CARBONATED WATER, CARAMEL COLOR, ASPARTAME, PHOSPHORIC ACID, POTASSIUM BENZOATE (TO PROTECT TASTE), NATURAL FLAVORS, CITRIC ACID, CAFFEINE.",
   "labelNutrients": {
    "fat": {
     "value": 0
    },
    "saturatedFat": {
     "value": 0
    },
    "transFat": {
     "value": 0
    },
    "cholesterol": {
     "value": 0
    },
    "sodium": {
     "value": 39
    },
    "carbohydrates": {
     "value": 0
    },
    "sugars": {
     "value": 0
    },
    "protein": {
     "value": 0
    },
    "vitaminD": {
     "value": 0
    },
    "iron": {
     "value": 0
    },
    "potassium": {
     "value": 0
    },
    "addedSugar": {
     "value": 0
    },
    "calories": {
     "value": 0
    }
   },
   "publicationDate": "9/18/2025"
  }
 },
 "30000010402": {
  "source": "usda",
  "product": {
   "fdcId": 2723877,
   "gtinUpc": "00030000010402",
   "description": "Quaker Oats Old Fashioned 42 Oz",
   "brandName": "Quaker",
   "brandOwner": "PepsiCo Inc. Brand Owner",
   "brandedFoodCategory": "Grains/Flour",
   "servingSize": 40,
   "servingSizeUnit": "GRM",
   "householdServingFullText": "1/2 cup dry (40 g)",
   "ingredients": "Whole Grain Rolled Oats.",
   "labelNutrients": {
    "fat": {
     "value": 3
    },
    "saturatedFat": {
     "value": 0.5
    },
    "transFat": {
     "value": 0
    },
    "cholesterol": {
     "value": 0
    },
    "sodium": {
     "value": 0
    },
    "carbohydrates": {
     "value": 27
    },
    "fiber": {
     "value": 4
    },
    "sugars": {
     "value": 1
    },
    "protein": {
     "value": 5
    },
    "vitaminD": {
     "value": 0
    },
    "calcium": {
     "value": 20
    },
    "iron": {
     "value": 1.5
    },
    "potassium": {
     "value": 150
    },
    "addedSugar": {
     "value": 0
    },
    "calories": {
     "value": 150
    }
   },
   "publicationDate": "3/20/2025"
  }
 },
 "38000198861": {
  "source": "usda",
  "product": {
   "fdcId": 2525712,
   "gtinUpc": "00038000198861",
   "description": "Kellogg's Froot Loops Cereal 10.1oz",
   "brandName": "Kellogg's",
   "brandOwner": "Kellogg Company US",
   "brandedFoodCategory": "Processed Cereal Products",
   "servingSize": 39,
   "servingSizeUnit": "GRM",
   "householdServingFullText": "1 1/3 Cup",
   "ingredients": "Ingredients: Corn flour blend (whole grain yellow corn flour, degerminated yellow corn flour), sugar, wheat flour, whole grain oat flour, modified food starch, contains 2% or less of vegetable oil (hydrogenated coconut, soybean and/or cottonseed), oat fiber, maltodextrin, salt, soluble corn fiber, natural flavor, red 40, yellow 5, blue 1, yellow 6, BHT for freshness.Vitamins and Minerals: Vitamin C (ascorbic acid), reduced iron, niacinamide, vitamin B6 (pyridoxine hydrochloride), vitamin B2 (riboflavin), vitamin B1 (thiamin hydrochloride), folic acid, vitamin D3, vitamin B12.",
   "labelNutrients": {
    "fat": {
     "value": 1.48
    },
    "saturatedFat": {
     "value": 0.741
    },
    "transFat": {
     "value": 0
    },
    "cholesterol": {
     "value": 0
    },
    "sodium": {
     "value": 206
    },
    "carbohydrates": {
     "value": 34.1
    },
    "fiber": {
     "value": 2.22
    },
    "sugars": {
     "value": 12.2
    },
    "protein": {
     "value": 2.22
    },
    "calcium": {
     "value": 4.68
    },
    "iron": {
     "value": 4.48
    },
    "potassium": {
     "value": 60.4
    },
    "addedSugar": {
     "value": 12
    },
    "calories": {
     "value": 146
    }
   },
   "publicationDate": "4/27/2023"
  }
 },
 "16000264601": {
  "source": "usda",
  "product": {
   "fdcId": 2737862,
   "gtinUpc": "00016000264601",
   "description": "Nature Valley Oats and Honey Crunchy Granola Bars",
   "brandName": "Nature Valley",
   "brandOwner": "GENERAL MILLS SALES INC.",
   "brandedFoodCategory": "Processed Cereal Products",
   "servingSize": 21,
   "servingSizeUnit": "GRM",
   "householdServingFullText": "1 bar",
   "ingredients": "Whole Grain Oats, Sugar, Canola and/or Sunflower Oil, Rice Flour, Honey, Salt, Brown Sugar Syrup, Baking Soda, Soy Lecithin, Natural Flavor.",
   "labelNutrients": {
    "fat": {
     "value": 3.5
    },
    "saturatedFat": {
     "value": 0
    },
    "transFat": {
     "value": 0
    },
    "cholesterol": {
     "value": 0
    },
    "sodium": {
     "value": 69.9
    },
    "carbohydrates": {
     "value": 15
    },
    "fiber": {
     "value": 1.01
    },
    "sugars": {
     "value": 6
    },
    "protein": {
     "value": 2
    },
    "vitaminD": {
     "value": 0
    },
    "calcium": {
     "value": 0
    },
    "iron": {
     "value": 0.5
    },
    "potassium": {
     "value": 0
    },
    "addedSugar": {
     "value": 6.01
    },
    "calories": {
     "value": 100
    }
   },
   "publicationDate": "7/24/2025"
  }
 },
 "28400160148": {
  "source": "usda",
  "product": {
   "fdcId": 1458963,
   "gtinUpc": "00028400160148",
   "description": "Lay's Classic Potato Chips 10 Ounce Plastic Bag",
   "brandName": "Lay's",
   "brandOwner": "Pepsico Inc.",
   "brandedFoodCategory": "Snacks",
   "servingSize": 28,
   "servingSizeUnit": "g",
   "householdServingFullText": "None",
   "ingredients": "Potatoes, Vegetable Oil (Sunflower, Corn and/or Canola Oil), and Salt.",
   "labelNutrients": {
    "fat": {
     "value": 10
    },
    "saturatedFat": {
     "value": 1.5
    },
    "transFat": {
     "value": 0
    },
    "cholesterol": {
     "value": 0
    },
    "sodium": {
     "value": 170
    },
    "carbohydrates": {
     "value": 15
    },
    "fiber": {
     "value": 1.01
    },
    "sugars": {
     "value": 1
    },
    "protein": {
     "value": 2
    },
    "calcium": {
     "value": 0
    },
    "iron": {
     "value": 0.361
    },
    "potassium": {
     "value": 350
    },
    "calories": {
     "value": 160
    }
   },
   "publicationDate": "3/19/2021"
  }
 }
};
