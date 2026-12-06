/**
 * Valuation model (radar-2) for token-radar-01.
 * Pure erasable TypeScript with zero external dependencies (Node 22+).
 */

import { ageDays, candidateProtocols, compareSlug } from "./data.ts";
import type { Snapshot, SnapshotProtocol } from "./data.ts";

export const MODEL_VERSION = "radar-2";

export interface ModelConstants {
  category_shrink_prior: number;
  fit_weight: number;
  category_weight: number;
  growth_rate: number;
  growth_clamp_min: number;
  growth_clamp_max: number;
  maturity_base: number;
  maturity_span: number;
  maturity_cap_days: number;
  maturity_default_age_days: number;
  breadth_rate: number;
  breadth_chain_cap: number;
  robust_sigma_factor: number;
  robust_keep_z: number;
  robust_min_fit_n: number;
  value_min: number;
  value_max: number;
}

export const MODEL: ModelConstants = Object.freeze({
  category_shrink_prior: 8,
  fit_weight: 0.60,
  category_weight: 0.40,
  growth_rate: 0.25,
  growth_clamp_min: -60,
  growth_clamp_max: 120,
  maturity_base: 0.85,
  maturity_span: 0.30,
  maturity_cap_days: 1460,
  maturity_default_age_days: 365,
  breadth_rate: 0.025,
  breadth_chain_cap: 8,
  robust_sigma_factor: 1.4826,
  robust_keep_z: 3,
  robust_min_fit_n: 20,
  value_min: 1,
  value_max: 100_000_000_000_000,
});

export interface FittedModel {
  calibration_n: number;
  fit_n: number;
  intercept_a: number;
  slope_b: number;
  residual_median: number;
  residual_sigma: number;
  global_ratio_median: number;
  ratio_q05: number;
  ratio_q95: number;
  category_multiples: Record<string, number>;
}

export interface ModelBreakdown {
  fit_value_usd: number;
  category_multiple: number;
  category_value_usd: number;
  base_value_usd: number;
  growth_pct_used: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  raw_value_usd: number;
  final_multiple: number;
}

export interface ScoreBreakdown {
  implied_value_usd: number;
  model: ModelBreakdown;
}

const NONE_CATEGORY_KEY = "__NONE__";

interface LogPoint {
  x: number;
  y: number;
  ratio: number;
  categoryKey: string;
}

function categoryKey(category: string | null): string {
  return category ?? NONE_CATEGORY_KEY;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

function round6(x: number): number {
  const v = Math.round(x * 1e6) / 1e6;
  return v === 0 ? 0 : v;
}

function roundUsd(x: number): number {
  const v = Math.round(x);
  return v === 0 ? 0 : v;
}

function sortAscending(xs: readonly number[]): number[] {
  return xs.slice().sort((a, b) => a - b);
}

function medianSorted(sorted: readonly number[]): number {
  if (sorted.length === 0) {
    throw new Error("median requires a non-empty array");
  }
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function quantileSorted(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) {
    throw new Error("quantile requires a non-empty array");
  }
  const n = sorted.length;
  const h = (n - 1) * q;
  const i = Math.floor(h);
  if (i >= n - 1) {
    return sorted[n - 1];
  }
  if (i < 0) {
    return sorted[0];
  }
  const f = h - i;
  return sorted[i] + f * (sorted[i + 1] - sorted[i]);
}

function median(xs: readonly number[]): number {
  return medianSorted(sortAscending(xs));
}

function fitOls(points: readonly LogPoint[]): { a: number; b: number } {
  const n = points.length;
  if (n === 0) {
    throw new Error("fitOls requires at least one point");
  }
  let xSum = 0;
  let ySum = 0;
  for (let i = 0; i < n; i++) {
    xSum += points[i].x;
    ySum += points[i].y;
  }
  const xMean = xSum / n;
  const yMean = ySum / n;

  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = points[i].x - xMean;
    const dy = points[i].y - yMean;
    sxx += dx * dx;
    sxy += dx * dy;
  }

  // Degenerate case: all calibration points share identical TVL; fall back to constant mean log-mcap.
  if (sxx === 0) {
    return { a: yMean, b: 0 };
  }
  const b = sxy / sxx;
  const a = yMean - b * xMean;
  return { a, b };
}

/**
 * Fit the radar-2 valuation model on a validated snapshot.
 * Retains full-precision floating-point parameters; display rounding happens in scoreProtocol/formatters.
 */
export function fitModel(snapshot: Snapshot): FittedModel {
  const calibrationPoints: LogPoint[] = [];
  const ratios: number[] = [];

  for (const p of snapshot.protocols) {
    if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0) {
      const ratio = p.mcap_usd / p.tvl_usd;
      calibrationPoints.push({
        x: Math.log(p.tvl_usd),
        y: Math.log(p.mcap_usd),
        ratio,
        categoryKey: categoryKey(p.category),
      });
      ratios.push(ratio);
    }
  }

  if (calibrationPoints.length === 0) {
    throw new Error("Calibration set is empty: no protocols with positive mcap_usd and tvl_usd");
  }

  // Sort once and reuse for global median and 5%/95% ratio guardrails.
  const sortedRatios = sortAscending(ratios);
  const globalRatioMedian = medianSorted(sortedRatios);
  const ratioQ05 = quantileSorted(sortedRatios, 0.05);
  const ratioQ95 = quantileSorted(sortedRatios, 0.95);

  const initialFit = fitOls(calibrationPoints);
  const residuals = calibrationPoints.map(
    (pt) => pt.y - (initialFit.a + initialFit.b * pt.x),
  );

  const residualMedian = median(residuals);
  const absDeviations = residuals.map((e) => Math.abs(e - residualMedian));
  const mad = median(absDeviations);
  const residualSigma = MODEL.robust_sigma_factor * mad;

  const filteredPoints: LogPoint[] = [];
  for (let i = 0; i < calibrationPoints.length; i++) {
    const e = residuals[i];
    // When MAD is zero, keep only exact median residuals so zero-variance fits stay crisp.
    const keep =
      residualSigma > 0
        ? Math.abs(e - residualMedian) <= MODEL.robust_keep_z * residualSigma
        : e === residualMedian;
    if (keep) {
      filteredPoints.push(calibrationPoints[i]);
    }
  }

  // Safety guard: revert to the full calibration set if outlier rejection leaves too few points.
  const fitPoints =
    filteredPoints.length < MODEL.robust_min_fit_n ? calibrationPoints : filteredPoints;
  const finalFit = fitOls(fitPoints);

  const categoryRatios = new Map<string, number[]>();
  const allCategoryKeys = new Set<string>();

  for (const pt of calibrationPoints) {
    allCategoryKeys.add(pt.categoryKey);
    let list = categoryRatios.get(pt.categoryKey);
    if (list === undefined) {
      list = [];
      categoryRatios.set(pt.categoryKey, list);
    }
    list.push(pt.ratio);
  }

  for (const p of candidateProtocols(snapshot)) {
    allCategoryKeys.add(categoryKey(p.category));
  }

  const sortedKeys = Array.from(allCategoryKeys).sort(compareSlug);
  const categoryMultiples: Record<string, number> = {};
  const logGlobalRatioMedian = Math.log(globalRatioMedian);

  for (const key of sortedKeys) {
    const list = categoryRatios.get(key);
    if (list !== undefined && list.length > 0) {
      const catMedian = median(list);
      const nc = list.length;
      categoryMultiples[key] = Math.exp(
        (nc * Math.log(catMedian) + MODEL.category_shrink_prior * logGlobalRatioMedian) /
          (nc + MODEL.category_shrink_prior),
      );
    } else {
      categoryMultiples[key] = globalRatioMedian;
    }
  }

  return {
    calibration_n: calibrationPoints.length,
    fit_n: fitPoints.length,
    intercept_a: finalFit.a,
    slope_b: finalFit.b,
    residual_median: residualMedian,
    residual_sigma: residualSigma,
    global_ratio_median: globalRatioMedian,
    ratio_q05: ratioQ05,
    ratio_q95: ratioQ95,
    category_multiples: categoryMultiples,
  };
}

/**
 * Score a single protocol against a fitted model without branching on slug, name, or watchlist.
 * Computes implied_value_usd from unrounded internal values before rounding ModelBreakdown fields.
 */
export function scoreProtocol(
  p: SnapshotProtocol,
  snapshot: Snapshot,
  fitted: FittedModel,
): ScoreBreakdown {
  if (!Number.isFinite(p.tvl_usd) || p.tvl_usd <= 0) {
    throw new Error(`Protocol "${p.slug}" must have positive finite tvl_usd`);
  }

  const fitMultipleRaw =
    Math.exp(fitted.intercept_a + fitted.slope_b * Math.log(p.tvl_usd)) / p.tvl_usd;
  const fitMultiple = clamp(fitMultipleRaw, fitted.ratio_q05, fitted.ratio_q95);
  const fitValue = p.tvl_usd * fitMultiple;

  const catKey = categoryKey(p.category);
  // Use Object.hasOwn so built-in prototype keys (e.g., "constructor") cannot collide.
  const categoryMultiple = Object.hasOwn(fitted.category_multiples, catKey)
    ? fitted.category_multiples[catKey]
    : fitted.global_ratio_median;
  const categoryValue = p.tvl_usd * categoryMultiple;

  const baseValue = Math.exp(
    MODEL.fit_weight * Math.log(fitValue) + MODEL.category_weight * Math.log(categoryValue),
  );

  const growthPctUsed =
    p.change_7d === null ? 0 : clamp(p.change_7d, MODEL.growth_clamp_min, MODEL.growth_clamp_max);
  const growthMultiplier = 1 + MODEL.growth_rate * (growthPctUsed / 100);

  const age = ageDays(snapshot.as_of, p.listed_at);
  const ageForMaturity = age === null ? MODEL.maturity_default_age_days : age;
  const maturityMultiplier =
    MODEL.maturity_base +
    MODEL.maturity_span *
      (Math.min(ageForMaturity, MODEL.maturity_cap_days) / MODEL.maturity_cap_days);

  const breadthMultiplier =
    1 + MODEL.breadth_rate * Math.log(1 + Math.min(p.chains.length, MODEL.breadth_chain_cap));

  const rawValue = baseValue * growthMultiplier * maturityMultiplier * breadthMultiplier;
  const finalMultiple = clamp(rawValue / p.tvl_usd, fitted.ratio_q05, fitted.ratio_q95);
  const impliedValueUsd = clamp(
    Math.round(p.tvl_usd * finalMultiple),
    MODEL.value_min,
    MODEL.value_max,
  );

  return {
    implied_value_usd: impliedValueUsd,
    model: {
      fit_value_usd: roundUsd(fitValue),
      category_multiple: round6(categoryMultiple),
      category_value_usd: roundUsd(categoryValue),
      base_value_usd: roundUsd(baseValue),
      growth_pct_used: round6(growthPctUsed),
      growth_multiplier: round6(growthMultiplier),
      maturity_multiplier: round6(maturityMultiplier),
      breadth_multiplier: round6(breadthMultiplier),
      raw_value_usd: roundUsd(rawValue),
      final_multiple: round6(finalMultiple),
    },
  };
}
