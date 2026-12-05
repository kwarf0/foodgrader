// US-style display: calories, sodium in mg, ounces and fluid ounces.
// The grading itself always works per 100 g / 100 ml (that is how Nutri-Score is
// defined); these helpers only change how numbers are SHOWN.

export const GRAMS_PER_OZ = 28.35;
export const ML_PER_FL_OZ = 29.5735;
const KJ_PER_KCAL = 4.184;
const SODIUM_MG_PER_G_SALT = 400; // salt is 40% sodium

export const isDrink = (food) => food.category === 'beverage' || food.category === 'water';

/** A fair, equal amount for comparing two products: 1 oz of food, one 12 fl oz can of a drink. */
export function standardBasis(food) {
  return isDrink(food)
    ? { amount: 12 * ML_PER_FL_OZ, label: 'per 12 fl oz' }
    : { amount: GRAMS_PER_OZ, label: 'per oz' };
}

export function fmtNumber(n, digits = 0) {
  return Number(n).toLocaleString('en-US', { maximumFractionDigits: digits });
}

/** "1 can (12 fl oz)", "1 1/3 cup (39 g)", or "12 fl oz" when only the size is known. */
export function describeServing(food) {
  const amount = Number(food.servingGrams);
  if (!(amount > 0)) return null;
  const size = isDrink(food) ? `${fmtNumber(amount / ML_PER_FL_OZ, 1)} fl oz` : `${fmtNumber(amount, 1)} g`;
  const text = String(food.servingText || '').trim();
  if (!text) return size;
  // Text that already states its size (e.g. "1 can (250 ml)") is shown as is.
  return /\d\s*(g|ml|oz|fl)/i.test(text) ? text : `${text} (${size})`;
}

/** The amount nutrition is shown for: the product's serving if known, else the standard basis. */
export function servingBasis(food) {
  const amount = Number(food.servingGrams);
  if (amount > 0) return { amount, label: `per serving: ${describeServing(food)}` };
  return standardBasis(food);
}

/**
 * Convert one score component (stored per 100 g/ml) to US units for `amount` g/ml.
 * Returns { value, text, unit }.
 */
export function usAmount(component, amount) {
  const { id, value } = component;
  if (id === 'non_nutritive_sweeteners') return { value, text: value ? 'yes' : 'no', unit: '' };
  if (value == null) return { value: null, text: '—', unit: '' };
  if (component.unit === '%') return { value, text: `${fmtNumber(value)}%`, unit: '%' };
  const scaled = (value * amount) / 100;
  if (component.unit === 'kJ') {
    const cal = scaled / KJ_PER_KCAL;
    return { value: cal, text: `${fmtNumber(cal)} cal`, unit: 'cal' };
  }
  if (id === 'salt') {
    const mg = scaled * SODIUM_MG_PER_G_SALT;
    return { value: mg, text: `${fmtNumber(mg)} mg`, unit: 'mg' };
  }
  const g = scaled;
  return { value: g, text: `${fmtNumber(g, g < 10 ? 1 : 0)} g`, unit: 'g' };
}
