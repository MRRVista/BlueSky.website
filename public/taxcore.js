// The tax arithmetic shared by the Tax Plan (lib/taxengine.js, on the server) and the Cash Flow forecast (wealth.js, in the
// browser), so both follow the same brackets and rules. An ES module with no imports: each side brings its own figures.
const sum = (a, f = (x) => x) => a.reduce((s, x) => s + (f(x) || 0), 0);
const clamp0 = (n) => Math.max(0, n || 0);
export const HOME_DEBT_LIMIT = 750000; // acquisition debt whose interest is deductible (loans after 12/15/2017)

// MACRS (half-year convention) percentages by recovery year. 5 and 7 year are 200% declining balance; 15 year is 150%.
export const MACRS = {
  5: [20, 32, 19.2, 11.52, 11.52, 5.76],
  7: [14.29, 24.49, 17.49, 12.49, 8.93, 8.92, 8.93, 4.46],
  15: [5, 9.5, 8.55, 7.7, 6.93, 6.23, 5.9, 5.9, 5.91, 5.9, 5.91, 5.9, 5.91, 5.9, 5.91, 2.95],
};

// How a line of a filed schedule is written off, when it isn't the half-year table above ("Conv/Meth" on the CPA's asset report).
//   mq     mid-quarter, declining balance (200% for 5 and 7 year, 150% for 15 year)
//   mqsl   mid-quarter, straight-line
//   hysl   half-year, straight-line
//   amort  monthly amortization from the month it starts (loan and closing costs); a yearly deduction, not part of the building
//   full   expensed in full in the first year, federal and Illinois alike
export const SCHEDULE_METHODS = ["", "mq", "mqsl", "hysl", "amort", "full"];
// Share of the cost (0 to 1) written off in year k, counting the year placed in service as 0, before any bonus.
function yearShare(a, k) {
  if (k < 0) return 0;
  const month = a.placedInService ? +a.placedInService.slice(5, 7) : 1;
  if (a.method === "full") return k === 0 ? 1 : 0;
  if (a.method === "amort") { const n = a.life * 12, before = k === 0 ? 0 : 13 - month + 12 * (k - 1); return Math.max(0, Math.min(k === 0 ? 13 - month : 12, n - before)) / n; }
  if (a.method === "mq" || a.method === "mqsl" || a.method === "hysl") {
    const first = a.method === "hysl" ? 0.5 : 1 - (Math.ceil(month / 3) - 0.5) / 4, rate = a.method === "mq" ? (a.life === 15 ? 1.5 : 2) / a.life : 0;
    let left = 1, share = 0;
    for (let i = 0; i <= k; i++) {
      const yearsLeft = a.life - (i ? first + i - 1 : 0);
      share = yearsLeft <= 0 ? 0 : Math.min(left, i ? Math.max(left * rate, left / Math.max(1, yearsLeft)) : Math.max(rate, 1 / a.life) * first);
      left -= share;
    }
    return share;
  }
  return (MACRS[a.life][k] || 0) / 100;
}

/* ---------- depreciation for one building in one year ---------- */
// Building basis = cost basis × (1 − land share). Cost-segregated 5/7/15-year property uses MACRS half-year
// tables plus bonus in the year the study's property is placed in service; the rest is straight-line
// (27.5 or 39 years, mid-month). Illinois adds back bonus and allows the regular MACRS instead.
// Straight-line for one year, mid-month; with no date, a full year.
function straightLineYear(basis, life, pis, year) {
  if (!pis) return basis / life;
  const pisY = +pis.slice(0, 4), first = (12 - +pis.slice(5, 7) + 0.5) / 12;
  if (year < pisY) return 0;
  return Math.max(0, Math.min(1, year === pisY ? first : 1, life - (year === pisY ? 0 : first + (year - pisY - 1)))) * (basis / life);
}
function scheduleYear(lines, year) {
  const out = { federal: 0, illinois: 0, straightLine: 0, costSeg: 0, bonus: 0, amort: 0, notes: [] };
  // The filed schedule: each asset on its own date, so a write-off already taken isn't taken again.
  for (const a of lines) {
    const k = a.placedInService ? year - +a.placedInService.slice(0, 4) : 0;
    if (a.method === "amort") { const x = a.placedInService ? a.cost * yearShare(a, k) : a.cost / a.life; out.amort += x; out.illinois += x; continue; }
    if (a.life >= 27.5) { const sl = straightLineYear(a.cost, a.life, a.placedInService, year); out.straightLine += sl; out.illinois += sl; continue; }
    if (k < 0) continue;
    const bonus = a.method === "full" ? 0 : a.cost * a.bonusPct / 100, share = yearShare(a, k);
    if (k === 0) out.bonus += bonus;
    out.costSeg += (a.cost - bonus) * share;
    out.illinois += a.cost * share;
  }
  out.federal = out.straightLine + out.costSeg + out.bonus + out.amort;
  if (lines.some((a) => a.estimated)) out.notes.push("Some lines of the depreciation schedule are estimates (*).");
  return out;
}
// Tenant improvements are lines of the same schedule, marked improvement. One with no date isn't in use yet, so it doesn't
// count. On a building with no filed schedule they come on top of its cost basis instead of replacing it.
const inUse = (a) => !a.improvement || !!a.placedInService;
export function depreciation(dep, year, P) {
  const lines = ((dep && dep.schedule) || []).filter(inUse);
  if (lines.length && lines.every((a) => a.improvement)) {
    const base = depreciation({ ...dep, schedule: [] }, year, P), added = scheduleYear(lines, year);
    for (const k of ["federal", "illinois", "straightLine", "costSeg", "bonus", "amort"]) base[k] += added[k];
    base.notes.push(...added.notes);
    return base;
  }
  if (lines.length) return scheduleYear(lines, year);
  const out = { federal: 0, illinois: 0, straightLine: 0, costSeg: 0, bonus: 0, amort: 0, notes: [] };
  if (!dep || !(dep.costBasis > 0)) { out.notes.push("No cost basis entered"); return out; }
  const bldg = dep.costBasis * (1 - (dep.landPct ?? 20) / 100);
  const cs = dep.costSeg || {};
  const segPct = cs.done ? clamp0(cs.pct5) + clamp0(cs.pct7) + clamp0(cs.pct15) : 0;
  const slBasis = bldg * (1 - Math.min(segPct, 100) / 100);
  const life = dep.life || P.federal.residentialLife;
  const pis = dep.placedInService;
  const pisY = pis ? +pis.slice(0, 4) : null, pisM = pis ? +pis.slice(5, 7) : 1;
  if (!pis || year > pisY) {
    const yearsIn = pis ? year - pisY - 0.5 + (12 - pisM + 0.5) / 12 : 0; // whole years after the first
    out.straightLine = pis && yearsIn > life ? 0 : slBasis / life;
  } else if (year === pisY) out.straightLine = (slBasis / life) * ((12 - pisM + 0.5) / 12);
  if (cs.done && segPct > 0) {
    const csY = cs.year || pisY || year;
    const k = year - csY;
    const bonusPct = (cs.bonusPct ?? P.federal.bonusDepreciation) / 100;
    for (const [cls, pct] of [[5, cs.pct5], [7, cs.pct7], [15, cs.pct15]]) {
      const base = bldg * clamp0(pct) / 100;
      if (!base) continue;
      const bonus = k === 0 ? base * bonusPct : 0;
      const rest = base - base * bonusPct;
      const tbl = MACRS[cls];
      const macrsFed = k >= 0 && k < tbl.length ? rest * tbl[k] / 100 : 0;
      const macrsIl = k >= 0 && k < tbl.length ? base * tbl[k] / 100 : 0;
      out.bonus += bonus; out.costSeg += macrsFed;
      out.illinois += macrsIl;
    }
    if (pisY && csY > pisY) out.notes.push("Cost segregation on a building already in service is shown as if the reclassified property were placed in service in the study year; the actual catch-up runs through Form 3115.");
  }
  out.federal = out.straightLine + out.costSeg + out.bonus;
  out.illinois += out.straightLine;
  return out;
}

// What the building cost in all, its depreciable part, and the first date anything went into service.
export function basisOf(dep = {}) {
  const S = (dep.schedule || []).filter((a) => a.method !== "amort" && inUse(a)); // loan and closing costs being amortized aren't part of the building
  if (S.length && S.every((a) => a.improvement)) { const b = basisOf({ ...dep, schedule: [] }), add = sum(S, (a) => a.cost); return { cost: b.cost + add, depreciable: b.depreciable + add, from: b.from }; }
  if (!S.length) return { cost: dep.costBasis || 0, depreciable: (dep.costBasis || 0) * (1 - (dep.landPct ?? 20) / 100), from: dep.placedInService || null };
  const depreciable = sum(S, (a) => a.cost), dates = S.map((a) => a.placedInService).filter(Boolean).sort();
  return { cost: depreciable + (dep.land ?? (dep.costBasis || 0) * (dep.landPct ?? 20) / 100), depreciable, from: dates.length === S.length ? dates[0] : null };
}

function bracketTax(income, brackets) {
  let tax = 0;
  for (let i = 0; i < brackets.length; i++) {
    const [lo, rate] = brackets[i], hi = i + 1 < brackets.length ? brackets[i + 1][0] : Infinity;
    if (income > lo) tax += (Math.min(income, hi) - lo) * rate / 100;
  }
  return tax;
}
const marginalRate = (income, brackets) => brackets.filter(([lo]) => income > lo).pop()?.[1] ?? brackets[0][1];

/* ---------- one household, one year ---------- */
// P: tax-law parameters. T: the tax profile. y: the year's income and deductions, already sorted by character:
//   { nonQual, subst, interestInc, qualDiv, stGainOrdinary, prefGain, netCap, capLossDeduction, marginInterest,
//     rentalNet, ilAdjust, ubia, rentalInvestInterest, homeTax, homeInterest }
export function householdTax(P, T, y) {
  const { nonQual = 0, subst = 0, interestInc = 0, qualDiv = 0, stGainOrdinary = 0, prefGain = 0, netCap = 0, capLossDeduction = 0, marginInterest = 0,
    rentalNet = 0, ilAdjust = 0, ubia = 0, rentalInvestInterest = 0, homeTax = 0, homeInterest = 0 } = y;
  const F = P.federal, IL = P.illinois, fs = T.filingStatus === "mfj" ? "mfj" : "single";
  /* ----- AGI before passive limits ----- */
  const ordinaryBase = nonQual + subst + interestInc + stGainOrdinary + (T.otherOrdinaryIncome || 0) + (T.iraDistributions || 0) - capLossDeduction;
  const magiNoRental = ordinaryBase + qualDiv + prefGain;
  /* ----- passive activity limits (Form 8582) ----- */
  // A real estate professional's rental loss is a business loss instead: only so much of it can offset other income in one
  // year (section 461(l)), and the rest becomes a net operating loss for later years.
  const nonpassive = !!T.reps;
  const limitRental = (net, carried) => {
    if (nonpassive) { const cap = F.excessBusinessLoss ? F.excessBusinessLoss[fs] : Infinity; return { allowed: Math.max(net, -cap), suspended: 0, allowance: null, excess: clamp0(-net - cap) }; }
    const total = net - carried;
    if (total >= 0) return { allowed: total, suspended: 0, allowance: null, excess: 0 };
    const allowance = T.activeParticipation ? clamp0(F.passive.allowance - 0.5 * clamp0(magiNoRental - F.passive.phaseStart)) : 0;
    const used = Math.min(-total, allowance);
    return { allowed: used ? -used : 0, suspended: -total - used, allowance, excess: 0 };
  };
  const { allowed: rentalAllowed, suspended, allowance, excess: excessLoss } = limitRental(rentalNet, T.passiveLossCarryforward || 0);
  const agi = magiNoRental + rentalAllowed;

  /* ----- Illinois (computed first: it feeds the SALT deduction) ----- */
  // The loss limits run again on Illinois's own depreciation: bonus that only sheltered rent federally is added back in full.
  const ilRental = IL.bonusAddback ? limitRental(rentalNet + ilAdjust, T.passiveLossCarryforwardIL ?? T.passiveLossCarryforward ?? 0) : { allowed: rentalAllowed, suspended };
  const ilAddback = ilRental.allowed - rentalAllowed;
  const ilBase = agi + ilAddback;
  const ilExempt = agi <= IL.exemptionIncomeLimit[fs] ? IL.exemption * (fs === "mfj" ? 2 : 1) : 0;
  const ilTax = clamp0(ilBase - ilExempt) * IL.rate / 100;

  /* ----- itemized deductions ----- */
  const invInterestTotal = (T.deductMarginInterest ? marginInterest : 0) + rentalInvestInterest + (T.investmentInterestCarryforward || 0);
  const nii4952 = clamp0(interestInc + nonQual + subst + stGainOrdinary);
  const invInterestDed = Math.min(invInterestTotal, nii4952);
  const invInterestCF = invInterestTotal - invInterestDed;
  const saltCap = Math.max(F.saltCap.floor, F.saltCap.cap - 0.3 * clamp0(agi - F.saltCap.phaseStart));
  const salt = Math.min(saltCap, ilTax + homeTax + (T.otherStateLocalTax || 0));
  const itemized = salt + homeInterest + invInterestDed + (T.otherItemized || 0);
  const std = F.standardDeduction[fs];
  const deduction = Math.max(itemized, std);
  const itemizing = itemized > std;

  /* ----- QBI (Form 8995) ----- */
  const beforeNol = clamp0(agi - deduction), nolUsed = Math.min(T.nolCarryforward || 0, 0.8 * beforeNol); // net operating losses offset up to 80%
  const nolCF = (T.nolCarryforward || 0) - nolUsed + excessLoss + (nonpassive ? Math.min(clamp0(-agi), clamp0(-rentalAllowed)) : 0);
  const tiBeforeQbi = beforeNol - nolUsed;
  let qbi = 0;
  const qbiBase = rentalAllowed - (T.qbiLossCarryforward || 0); // losses from earlier years come off first
  const qbiLossCF = clamp0(-(T.rentalQbi ? qbiBase : -(T.qbiLossCarryforward || 0)));
  if (T.rentalQbi && qbiBase > 0) {
    const base = (F.qbi.rate / 100) * qbiBase;
    const ubiaCap = (F.qbi.ubiaRate / 100) * ubia;
    const over = clamp0(tiBeforeQbi - F.qbi.threshold[fs]), phase = Math.min(1, over / F.qbi.phaseIn[fs]);
    const limited = base - phase * clamp0(base - ubiaCap);
    qbi = Math.min(limited, (F.qbi.rate / 100) * clamp0(tiBeforeQbi - qualDiv - prefGain));
  }
  const taxable = clamp0(tiBeforeQbi - qbi);

  /* ----- federal tax ----- */
  const pref = Math.min(taxable, qualDiv + prefGain);
  const ordTaxable = taxable - pref;
  const brackets = F.brackets[fs];
  const ordTax = bracketTax(ordTaxable, brackets);
  const [t0, t1] = F.ltcg[fs];
  const in0 = clamp0(Math.min(pref, t0 - ordTaxable)), in15 = clamp0(Math.min(pref - in0, t1 - Math.max(ordTaxable, t0))), in20 = pref - in0 - in15;
  const prefTax = in15 * 0.15 + in20 * 0.20;
  const fedIncomeTax = ordTax + prefTax;

  /* ----- NIIT (Form 8960) ----- */
  // NII: interest, dividends, net capital gain and passive rental results, less investment interest actually deducted
  const nii = clamp0(interestInc + nonQual + subst + qualDiv + clamp0(netCap) + (!nonpassive ? rentalAllowed : 0) - (itemizing ? invInterestDed : 0));
  const niitBase = T.niit ? Math.min(nii, clamp0(agi - F.niit.threshold[fs])) : 0;
  const niit = niitBase * F.niit.rate / 100;

  const total = fedIncomeTax + niit + ilTax;
  const margOrd = marginalRate(ordTaxable, brackets);
  const margPref = ordTaxable + pref > t1 ? 20 : ordTaxable + pref > t0 ? 15 : 0;
  const overNiit = T.niit && agi > F.niit.threshold[fs];

  return { ordinaryBase, magiNoRental, rentalAllowed, suspended, allowance, nonpassive, excessLoss, nolUsed, nolCF, suspendedIL: ilRental.suspended, agi, ilAddback, ilBase, ilExempt, ilTax, invInterestTotal, nii4952, invInterestDed, invInterestCF, saltCap, salt, itemized, std, deduction, itemizing, qbi, qbiLossCF, taxable, pref, ordTaxable, ordTax, in0, in15, in20, prefTax, fedIncomeTax, nii, niitBase, niit, total, margOrd, margPref, overNiit };
}
