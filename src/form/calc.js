/**
 * calc.js — Pure functions that mirror the AD/Y formulas in the Master Sheet.
 *
 * Source-of-truth formulas (from the existing xlsx, row N):
 *   Y  = IF(AND(V="",W="",X=""),"", V|0 + W|0 + X|0)
 *   AD = IF(P="","", IF(O="Two Wheeler", P*Q, Q)
 *                    + Y|0
 *                    + IF(L="Jalandhar", 0, Z|0)
 *                    + AA|0
 *                    + IF(L="Jalandhar", 0, AB|0)
 *                    + IF(L="Jalandhar", 0, AC|0))
 *
 * Notes:
 * - Tea (AA) is always claimable, even at HQ.
 * - For non-Two-Wheeler modes, Q is the flat fare (single value). P (distance)
 *   is ignored. Hence the live total returns '' until rate (Q) is set.
 * - HQ city is configurable; default 'Jalandhar' to match legacy formula.
 */

export function totalMisc(claim) {
  const v = num(claim.partsCost);
  const w = num(claim.labourCost);
  const x = num(claim.otherCost);
  if (claim.partsCost === '' && claim.labourCost === '' && claim.otherCost === '') return '';
  return v + w + x;
}

export function totalAmount(claim, hqCity) {
  const hq = (hqCity || 'Jalandhar').trim();
  const isHQ = String(claim.placeOfVisit || '').trim() === hq;
  const isTwoWheeler = claim.mode === 'Two Wheeler';
  const distance = num(claim.distance);
  const rate = num(claim.rate);

  if (isTwoWheeler && claim.distance === '') return '';
  if (!isTwoWheeler && claim.rate === '' && !claim.mode) return '';

  const travel = isTwoWheeler ? distance * rate : rate;
  const misc = num(claim.partsCost) + num(claim.labourCost) + num(claim.otherCost);
  const tea = num(claim.tea);
  const breakfast = isHQ ? 0 : num(claim.breakfast);
  const lunch = isHQ ? 0 : num(claim.lunch);
  const dinner = isHQ ? 0 : num(claim.dinner);

  return travel + misc + tea + breakfast + lunch + dinner;
}

export function isHQ(claim, hqCity) {
  return String(claim.placeOfVisit || '').trim() === (hqCity || 'Jalandhar').trim();
}

export function num(v) {
  if (v === '' || v === null || v === undefined) return 0;
  const n = Number(v);
  return isNaN(n) ? 0 : n;
}

export function inr(v) {
  if (v === '' || v === null || v === undefined) return '—';
  const n = Number(v);
  if (isNaN(n)) return String(v);
  return '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}
