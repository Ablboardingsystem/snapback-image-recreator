import { supabase } from "@/integrations/supabase/client";
import { isValidIsoDate } from "@/lib/billing-dates";
import {
  DEFAULT_PRICING_UNITS,
  detectPricingConflict,
  formatCoverageMonth,
  isEffectivityRetroactiveToFinalizedBills,
  type PricingAdjustmentRecord,
  type PricingAdjustmentStatus,
  type StandardPricingType,
} from "@/lib/pricing-adjustments";

export interface SavePricingAdjustmentInput {
  id?: string;
  pricing_type: string;
  unit: string;
  amount: number;
  effectivity_date: string;
  notes?: string;
  status?: PricingAdjustmentStatus;
  allowRetroactiveConfirmation?: boolean;
}

async function assertOwnerAuthorized(): Promise<string> {
  const { data: sessionData, error: sessErr } = await supabase.auth.getSession();
  const userId = sessionData.session?.user.id;
  if (sessErr || !userId) {
    throw new Error("You must be signed in as the owner to manage pricing adjustments.");
  }
  const { data: isOwner, error: roleErr } = await supabase.rpc("has_role", {
    _user_id: userId,
    _role: "owner",
  });
  if (roleErr || !isOwner) {
    throw new Error("Only the boarding house owner can manage pricing adjustments.");
  }
  return userId;
}

export async function fetchPricingAdjustments(): Promise<PricingAdjustmentRecord[]> {
  const db = supabase as unknown as {
    from: (table: string) => ReturnType<typeof supabase.from>;
  };

  const { data, error } = await db
    .from("pricing_adjustments")
    .select(
      "id, pricing_type, unit, amount, effectivity_date, coverage_month, status, notes, created_by, created_at, updated_at",
    )
    .order("effectivity_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) throw error;
  return ((data ?? []) as unknown as PricingAdjustmentRecord[]).map((row) => ({
    ...row,
    amount: Number(row.amount),
  }));
}

export async function fetchFinalizedBillEffectiveDates(): Promise<string[]> {
  const db = supabase as unknown as {
    from: (table: string) => ReturnType<typeof supabase.from>;
  };

  const { data, error } = await db
    .from("billing_records")
    .select("period_start, billing_period, due_date, status")
    .neq("status", "void")
    .neq("status", "draft");

  if (error) throw error;
  return ((data ?? []) as unknown as Array<{
    period_start?: string | null;
    billing_period: string;
    due_date?: string | null;
  }>)
    .map((r) => r.period_start || r.billing_period || r.due_date || "")
    .filter(Boolean);
}

export async function savePricingAdjustment(
  input: SavePricingAdjustmentInput,
): Promise<PricingAdjustmentRecord> {
  const pricingType = input.pricing_type.trim();
  if (!pricingType) {
    throw new Error("Enter a pricing type (e.g. Rental, Electric, Water, Garbage Disposal).");
  }
  if (!isValidIsoDate(input.effectivity_date)) {
    throw new Error("Enter a valid effectivity date (YYYY-MM-DD).");
  }
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error("Amount must be zero or greater.");
  }

  const userId = await assertOwnerAuthorized();
  const existing = await fetchPricingAdjustments();

  const conflict = detectPricingConflict(existing, {
    ...(input.id ? { id: input.id } : {}),
    pricing_type: pricingType,
    effectivity_date: input.effectivity_date,
  });
  if (conflict) {
    throw new Error(
      `An active "${conflict.pricing_type}" adjustment already exists for ${conflict.effectivity_date}. Edit the existing entry instead.`,
    );
  }

  const finalizedDates = await fetchFinalizedBillEffectiveDates();
  const retroactive = isEffectivityRetroactiveToFinalizedBills(
    input.effectivity_date,
    finalizedDates,
  );
  if (retroactive && !input.allowRetroactiveConfirmation) {
    throw new Error(
      "This effectivity date affects or precedes already finalized billing periods. Confirm the retroactive warning to proceed; finalized bills will remain unchanged.",
    );
  }

  const defaultUnit =
    DEFAULT_PRICING_UNITS[pricingType as StandardPricingType] ?? "Per Month";
  const unit = input.unit.trim() || defaultUnit;
  const coverageMonth = formatCoverageMonth(input.effectivity_date);
  const status: PricingAdjustmentStatus = input.status ?? "active";

  const db = supabase as unknown as {
    from: (table: string) => ReturnType<typeof supabase.from>;
  };

  if (input.id) {
    const prev = existing.find((e) => e.id === input.id) ?? null;
    const { data, error } = await db
      .from("pricing_adjustments")
      .update({
        pricing_type: pricingType,
        unit,
        amount,
        effectivity_date: input.effectivity_date,
        coverage_month: coverageMonth,
        status,
        notes: input.notes?.trim() ?? "",
      } as Record<string, unknown> as never)
      .eq("id", input.id)
      .select()
      .single();
    if (error) throw error;

    await supabase.from("audit_logs").insert({
      action: "update_pricing_adjustment",
      entity_type: "pricing_adjustments",
      entity_id: input.id,
      old_data: prev as unknown as Record<string, never>,
      new_data: {
        pricing_type: pricingType,
        unit,
        amount,
        effectivity_date: input.effectivity_date,
        retroactive_to_finalized: retroactive,
      },
    });

    return data as unknown as PricingAdjustmentRecord;
  }

  const { data, error } = await db
    .from("pricing_adjustments")
    .insert({
      pricing_type: pricingType,
      unit,
      amount,
      effectivity_date: input.effectivity_date,
      coverage_month: coverageMonth,
      status,
      notes: input.notes?.trim() ?? "",
      created_by: userId,
    } as Record<string, unknown> as never)
    .select()
    .single();
  if (error) throw error;

  const inserted = data as unknown as PricingAdjustmentRecord;
  await supabase.from("audit_logs").insert({
    action: "create_pricing_adjustment",
    entity_type: "pricing_adjustments",
    entity_id: inserted.id,
    new_data: {
      pricing_type: pricingType,
      unit,
      amount,
      effectivity_date: input.effectivity_date,
      retroactive_to_finalized: retroactive,
    },
  });

  return inserted;
}

export async function archivePricingAdjustment(id: string): Promise<void> {
  await assertOwnerAuthorized();
  const db = supabase as unknown as {
    from: (table: string) => ReturnType<typeof supabase.from>;
  };
  const { error } = await db
    .from("pricing_adjustments")
    .update({ status: "archived" } as Record<string, unknown> as never)
    .eq("id", id);
  if (error) throw error;

  await supabase.from("audit_logs").insert({
    action: "archive_pricing_adjustment",
    entity_type: "pricing_adjustments",
    entity_id: id,
    new_data: { status: "archived" },
  });
}
