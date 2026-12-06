/**
 * Board assembly, radar payload construction, and self-validation for token-radar-01.
 * Pure erasable TypeScript with zero external dependencies (Node 22+).
 */

import { ageDays, candidateProtocols, compareSlug, isRecordedToken } from "./data.ts";
import { MODEL, MODEL_VERSION, fitModel, scoreProtocol } from "./model.ts";
import { buildLaunchOdds, computeDiagnostics, launchOddsFor } from "./cohorts.ts";
import { buildFarmPlan } from "./farm.ts";
import type { Snapshot, SnapshotProtocol } from "./data.ts";
import type { FittedModel, ModelBreakdown, ModelConstants } from "./model.ts";
import type { Diagnostics, LaunchCohort } from "./cohorts.ts";

/**
 * Pre-token candidate row in the ranked valuation and farming board.
 */
export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: null;
  listed_at: string | null;
  gecko_id: null;
  symbol: null;
  token_status: string;
  watchlist: boolean;
  age_days: number | null;
  model: ModelBreakdown;
  launch_odds: number;
  launch_cohort: LaunchCohort;
  farm_capital_usd: number;
  farm_cash_cost_usd: number;
  farm_time_cost_usd: number;
  farm_capital_charge_usd: number;
  farm_total_cost_usd: number;
  farm_active_minutes: number;
  farm_hold_days: number;
  farm_scenario_value_usd: number;
  farm_efficiency: number;
  farm_verdict: string;
}

/**
 * Recorded-token benchmark row ordered by market cap, TVL, and slug.
 */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
}

/**
 * Complete serialized radar payload combining model metadata, diagnostics, board, and live rows.
 */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: "radar-2";
  model: ModelConstants;
  fitted: FittedModel;
  diagnostics: Diagnostics;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  recorded_token_size: number;
  rows: BoardRow[];
  live: LiveRow[];
}

const PRE_TOKEN_RECORD_STATUS = "pre-token-record";
const REQUIRED_FARM_STEPS = 7;
const MIN_FARM_STEP_LEN = 20;
const MAX_FARM_STEP_LEN = 600;

function round2(x: number): number {
  const v = Math.round(x * 100) / 100;
  return v === 0 ? 0 : v;
}

function round6(x: number): number {
  const v = Math.round(x * 1_000_000) / 1_000_000;
  return v === 0 ? 0 : v;
}

function roundFittedModel(fitted: FittedModel): FittedModel {
  const categoryMultiples: Record<string, number> = {};
  for (const key of Object.keys(fitted.category_multiples).sort(compareSlug)) {
    categoryMultiples[key] = round6(fitted.category_multiples[key]);
  }
  return {
    calibration_n: fitted.calibration_n,
    fit_n: fitted.fit_n,
    intercept_a: round6(fitted.intercept_a),
    slope_b: round6(fitted.slope_b),
    residual_median: round6(fitted.residual_median),
    residual_sigma: round6(fitted.residual_sigma),
    global_ratio_median: round6(fitted.global_ratio_median),
    ratio_q05: round6(fitted.ratio_q05),
    ratio_q95: round6(fitted.ratio_q95),
    category_multiples: categoryMultiples,
  };
}

function compareLiveRows(a: LiveRow, b: LiveRow): number {
  if (a.mcap_usd !== b.mcap_usd) {
    if (a.mcap_usd === null) {
      return 1;
    }
    if (b.mcap_usd === null) {
      return -1;
    }
    return b.mcap_usd - a.mcap_usd;
  }
  if (a.tvl_usd !== b.tvl_usd) {
    return b.tvl_usd - a.tvl_usd;
  }
  return compareSlug(a.slug, b.slug);
}

function buildLiveRows(snapshot: Snapshot): LiveRow[] {
  const live: LiveRow[] = [];
  for (const p of snapshot.protocols) {
    if (!isRecordedToken(p)) {
      continue;
    }
    live.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains.slice(),
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      age_days: ageDays(snapshot.as_of, p.listed_at),
    });
  }
  live.sort(compareLiveRows);
  return live;
}

interface ScoredCandidate {
  protocol: SnapshotProtocol;
  age: number | null;
  impliedValueUsd: number;
  model: ModelBreakdown;
  odds: number;
  cohort: LaunchCohort;
  farm: ReturnType<typeof buildFarmPlan>;
}

function toBoardRow(item: ScoredCandidate, rank: number, watchlist: boolean): BoardRow {
  const p = item.protocol;
  return {
    slug: p.slug,
    name: p.name,
    rank,
    implied_value_usd: item.impliedValueUsd,
    farm_steps: item.farm.steps,
    category: p.category,
    chains: p.chains.slice(),
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: null,
    listed_at: p.listed_at,
    gecko_id: null,
    symbol: null,
    token_status: PRE_TOKEN_RECORD_STATUS,
    watchlist,
    age_days: item.age,
    model: item.model,
    launch_odds: item.odds,
    launch_cohort: item.cohort,
    farm_capital_usd: item.farm.capital_usd,
    farm_cash_cost_usd: item.farm.cash_cost_usd,
    farm_time_cost_usd: item.farm.time_cost_usd,
    farm_capital_charge_usd: item.farm.capital_charge_usd,
    farm_total_cost_usd: item.farm.total_cost_usd,
    farm_active_minutes: item.farm.active_minutes,
    farm_hold_days: item.farm.hold_days,
    farm_scenario_value_usd: item.farm.scenario_value_usd,
    farm_efficiency: item.farm.efficiency,
    farm_verdict: item.farm.verdict,
  };
}

function assembleBoard(snapshot: Snapshot, fitted: FittedModel): BoardRow[] {
  const oddsModel = buildLaunchOdds(snapshot);
  const watchlistSet = new Set(snapshot.watchlist);
  const candidates = candidateProtocols(snapshot);

  const scored: ScoredCandidate[] = [];
  for (const p of candidates) {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const score = scoreProtocol(p, snapshot, fitted);
    const { odds, cohort } = launchOddsFor(oddsModel, p, snapshot);
    const farm = buildFarmPlan(p, age, score.implied_value_usd, odds);
    scored.push({
      protocol: p,
      age,
      impliedValueUsd: score.implied_value_usd,
      model: score.model,
      odds,
      cohort,
      farm,
    });
  }

  scored.sort((a, b) => {
    if (a.impliedValueUsd !== b.impliedValueUsd) {
      return b.impliedValueUsd - a.impliedValueUsd;
    }
    return compareSlug(a.protocol.slug, b.protocol.slug);
  });

  return scored.map((item, index) =>
    toBoardRow(item, index + 1, watchlistSet.has(item.protocol.slug)),
  );
}

/**
 * Score, plan, and rank candidate protocols for the pre-token radar board.
 */
export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const fitted = fitModel(snapshot);
  return assembleBoard(snapshot, fitted);
}

/**
 * Build both the ranked board rows and the full serialized radar payload.
 */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const fitted = fitModel(snapshot);
  const board = assembleBoard(snapshot, fitted);
  const diagnostics = computeDiagnostics(snapshot, fitted);
  const live = buildLiveRows(snapshot);

  let watchlistSize = 0;
  for (const row of board) {
    if (row.watchlist) {
      watchlistSize += 1;
    }
  }
  const boardSize = board.length;
  const earlySize = boardSize - watchlistSize;
  const recordedTokenSize = live.length;

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model: MODEL,
    fitted: roundFittedModel(fitted),
    diagnostics,
    watchlist_size: watchlistSize,
    board_size: boardSize,
    early_size: earlySize,
    recorded_token_size: recordedTokenSize,
    rows: board,
    live,
  };

  return { board, radar };
}

function findRankAndMonotonicIssue(board: readonly BoardRow[]): string | null {
  const n = board.length;
  const seenRanks = new Set<number>();
  for (const row of board) {
    if (!Number.isInteger(row.rank) || row.rank < 1 || row.rank > n) {
      return `invalid rank ${String(row.rank)} for "${row.slug}"`;
    }
    if (seenRanks.has(row.rank)) {
      return `duplicate rank ${row.rank}`;
    }
    seenRanks.add(row.rank);
  }

  const byRank = board.slice().sort((a, b) => a.rank - b.rank);
  if (byRank.length <= 1) {
    return null;
  }

  let allSame = true;
  for (let i = 1; i < byRank.length; i++) {
    const prev = byRank[i - 1];
    const curr = byRank[i];
    // Negated <= also catches NaN values in implied_value_usd.
    if (!(curr.implied_value_usd <= prev.implied_value_usd)) {
      return `implied_value_usd increases from rank ${prev.rank} (${prev.implied_value_usd}) to rank ${curr.rank} (${curr.implied_value_usd})`;
    }
    if (curr.implied_value_usd !== byRank[0].implied_value_usd) {
      allSame = false;
    }
  }
  return allSame ? "all rows share the exact same implied_value_usd" : null;
}

function findFarmStepsIssue(row: BoardRow): string | null {
  if (!Array.isArray(row.farm_steps) || row.farm_steps.length !== REQUIRED_FARM_STEPS) {
    return `farm_steps count invalid for "${row.slug}"`;
  }
  for (let i = 0; i < row.farm_steps.length; i++) {
    const step = row.farm_steps[i];
    if (typeof step !== "string") {
      return `farm_steps[${i}] is not a string for "${row.slug}"`;
    }
    const len = step.trim().length;
    if (len < MIN_FARM_STEP_LEN || len > MAX_FARM_STEP_LEN) {
      return `farm_steps[${i}] length ${len} out of range for "${row.slug}"`;
    }
  }
  return null;
}

function findFarmCostIssue(row: BoardRow): string | null {
  if (
    !Number.isFinite(row.farm_cash_cost_usd) ||
    !Number.isFinite(row.farm_time_cost_usd) ||
    !Number.isFinite(row.farm_capital_charge_usd) ||
    !Number.isFinite(row.farm_total_cost_usd)
  ) {
    return `non-finite farm cost field for "${row.slug}"`;
  }
  const expectedTotal = round2(
    row.farm_cash_cost_usd + row.farm_time_cost_usd + row.farm_capital_charge_usd,
  );
  if (row.farm_total_cost_usd !== expectedTotal) {
    return `farm_total_cost_usd mismatch for "${row.slug}": ${row.farm_total_cost_usd} !== ${expectedTotal}`;
  }
  return null;
}

/**
 * Validate board invariants against the input snapshot, returning the first failure or null.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const expectedCandidates = candidateProtocols(snapshot);
  if (board.length !== expectedCandidates.length) {
    return `board length ${board.length} does not match candidate count ${expectedCandidates.length}`;
  }

  const protocolSlugs = new Set(snapshot.protocols.map((p) => p.slug));
  const boardSlugs = new Set<string>();
  for (const row of board) {
    if (!protocolSlugs.has(row.slug)) {
      return `unknown protocol slug "${row.slug}"`;
    }
    if (boardSlugs.has(row.slug)) {
      return `duplicate board slug "${row.slug}"`;
    }
    boardSlugs.add(row.slug);
  }

  for (const slug of snapshot.watchlist) {
    if (!boardSlugs.has(slug)) {
      return `missing watchlist slug "${slug}"`;
    }
  }

  const rankIssue = findRankAndMonotonicIssue(board);
  if (rankIssue !== null) {
    return rankIssue;
  }

  for (const row of board) {
    if (
      !Number.isInteger(row.implied_value_usd) ||
      row.implied_value_usd < MODEL.value_min ||
      row.implied_value_usd > MODEL.value_max
    ) {
      return `implied_value_usd out of range for "${row.slug}": ${String(row.implied_value_usd)}`;
    }
  }

  for (const row of board) {
    const stepIssue = findFarmStepsIssue(row);
    if (stepIssue !== null) {
      return stepIssue;
    }
  }

  for (const row of board) {
    if (!Number.isFinite(row.launch_odds) || row.launch_odds < 0 || row.launch_odds > 1) {
      return `invalid launch_odds for "${row.slug}": ${String(row.launch_odds)}`;
    }
  }

  for (const row of board) {
    const costIssue = findFarmCostIssue(row);
    if (costIssue !== null) {
      return costIssue;
    }
  }

  return null;
}

/**
 * Serialize a RadarData payload into a deterministic single-line script assignment.
 */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
