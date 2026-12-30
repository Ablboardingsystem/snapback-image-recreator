export type StandardPricingType = "Rental" | "Electric" | "Water" | "Garbage Disposal";
export type PricingType = StandardPricingType | (string & {});

export type PricingAdjustmentStatus = "active" | "archived";

export interface PricingAdjustmentRecord {
  id: string;
  pricing_type: PricingType;
  unit: string;
  amount: number;
  effectivity_date: string; // YYYY-MM-DD
  coverage_month: string;
  status: PricingAdjustmentStatus;
  notes?: string;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface AppliedRatesSnapshot {
  rental: number;
  electric: number;
  water: number;
  garbageDisposal: number;
  customRates?: Record<string, number> | undefined;
  resolvedForDate?: string | undefined;
  lockedAt?: string | undefined;
}

export const DEFAULT_PRICING_UNITS: Record<StandardPricingType, string> = {
  Rental: "Per Month",
  Electric: "Per kWh",
  Water: "Per Head",
  "Garbage Disposal": "Per Head",
};

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function normalizeType(value: string): string {
  return value.trim().toLowerCase();
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

/**
 * Formats an ISO date (YYYY-MM-DD) into Coverage Month label matching the workbook, e.g. "Nov '26".
 */
export function formatCoverageMonth(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(isoDate);
  if (!match) return isoDate || "—";
  const year2 = (match[1] ?? "").slice(2);
  const monthIdx = Number(match[2] ?? "1") - 1;
  const monthName = SHORT_MONTHS[monthIdx] ?? match[2] ?? "";
  return `${monthName} '${year2}`;
}

/**
 * Resolves the latest active pricing adjustment for `pricingType` whose `effectivity_date <= effectiveTargetDate`.
 * Falls back to `fallbackAmount` if no matching adjustment exists.
 */
export function resolveEffectiveRate(params: {
  adjustments: PricingAdjustmentRecord[];
  pricingType: PricingType;
  effectiveTargetDate: string;
  fallbackAmount?: number;
}): {
  amount: number;
  unit: string;
  adjustment: PricingAdjustmentRecord | null;
} {
  const targetType = normalizeType(params.pricingType);
  const matching = params.adjustments
    .filter(
      (adj) =>
        adj.status === "active" &&
        normalizeType(adj.pricing_type) === targetType &&
        adj.effectivity_date <= params.effectiveTargetDate,
    )
    .sort((a, b) => {
      const dateCmp = b.effectivity_date.localeCompare(a.effectivity_date);
      if (dateCmp !== 0) return dateCmp;
      return (b.created_at ?? "").localeCompare(a.created_at ?? "");
    });

  const winner = matching[0] ?? null;
  if (winner) {
    return {
      amount: Number(winner.amount),
      unit: winner.unit,
      adjustment: winner,
    };
  }

  const defaultUnit =
    DEFAULT_PRICING_UNITS[params.pricingType as StandardPricingType] ?? "Per Unit";
  return {
    amount: Number(params.fallbackAmount ?? 0),
    unit: defaultUnit,
    adjustment: null,
  };
}

/**
 * Resolves all standard rates for a billing period's effective pricing date.
 * If `existingFinalizedSnapshot` is provided (closed/finalized bill), returns the
 * preserved snapshot unchanged so historical bills are NEVER altered by future pricing.
 */
export function resolveEffectiveRatesSnapshot(params: {
  adjustments: PricingAdjustmentRecord[];
  effectiveTargetDate: string;
  fallbackRates?: Partial<AppliedRatesSnapshot>;
  existingFinalizedSnapshot?: AppliedRatesSnapshot | null;
}): AppliedRatesSnapshot {
  if (params.existingFinalizedSnapshot) {
    return {
      rental: Number(params.existingFinalizedSnapshot.rental ?? 0),
      electric: Number(params.existingFinalizedSnapshot.electric ?? 0),
      water: Number(params.existingFinalizedSnapshot.water ?? 0),
      garbageDisposal: Number(params.existingFinalizedSnapshot.garbageDisposal ?? 0),
      customRates: params.existingFinalizedSnapshot.customRates,
      resolvedForDate: params.existingFinalizedSnapshot.resolvedForDate,
      lockedAt: params.existingFinalizedSnapshot.lockedAt,
    };
  }

  const rental = resolveEffectiveRate({
    adjustments: params.adjustments,
    pricingType: "Rental",
    effectiveTargetDate: params.effectiveTargetDate,
    fallbackAmount: params.fallbackRates?.rental ?? 0,
  });
  const electric = resolveEffectiveRate({
    adjustments: params.adjustments,
    pricingType: "Electric",
    effectiveTargetDate: params.effectiveTargetDate,
    fallbackAmount: params.fallbackRates?.electric ?? 0,
  });
  const water = resolveEffectiveRate({
    adjustments: params.adjustments,
    pricingType: "Water",
    effectiveTargetDate: params.effectiveTargetDate,
    fallbackAmount: params.fallbackRates?.water ?? 0,
  });
  const garbageDisposal = resolveEffectiveRate({
    adjustments: params.adjustments,
    pricingType: "Garbage Disposal",
    effectiveTargetDate: params.effectiveTargetDate,
    fallbackAmount: params.fallbackRates?.garbageDisposal ?? 0,
  });

  return {
    rental: round2(rental.amount),
    electric: electric.amount,
    water: round2(water.amount),
    garbageDisposal: round2(garbageDisposal.amount),
    resolvedForDate: params.effectiveTargetDate,
  };
}

/**
 * Checks whether a candidate active pricing adjustment conflicts with an existing active entry
 * having the same pricing type and effectivity date (unless editing that exact record).
 */
export function detectPricingConflict(
  existing: PricingAdjustmentRecord[],
  candidate: { id?: string; pricing_type: string; effectivity_date: string },
): PricingAdjustmentRecord | null {
  const normType = normalizeType(candidate.pricing_type);
  return (
    existing.find(
      (adj) =>
        adj.status === "active" &&
        adj.id !== candidate.id &&
        normalizeType(adj.pricing_type) === normType &&
        adj.effectivity_date === candidate.effectivity_date,
    ) ?? null
  );
}

export interface PricingHistoryEntry {
  id: string;
  pricingType: string;
  unit: string;
  previousRate: number | null;
  newRate: number;
  effectivityDate: string;
  coverageMonth: string;
  createdBy: string | null;
  createdDate: string;
  status: PricingAdjustmentStatus;
}

/**
 * Builds chronological pricing history with previousRate -> newRate per pricing type.
 */
export function buildPricingHistory(adjustments: PricingAdjustmentRecord[]): PricingHistoryEntry[] {
  const sortedAsc = [...adjustments].sort((a, b) => {
    const dateCmp = a.effectivity_date.localeCompare(b.effectivity_date);
    if (dateCmp !== 0) return dateCmp;
    return (a.created_at ?? "").localeCompare(b.created_at ?? "");
  });

  const lastRateByType = new Map<string, number>();
  const history: PricingHistoryEntry[] = [];

  for (const adj of sortedAsc) {
    const key = normalizeType(adj.pricing_type);
    const prev = lastRateByType.has(key) ? lastRateByType.get(key)! : null;
    history.push({
      id: adj.id,
      pricingType: adj.pricing_type,
      unit: adj.unit,
      previousRate: prev,
      newRate: Number(adj.amount),
      effectivityDate: adj.effectivity_date,
      coverageMonth: adj.coverage_month || formatCoverageMonth(adj.effectivity_date),
      createdBy: adj.created_by ?? null,
      createdDate: adj.created_at ?? adj.effectivity_date,
      status: adj.status,
    });
    if (adj.status === "active") {
      lastRateByType.set(key, Number(adj.amount));
    }
  }

  return history.reverse();
}

/**
 * Checks whether an effectivity date falls on or before any finalized billing period's effective date,
 * indicating an explicit authorized correction workflow is required rather than silent recalculation.
 */
export function isEffectivityRetroactiveToFinalizedBills(
  effectivityDate: string,
  finalizedEffectiveDates: string[],
): boolean {
  return finalizedEffectiveDates.some((d) => Boolean(d) && effectivityDate <= d);
}
