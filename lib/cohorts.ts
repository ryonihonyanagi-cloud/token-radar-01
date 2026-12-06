/**
 * Launch-odds cohort empirical Bayes model and cross-validation diagnostics for token-radar-01.
 * Pure erasable TypeScript with zero external dependencies (Node 22+).
 */

import { ageDays, compareSlug, isRecordedToken } from "./data.ts";
import { fitModel, scoreProtocol } from "./model.ts";
import type { Snapshot, SnapshotProtocol } from "./data.ts";
import type { FittedModel } from "./model.ts";

/**
 * Discrete protocol age bucket in UTC days since listing.
 */
export type AgeBand = "0-179" | "180-364" | "365-729" | "730-1459" | "1460+" | "unknown";

/**
 * Sample size, recorded-token count, and smoothed empirical Bayes rate for a cohort.
 */
export interface CohortStats {
  n: number;
  launched: number;
  rate: number;
}

/**
 * Hierarchical empirical Bayes recorded-token model across category, age band, and cell.
 */
export interface LaunchOddsModel {
  total_n: number;
  total_launched: number;
  global_rate: number;
  by_category: Record<string, CohortStats>;
  by_age_band: Record<string, CohortStats>;
  by_cell: Record<string, { n: number; launched: number }>;
}

/**
 * Cohort breakdown and smoothed marginal rates for a single protocol evaluation.
 */
export interface LaunchCohort {
  age_band: string;
  category_n: number;
  category_launched: number;
  age_n: number;
  age_launched: number;
  cell_n: number;
  cell_launched: number;
  category_rate: number;
  age_rate: number;
}

/**
 * Out-of-sample 5-fold cross-validation diagnostics for valuation and launch-odds models.
 */
export interface Diagnostics {
  calibration_n: number;
  fit_n: number;
  excluded_nonpositive_mcap_n: number;
  valuation_cv: {
    n: number;
    median_abs_log_error: number;
    median_abs_pct_error: number;
    spearman: number;
    within_factor_3_rate: number;
  };
  launch_odds_cv: {
    n: number;
    brier: number;
    baseline_brier: number;
  };
}

const NONE_CATEGORY_KEY = "__NONE__";
const CV_FOLDS = 5;

const COHORT_PRIORS = Object.freeze({
  category: 20,
  age: 20,
  cell_category: 10,
  cell_age: 10,
  cell_total: 20,
});

const AGE_BAND_ORDER: readonly AgeBand[] = [
  "0-179",
  "180-364",
  "365-729",
  "730-1459",
  "1460+",
  "unknown",
];

interface RawCount {
  n: number;
  launched: number;
}

function categoryKey(category: string | null): string {
  return category ?? NONE_CATEGORY_KEY;
}

function cellKey(catKey: string, band: AgeBand): string {
  return `${catKey}|${band}`;
}

function round6(x: number): number {
  const v = Math.round(x * 1_000_000) / 1_000_000;
  return v === 0 ? 0 : v;
}

function median(xs: readonly number[]): number {
  if (xs.length === 0) {
    throw new Error("median requires a non-empty array");
  }
  const sorted = xs.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function averageRanks(values: readonly number[]): number[] {
  const n = values.length;
  const items = values.map((value, index) => ({ value, index }));
  items.sort((a, b) => (a.value !== b.value ? a.value - b.value : a.index - b.index));

  const ranks = new Array<number>(n);
  let i = 0;
  while (i < n) {
    let j = i + 1;
    while (j < n && items[j].value === items[i].value) {
      j++;
    }
    const avgRank = (i + 1 + j) / 2;
    for (let k = i; k < j; k++) {
      ranks[items[k].index] = avgRank;
    }
    i = j;
  }
  return ranks;
}

function pearsonCorrelation(xs: readonly number[], ys: readonly number[]): number {
  const n = xs.length;
  if (n !== ys.length || n === 0) {
    return 0;
  }
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  const denom = Math.sqrt(sxx * syy);
  if (denom === 0) {
    return 0;
  }
  const r = sxy / denom;
  return Math.max(-1, Math.min(1, r));
}

function spearmanCorrelation(xs: readonly number[], ys: readonly number[]): number {
  if (xs.length < 2 || ys.length !== xs.length) {
    return 0;
  }
  return pearsonCorrelation(averageRanks(xs), averageRanks(ys));
}

function addCount(map: Map<string, RawCount>, key: string, launched: number): void {
  const existing = map.get(key);
  if (existing === undefined) {
    map.set(key, { n: 1, launched });
  } else {
    existing.n += 1;
    existing.launched += launched;
  }
}

function smoothedRate(launched: number, n: number, prior: number, priorRate: number): number {
  return (launched + prior * priorRate) / (n + prior);
}

function splitFold<T>(items: readonly T[], fold: number, folds: number): { train: T[]; val: T[] } {
  const train: T[] = [];
  const val: T[] = [];
  for (let i = 0; i < items.length; i++) {
    if (i % folds === fold) {
      val.push(items[i]);
    } else {
      train.push(items[i]);
    }
  }
  return { train, val };
}

/**
 * Bucket a protocol's UTC age in days into a cohort age band.
 */
export function ageBand(ageDaysValue: number | null): AgeBand {
  if (ageDaysValue === null || !Number.isFinite(ageDaysValue) || ageDaysValue < 0) {
    return "unknown";
  }
  if (ageDaysValue < 180) {
    return "0-179";
  }
  if (ageDaysValue < 365) {
    return "180-364";
  }
  if (ageDaysValue < 730) {
    return "365-729";
  }
  if (ageDaysValue < 1460) {
    return "730-1459";
  }
  return "1460+";
}

/**
 * Fit the hierarchical empirical Bayes recorded-token model across all protocols in a snapshot.
 */
export function buildLaunchOdds(snapshot: Snapshot): LaunchOddsModel {
  const catCounts = new Map<string, RawCount>();
  const ageCounts = new Map<string, RawCount>();
  const cellCounts = new Map<string, RawCount>();

  let totalLaunched = 0;
  for (const p of snapshot.protocols) {
    const launched = isRecordedToken(p) ? 1 : 0;
    totalLaunched += launched;

    const catKey = categoryKey(p.category);
    const band = ageBand(ageDays(snapshot.as_of, p.listed_at));
    const cKey = cellKey(catKey, band);

    addCount(catCounts, catKey, launched);
    addCount(ageCounts, band, launched);
    addCount(cellCounts, cKey, launched);
  }

  const totalN = snapshot.protocols.length;
  const globalRate = totalN > 0 ? totalLaunched / totalN : 0;

  const byCategory: Record<string, CohortStats> = {};
  for (const key of Array.from(catCounts.keys()).sort(compareSlug)) {
    const count = catCounts.get(key)!;
    byCategory[key] = {
      n: count.n,
      launched: count.launched,
      rate: smoothedRate(count.launched, count.n, COHORT_PRIORS.category, globalRate),
    };
  }

  const byAgeBand: Record<string, CohortStats> = {};
  for (const band of AGE_BAND_ORDER) {
    const count = ageCounts.get(band);
    if (count !== undefined) {
      byAgeBand[band] = {
        n: count.n,
        launched: count.launched,
        rate: smoothedRate(count.launched, count.n, COHORT_PRIORS.age, globalRate),
      };
    }
  }

  const byCell: Record<string, { n: number; launched: number }> = {};
  for (const key of Array.from(cellCounts.keys()).sort(compareSlug)) {
    const count = cellCounts.get(key)!;
    byCell[key] = {
      n: count.n,
      launched: count.launched,
    };
  }

  return {
    total_n: totalN,
    total_launched: totalLaunched,
    global_rate: globalRate,
    by_category: byCategory,
    by_age_band: byAgeBand,
    by_cell: byCell,
  };
}

/**
 * Compute empirical Bayes recorded-token odds and cohort stats for one protocol.
 */
export function launchOddsFor(
  model: LaunchOddsModel,
  p: SnapshotProtocol,
  snapshot: Snapshot,
): { odds: number; cohort: LaunchCohort } {
  const band = ageBand(ageDays(snapshot.as_of, p.listed_at));
  const catKey = categoryKey(p.category);
  const cKey = cellKey(catKey, band);

  const catEntry: CohortStats = Object.hasOwn(model.by_category, catKey)
    ? model.by_category[catKey]
    : { n: 0, launched: 0, rate: model.global_rate };

  const ageEntry: CohortStats = Object.hasOwn(model.by_age_band, band)
    ? model.by_age_band[band]
    : { n: 0, launched: 0, rate: model.global_rate };

  const cellEntry: RawCount = Object.hasOwn(model.by_cell, cKey)
    ? model.by_cell[cKey]
    : { n: 0, launched: 0 };

  const pCell =
    (cellEntry.launched +
      COHORT_PRIORS.cell_category * catEntry.rate +
      COHORT_PRIORS.cell_age * ageEntry.rate) /
    (cellEntry.n + COHORT_PRIORS.cell_total);

  return {
    odds: round6(pCell),
    cohort: {
      age_band: band,
      category_n: catEntry.n,
      category_launched: catEntry.launched,
      age_n: ageEntry.n,
      age_launched: ageEntry.launched,
      cell_n: cellEntry.n,
      cell_launched: cellEntry.launched,
      category_rate: round6(catEntry.rate),
      age_rate: round6(ageEntry.rate),
    },
  };
}

/**
 * Evaluate 5-fold cross-validation diagnostics for both valuation and launch-odds models.
 */
export function computeDiagnostics(snapshot: Snapshot, fitted: FittedModel): Diagnostics {
  let excludedNonpositiveMcapN = 0;
  const calibrationProtocols: SnapshotProtocol[] = [];

  for (const p of snapshot.protocols) {
    if (p.mcap_usd !== null && p.mcap_usd <= 0) {
      excludedNonpositiveMcapN += 1;
    }
    if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0) {
      calibrationProtocols.push(p);
    }
  }

  calibrationProtocols.sort((a, b) => compareSlug(a.slug, b.slug));

  const predictedValues: number[] = [];
  const actualValues: number[] = [];
  const absLogErrors: number[] = [];
  const absPctErrors: number[] = [];
  let withinFactor3Count = 0;

  for (let fold = 0; fold < CV_FOLDS; fold++) {
    const { train: trainProtocols, val: valProtocols } = splitFold(
      calibrationProtocols,
      fold,
      CV_FOLDS,
    );
    if (valProtocols.length === 0 || trainProtocols.length === 0) {
      continue;
    }

    const trainSnapshot: Snapshot = { ...snapshot, protocols: trainProtocols };
    const trainFitted = fitModel(trainSnapshot);

    for (const row of valProtocols) {
      const predicted = scoreProtocol(row, trainSnapshot, trainFitted).implied_value_usd;
      const actual = row.mcap_usd!;
      predictedValues.push(predicted);
      actualValues.push(actual);
      absLogErrors.push(Math.abs(Math.log(predicted) - Math.log(actual)));
      absPctErrors.push(Math.abs(predicted - actual) / actual);
      if (predicted / 3 <= actual && actual <= predicted * 3) {
        withinFactor3Count += 1;
      }
    }
  }

  const valN = predictedValues.length;
  const valuationCv =
    valN === 0
      ? {
          n: 0,
          median_abs_log_error: 0,
          median_abs_pct_error: 0,
          spearman: 0,
          within_factor_3_rate: 0,
        }
      : {
          n: valN,
          median_abs_log_error: round6(median(absLogErrors)),
          median_abs_pct_error: round6(median(absPctErrors)),
          spearman: round6(spearmanCorrelation(predictedValues, actualValues)),
          within_factor_3_rate: round6(withinFactor3Count / valN),
        };

  const allProtocolsSorted = snapshot.protocols.slice().sort((a, b) => compareSlug(a.slug, b.slug));
  let brierSum = 0;
  let baselineBrierSum = 0;
  let launchCount = 0;

  for (let fold = 0; fold < CV_FOLDS; fold++) {
    const { train: trainProtocols, val: valProtocols } = splitFold(
      allProtocolsSorted,
      fold,
      CV_FOLDS,
    );
    if (valProtocols.length === 0 || trainProtocols.length === 0) {
      continue;
    }

    const trainSnapshot: Snapshot = { ...snapshot, protocols: trainProtocols };
    const trainModel = buildLaunchOdds(trainSnapshot);
    const pGlobalTrain = trainModel.global_rate;

    for (const row of valProtocols) {
      const q = launchOddsFor(trainModel, row, trainSnapshot).odds;
      const y = isRecordedToken(row) ? 1 : 0;
      const diff = q - y;
      const baseDiff = pGlobalTrain - y;
      brierSum += diff * diff;
      baselineBrierSum += baseDiff * baseDiff;
      launchCount += 1;
    }
  }

  const launchOddsCv = {
    n: launchCount,
    brier: launchCount > 0 ? round6(brierSum / launchCount) : 0,
    baseline_brier: launchCount > 0 ? round6(baselineBrierSum / launchCount) : 0,
  };

  return {
    calibration_n: fitted.calibration_n,
    fit_n: fitted.fit_n,
    excluded_nonpositive_mcap_n: excludedNonpositiveMcapN,
    valuation_cv: valuationCv,
    launch_odds_cv: launchOddsCv,
  };
}
