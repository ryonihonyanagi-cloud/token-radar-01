/**
 * Farm plan generation and cost/efficiency evaluation for token-radar-01.
 * Pure erasable TypeScript with zero external dependencies (Node 22+).
 */

import type { SnapshotProtocol } from "./data.ts";

/**
 * Suitability verdict derived from scenario efficiency.
 */
export type FarmVerdict = "WORTH IT" | "MARGINAL" | "SKIP";

/**
 * Generated 7-step farming plan with cost, duration, and efficiency metrics.
 */
export interface FarmPlan {
  steps: string[];
  capital_usd: number;
  cash_cost_usd: number;
  time_cost_usd: number;
  capital_charge_usd: number;
  total_cost_usd: number;
  active_minutes: number;
  hold_days: number;
  scenario_value_usd: number;
  efficiency: number;
  verdict: FarmVerdict;
}

interface ActionPair {
  readonly primary: string;
  readonly secondary: string;
}

interface CategoryRule {
  readonly exact: readonly string[];
  readonly keywords: readonly string[];
  readonly actions: ActionPair;
}

interface RawStep {
  readonly text: string;
  readonly cost: string;
  readonly time: string;
}

const FALLBACK_CHAIN = "the first chain listed for the protocol";
const MAX_STEP_LENGTH = 600;

const CATEGORY_RULES: readonly CategoryRule[] = [
  {
    exact: [
      "Lending",
      "CDP",
      "CDP Manager",
      "Collateral Markets",
      "Uncollateralized Lending",
    ],
    keywords: ["lend", "cdp", "collateral"],
    actions: {
      primary: "Supply USDC to {name} on {chain} and maintain the position",
      secondary:
        "Borrow a small amount against the position and repay it in the same session to leave a repayment record",
    },
  },
  {
    exact: ["Dexs", "Liquidity Manager"],
    keywords: ["dex"],
    actions: {
      primary: "Add balanced liquidity to a core pool on {name} via {chain}",
      secondary:
        "Make one small swap and return the proceeds to the LP position",
    },
  },
  {
    exact: [
      "Yield",
      "Yield Aggregator",
      "Farm",
      "Leveraged Farming",
      "Basis Trading",
      "CeDeFi",
    ],
    keywords: [],
    actions: {
      primary: "Deposit into the core vault or strategy on {name} on {chain}",
      secondary:
        "Re-deposit a small amount of yield or fresh funds into the same strategy",
    },
  },
  {
    exact: ["Derivatives", "Interest Rate Derivatives"],
    keywords: ["derivative"],
    actions: {
      primary:
        "Post USDC margin on {name} on {chain} and open one small hedged position",
      secondary:
        "Rebalance the position slightly and keep the margin balance in place",
    },
  },
  {
    exact: ["Risk Curators", "Onchain Capital Allocator"],
    keywords: ["curator", "allocator"],
    actions: {
      primary: "Allocate to a listed vault on {name} on {chain}",
      secondary:
        "Allocate a small amount to a second listed vault, or add to the first vault",
    },
  },
  {
    exact: ["Bridge", "Canonical Bridge", "Cross Chain Bridge"],
    keywords: ["bridge"],
    actions: {
      primary:
        "Bridge funds to {chain} and use them in the destination app of {name}",
      secondary:
        "Bridge a small amount back or via a second route to leave a round-trip record",
    },
  },
  {
    exact: [
      "Liquid Staking",
      "Liquid Restaking",
      "Restaking",
      "Staking Pool",
      "Restaked BTC",
    ],
    keywords: ["staking", "restak"],
    actions: {
      primary:
        "Stake the chain staking asset through {name} on {chain} and keep the receipt token",
      secondary: "Re-stake rewards or a small additional amount",
    },
  },
  {
    exact: ["RWA"],
    keywords: [],
    actions: {
      primary:
        "Check the eligibility terms of {name} and, where the app exposes it, mint or deposit into the target asset",
      secondary: "Add a small amount and refresh the holding record",
    },
  },
  {
    exact: ["Prediction Market"],
    keywords: [],
    actions: {
      primary: "Fund an account on {name} and take one market position",
      secondary: "Take one small non-opposing position in a second market",
    },
  },
  {
    exact: ["Dual-Token Stablecoin", "Stablecoin Wrapper"],
    keywords: ["stable"],
    actions: {
      primary: "Mint or deposit the stable asset on {name} on {chain}",
      secondary: "Add a small amount and keep the balance in place",
    },
  },
  {
    exact: ["Insurance"],
    keywords: [],
    actions: {
      primary: "Buy cover on {name} and keep the policy active",
      secondary: "Extend or renew the cover once",
    },
  },
  {
    exact: ["Chain"],
    keywords: [],
    actions: {
      primary:
        "Bridge to {chain} and make one transaction in a core app there via {name}",
      secondary:
        "On a later day, make one small transfer or swap on {chain}",
    },
  },
  {
    exact: ["Payments", "Crypto Card Issuer"],
    keywords: [],
    actions: {
      primary:
        "Activate the payment profile {name} offers, where the app exposes it, and make one small payment",
      secondary: "Make one more small payment",
    },
  },
  {
    exact: ["Governance Incentives"],
    keywords: [],
    actions: {
      primary:
        "Where {name} publishes a voting or delegation flow, create that record with the farming wallet",
      secondary: "Join the next voting round with the same wallet",
    },
  },
  {
    exact: ["Indexes"],
    keywords: [],
    actions: {
      primary: "Mint an index position on {name} on {chain}",
      secondary: "Add a small amount and keep the composition weights",
    },
  },
  {
    exact: ["OTC Marketplace"],
    keywords: [],
    actions: {
      primary:
        "Create one small order on {name} and record it through completion or cancellation",
      secondary: "Create one small order in a second asset",
    },
  },
];

const DEFAULT_ACTIONS: ActionPair = {
  primary:
    "Deposit USDC into the core product of {name} on {chain} and hold the position",
  secondary: "Add a small amount and keep the same position",
};

const EXACT_CATEGORY_ACTIONS: ReadonlyMap<string, ActionPair> = new Map(
  CATEGORY_RULES.flatMap((rule) =>
    rule.exact.map((category) => [category, rule.actions] as const),
  ),
);

function round2(x: number): number {
  const rounded = Math.round(x * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

function round6(x: number): number {
  const rounded = Math.round(x * 1_000_000) / 1_000_000;
  return rounded === 0 ? 0 : rounded;
}

function deriveCapitalUsd(tvlUsd: number): number {
  if (tvlUsd >= 5_000_000_000) {
    return 250;
  }
  if (tvlUsd >= 1_000_000_000) {
    return 150;
  }
  if (tvlUsd >= 100_000_000) {
    return 100;
  }
  return 50;
}

function deriveHoldDays(ageDaysValue: number | null): number {
  if (ageDaysValue === null) {
    return 30;
  }
  if (ageDaysValue < 180) {
    return 60;
  }
  if (ageDaysValue < 365) {
    return 45;
  }
  return 30;
}

function resolveMainChain(chains: readonly string[]): string {
  if (chains.length > 0 && chains[0].trim().length > 0) {
    return chains[0];
  }
  return FALLBACK_CHAIN;
}

function resolveCategoryActions(category: string | null): ActionPair {
  if (category === null) {
    return DEFAULT_ACTIONS;
  }

  const exactMatch = EXACT_CATEGORY_ACTIONS.get(category);
  if (exactMatch !== undefined) {
    return exactMatch;
  }

  const lower = category.toLowerCase();
  for (const rule of CATEGORY_RULES) {
    for (const kw of rule.keywords) {
      if (lower.includes(kw)) {
        return rule.actions;
      }
    }
  }

  return DEFAULT_ACTIONS;
}

function fillPlaceholders(
  template: string,
  name: string,
  mainChain: string,
): string {
  return template.replace(/\{(name|chain)\}/g, (_, key: string) =>
    key === "name" ? name : mainChain,
  );
}

function formatStep(step: RawStep): string {
  const suffix = ` Cost: ${step.cost}. Time: ${step.time}.`;
  const full = `${step.text}${suffix}`.trim();
  if (full.length <= MAX_STEP_LENGTH) {
    return full;
  }

  const maxTextLen = MAX_STEP_LENGTH - suffix.length;
  if (maxTextLen > 3) {
    const shortenedText = `${step.text.slice(0, maxTextLen - 3).trimEnd()}...`;
    return `${shortenedText}${suffix}`.trim();
  }

  return full.slice(0, MAX_STEP_LENGTH).trim();
}

function classifyVerdict(efficiency: number): FarmVerdict {
  if (efficiency >= 3) {
    return "WORTH IT";
  }
  if (efficiency >= 1) {
    return "MARGINAL";
  }
  return "SKIP";
}

function buildRawSteps(
  name: string,
  primaryAction: string,
  secondaryAction: string,
  capitalUsd: number,
  mainGas: number,
  weeks: number,
  holdDays: number,
): RawStep[] {
  return [
    {
      text: `Create a dedicated wallet for farming ${name} and back up the seed phrase offline; never reuse a main wallet for farming`,
      cost: "$3 setup gas allowance",
      time: "5 minutes",
    },
    {
      text: primaryAction,
      cost: `$${capitalUsd} of capital plus $${mainGas} gas allowance`,
      time: "15 minutes",
    },
    {
      text: secondaryAction,
      cost: "$3 gas allowance",
      time: "15 minutes",
    },
    {
      text: `Repeat one qualifying action on ${name} once a week`,
      cost: `$2 per week, $${2 * weeks} total over ${weeks} weeks`,
      time: `10 minutes per week, ${10 * weeks} minutes total`,
    },
    {
      text: `Hold the ${name} position untouched for the full holding period`,
      cost: `$${capitalUsd} of capital remains committed; $0 added fees`,
      time: `${holdDays} days`,
    },
    {
      text: `Check whether the official ${name} app shows a points or rewards balance and record the result; if nothing is shown, record none; never follow a third-party claim link`,
      cost: "$0 to check; never pay a third-party claim fee",
      time: "10 minutes",
    },
    {
      text: `Unwind the ${name} position and record the wallet, dates, and every transaction in a farm log`,
      cost: "$4 unwind gas allowance",
      time: "15 minutes",
    },
  ];
}

/**
 * Build a 7-step farming plan and cost/efficiency evaluation for a protocol.
 */
export function buildFarmPlan(
  p: SnapshotProtocol,
  ageDaysValue: number | null,
  impliedValueUsd: number,
  launchOdds: number,
): FarmPlan {
  const capital_usd = deriveCapitalUsd(p.tvl_usd);
  const hold_days = deriveHoldDays(ageDaysValue);
  const weeks = Math.ceil(hold_days / 7);
  const main_gas = capital_usd >= 150 ? 8 : 4;
  const mainChain = resolveMainChain(p.chains);

  const actionTemplates = resolveCategoryActions(p.category);
  const primaryAction = fillPlaceholders(
    actionTemplates.primary,
    p.name,
    mainChain,
  );
  const secondaryAction = fillPlaceholders(
    actionTemplates.secondary,
    p.name,
    mainChain,
  );

  const steps = buildRawSteps(
    p.name,
    primaryAction,
    secondaryAction,
    capital_usd,
    main_gas,
    weeks,
    hold_days,
  ).map(formatStep);

  const cash_cost_usd = main_gas + 10 + 2 * weeks;
  const active_minutes = 60 + 10 * weeks;
  const time_cost_usd = round2((active_minutes / 60) * 10);
  const capital_charge_usd = round2(0.02 * capital_usd);
  const total_cost_usd = round2(
    cash_cost_usd + time_cost_usd + capital_charge_usd,
  );
  const scenario_value_usd = round2(impliedValueUsd * launchOdds * 0.001);
  const efficiency = round6(scenario_value_usd / total_cost_usd);
  const verdict = classifyVerdict(efficiency);

  return {
    steps,
    capital_usd,
    cash_cost_usd,
    time_cost_usd,
    capital_charge_usd,
    total_cost_usd,
    active_minutes,
    hold_days,
    scenario_value_usd,
    efficiency,
    verdict,
  };
}
