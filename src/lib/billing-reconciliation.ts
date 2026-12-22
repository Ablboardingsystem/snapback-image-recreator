import { addMonthsClamped, isValidIsoDate } from "./billing-dates";
import { supabase } from "@/integrations/supabase/client";

export interface ReconcilableBill {
  id: string;
  renter_id: string;
  room_id: string;
  assignment_id: string | null;
  billing_period: string;
  due_date: string | null;
  status: string;
  amount_paid: number;
  total_amount: number;
  balance: number | null;
  notes: string;
  created_at: string;
}

export interface ReconciliationAction {
  billId: string;
  action: "void_obsolete" | "update_due_date" | "keep_paid" | "keep_partial" | "keep_valid";
  reason: string;
  nextDueDate?: string;
  nextStatus?: string;
  appendNote?: string;
}

export interface ReconciliationPlan {
  actions: ReconciliationAction[];
  voidedCount: number;
  updatedCount: number;
  preservedPaidCount: number;
  preservedPartialCount: number;
}

/**
 * Computes the expected due date (YYYY-MM-DD) for a given `billingPeriod` (YYYY-MM-01)
 * based on `moveInDate` (YYYY-MM-DD), or `null` if that billing period precedes the
 * renter's first monthly billing anniversary.
 */
export function expectedDueDateForPeriod(moveInDate: string, billingPeriod: string): string | null {
  if (!isValidIsoDate(moveInDate) || !/^\d{4}-\d{2}-\d{2}$/.test(billingPeriod)) return null;
  const targetYm = billingPeriod.slice(0, 7);
  for (let m = 1; m <= 240; m++) {
    const candidate = addMonthsClamped(moveInDate, m);
    const candYm = candidate.slice(0, 7);
    if (candYm === targetYm) return candidate;
    if (candYm > targetYm) return null;
  }
  return null;
}

/**
 * Pure planner that reconciles a renter's existing non-void billing records when their
 * move-in date changes from `oldMoveInDate` to `newMoveInDate`.
 *
 * Guarantees:
 * - Never voids or deletes paid bills or bills with partial payments (`amount_paid > 0`).
 * - Voids obsolete unpaid bills whose billing period precedes the new move-in schedule.
 * - Ensures at most one active bill exists per billing period (voiding duplicate unpaid bills).
 * - Updates `due_date` and `status` on active unpaid/partial bills in valid periods when the
 *   anniversary day shifted.
 */
export function planBillingReconciliationForMoveInChange(params: {
  bills: ReconcilableBill[];
  oldMoveInDate: string;
  newMoveInDate: string;
  today: string;
  linkedPaymentBillIds?: Set<string>;
}): ReconciliationPlan {
  const { bills, oldMoveInDate, newMoveInDate, today, linkedPaymentBillIds } = params;
  const actions: ReconciliationAction[] = [];

  const nonVoid = bills
    .filter((b) => b.status !== "void")
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  // Group by billing_period to enforce one active bill per period
  const byPeriod = new Map<string, ReconcilableBill[]>();
  for (const b of nonVoid) {
    const list = byPeriod.get(b.billing_period) ?? [];
    list.push(b);
    byPeriod.set(b.billing_period, list);
  }

  let voidedCount = 0;
  let updatedCount = 0;
  let preservedPaidCount = 0;
  let preservedPartialCount = 0;

  for (const [period, group] of byPeriod.entries()) {
    const expectedDue = expectedDueDateForPeriod(newMoveInDate, period);

    // Pick the primary bill to keep in this period (paid > partial/has-payment > latest unpaid)
    const primary =
      group.find((b) => b.status === "paid") ??
      group.find((b) => b.status === "partial" || Number(b.amount_paid) > 0) ??
      group[group.length - 1];

    for (const bill of group) {
      const hasPayments =
        bill.status === "paid" ||
        bill.status === "partial" ||
        Number(bill.amount_paid) > 0 ||
        Boolean(linkedPaymentBillIds?.has(bill.id));

      if (bill.status === "paid") {
        preservedPaidCount++;
        actions.push({
          billId: bill.id,
          action: "keep_paid",
          reason: "Paid bill and payment history preserved.",
        });
        continue;
      }

      // Duplicate active unpaid bill in the same period -> void it
      if (primary && bill.id !== primary.id && !hasPayments) {
        voidedCount++;
        actions.push({
          billId: bill.id,
          action: "void_obsolete",
          reason: `Duplicate active unpaid bill for period ${period} superseded.`,
          nextStatus: "void",
          appendNote: `[Superseded duplicate during move-in date change ${oldMoveInDate} -> ${newMoveInDate}]`,
        });
        continue;
      }

      // Partial payment (or any recorded payment) -> never void or discard payment
      if (hasPayments) {
        preservedPartialCount++;
        if (expectedDue && bill.due_date !== expectedDue) {
          updatedCount++;
          actions.push({
            billId: bill.id,
            action: "update_due_date",
            reason: `Updated due date on partially paid bill from ${bill.due_date ?? "none"} to ${expectedDue} while preserving payments.`,
            nextDueDate: expectedDue,
            nextStatus: expectedDue < today ? "overdue" : "partial",
            appendNote: `[Due date reconciled ${bill.due_date ?? "—"} -> ${expectedDue} after move-in date change]`,
          });
        } else {
          actions.push({
            billId: bill.id,
            action: "keep_partial",
            reason: "Partially paid bill and payment history preserved.",
          });
        }
        continue;
      }

      // Unpaid bill with no payments
      if (!expectedDue) {
        voidedCount++;
        actions.push({
          billId: bill.id,
          action: "void_obsolete",
          reason: `Unpaid bill for period ${period} precedes corrected move-in date ${newMoveInDate}.`,
          nextStatus: "void",
          appendNote: `[Voided: obsolete after move-in date changed ${oldMoveInDate} -> ${newMoveInDate}]`,
        });
        continue;
      }

      if (bill.due_date !== expectedDue) {
        updatedCount++;
        actions.push({
          billId: bill.id,
          action: "update_due_date",
          reason: `Updated unpaid bill due date from ${bill.due_date ?? "none"} to ${expectedDue}.`,
          nextDueDate: expectedDue,
          nextStatus: expectedDue < today ? "overdue" : "unpaid",
          appendNote: `[Due date reconciled ${bill.due_date ?? "—"} -> ${expectedDue} after move-in date change]`,
        });
      } else {
        actions.push({
          billId: bill.id,
          action: "keep_valid",
          reason: "Unpaid bill already aligns with corrected move-in schedule.",
        });
      }
    }
  }

  return {
    actions,
    voidedCount,
    updatedCount,
    preservedPaidCount,
    preservedPartialCount,
  };
}

/**
 * Fetches all non-void bills for `renterId` and applies the reconciliation plan in Supabase
 * when the renter's move-in date is corrected.
 */
export async function reconcileRenterBillingOnMoveInChange(params: {
  renterId: string;
  oldMoveInDate: string;
  newMoveInDate: string;
  today: string;
}): Promise<ReconciliationPlan> {
  const [{ data: bills, error }, { data: paymentRows }] = await Promise.all([
    supabase
      .from("billing_records")
      .select(
        "id, renter_id, room_id, assignment_id, billing_period, due_date, status, amount_paid, total_amount, balance, notes, created_at",
      )
      .eq("renter_id", params.renterId)
      .neq("status", "void"),
    supabase.from("payments").select("billing_record_id").eq("renter_id", params.renterId),
  ]);

  if (error) throw error;

  const linkedPaymentBillIds = new Set<string>(
    (paymentRows ?? []).map((p) => p.billing_record_id).filter((id): id is string => Boolean(id)),
  );

  const plan = planBillingReconciliationForMoveInChange({
    bills: (bills ?? []) as ReconcilableBill[],
    oldMoveInDate: params.oldMoveInDate,
    newMoveInDate: params.newMoveInDate,
    today: params.today,
    linkedPaymentBillIds,
  });

  for (const act of plan.actions) {
    if (act.action === "void_obsolete") {
      const existing = (bills ?? []).find((b) => b.id === act.billId);
      const nextNotes = [existing?.notes, act.appendNote].filter(Boolean).join(" ").trim();
      const { error: updErr } = await supabase
        .from("billing_records")
        .update({ status: "void", notes: nextNotes })
        .eq("id", act.billId);
      if (updErr) throw updErr;
    } else if (act.action === "update_due_date" && act.nextDueDate && act.nextStatus) {
      const existing = (bills ?? []).find((b) => b.id === act.billId);
      const nextNotes = [existing?.notes, act.appendNote].filter(Boolean).join(" ").trim();
      const { error: updErr } = await supabase
        .from("billing_records")
        .update({ due_date: act.nextDueDate, status: act.nextStatus, notes: nextNotes })
        .eq("id", act.billId);
      if (updErr) throw updErr;
    }
  }

  if (plan.voidedCount > 0 || plan.updatedCount > 0) {
    await supabase.from("audit_logs").insert({
      action: "reconcile_billing_on_move_in_change",
      entity_type: "billing_records",
      entity_id: params.renterId,
      old_data: { move_in_date: params.oldMoveInDate },
      new_data: {
        move_in_date: params.newMoveInDate,
        voided_count: plan.voidedCount,
        updated_count: plan.updatedCount,
        preserved_paid_count: plan.preservedPaidCount,
        preserved_partial_count: plan.preservedPartialCount,
      },
    });
  }

  return plan;
}
