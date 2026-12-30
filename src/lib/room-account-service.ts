import { supabase } from "@/integrations/supabase/client";
import { isValidIsoDate } from "@/lib/billing-dates";
import { reconcileRenterBillingOnMoveInChange } from "@/lib/billing-reconciliation";
import { manilaTodayIso } from "@/lib/format";
import {
  resolveEffectiveRatesSnapshot,
  type AppliedRatesSnapshot,
  type PricingAdjustmentRecord,
} from "@/lib/pricing-adjustments";
import {
  computeLedgerRowCharges,
  computeRoomBillingSummary,
  computeRoomFundSummary,
  generateMonthlyBillingPeriod,
  resolveCycleMeterStart,
  type FundTransactionType,
  type FundType,
  type LedgerCalculationResult,
  type LedgerPaymentEntry,
  type RoomBillingSummary,
  type RoomFundSummary,
  type RoomFundTransaction,
} from "@/lib/room-ledger";

export interface RoomAssignmentAccountRow {
  id: string;
  room_id: string;
  renter_id: string;
  start_date: string;
  end_date: string | null;
  monthly_rent: number;
  deposit_amount: number;
  starting_meter_kwh: number;
  advance_payment_amount: number;
  advance_payment_date: string | null;
  security_deposit_date: string | null;
  status: string;
  notes: string;
  created_at: string;
  updated_at: string;
  renters: {
    id: string;
    full_name: string;
    mobile: string;
    email: string;
    status: string;
  } | null;
}

export interface RoomBillingRecordRow {
  id: string;
  bill_number: string;
  renter_id: string;
  room_id: string;
  assignment_id: string | null;
  billing_period: string;
  due_date: string | null;
  month_number: number | null;
  period_start: string | null;
  period_end: string | null;
  coverage_month: string;
  heads_count: number;
  rent_amount: number;
  electricity_amount: number;
  water_amount: number;
  garbage_disposal_amount: number;
  other_amount: number;
  previous_balance: number;
  total_amount: number;
  amount_paid: number;
  balance: number | null;
  meter_start: number | null;
  meter_end: number | null;
  kwh_used: number | null;
  applied_rates: Partial<AppliedRatesSnapshot> | null;
  status: string;
  notes: string;
  created_at: string;
  updated_at: string;
  payments: Array<{
    id: string;
    amount: number;
    method: string;
    payment_date: string;
    reference_number: string;
    notes: string;
  }>;
  billing_items: Array<{
    id: string;
    item_type: string;
    description: string;
    quantity: number;
    unit_price: number;
    amount: number;
  }>;
}

export interface RoomAccountBundle {
  room: {
    id: string;
    room_number: string;
    description: string;
    monthly_rent: number;
    status: string;
    max_occupants: number;
    created_at: string;
    updated_at: string;
    meter_number: string;
  };
  activeAssignment: RoomAssignmentAccountRow | null;
  bills: RoomBillingRecordRow[];
  fundTransactions: RoomFundTransaction[];
  pricingAdjustments: PricingAdjustmentRecord[];
  defaultRates: AppliedRatesSnapshot;
}

export interface ComputedRoomLedgerRow extends LedgerCalculationResult {
  billId: string | null;
  billNumber: string | null;
  isProjected: boolean;
  isFinalized: boolean;
  rawStatus: string;
}

export interface RoomAccountComputedState {
  ledgerRows: ComputedRoomLedgerRow[];
  advanceSummary: RoomFundSummary;
  depositSummary: RoomFundSummary;
  billingSummary: RoomBillingSummary;
  hasFinalizedBills: boolean;
  finalizedBillCount: number;
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

/**
 * Pure builder combining a Room's assignment, persisted billing_records, fund transactions,
 * and pricing adjustments into the Monthly Billing Ledger + Billing Summary.
 */
export function buildRoomAccountComputedState(
  bundle: RoomAccountBundle,
  selectedMonthNumber?: number,
  todayIso = manilaTodayIso(),
): RoomAccountComputedState {
  const assign = bundle.activeAssignment;
  const startingMeter = Number(assign?.starting_meter_kwh ?? 0);

  const advanceSummary = computeRoomFundSummary({
    fundType: "advance_payment",
    initialAmount: Number(assign?.advance_payment_amount ?? 0),
    initialDateReceived: assign?.advance_payment_date ?? assign?.start_date ?? null,
    transactions: bundle.fundTransactions,
  });

  const depositSummary = computeRoomFundSummary({
    fundType: "security_deposit",
    initialAmount: Number(assign?.deposit_amount ?? 0),
    initialDateReceived: assign?.security_deposit_date ?? assign?.start_date ?? null,
    transactions: bundle.fundTransactions,
  });

  const relevantBills = [...bundle.bills]
    .filter((b) => !assign || !b.assignment_id || b.assignment_id === assign.id)
    .sort((a, b) => {
      const mA = a.month_number ?? 0;
      const mB = b.month_number ?? 0;
      if (mA > 0 && mB > 0 && mA !== mB) return mA - mB;
      return a.billing_period.localeCompare(b.billing_period);
    });

  const ledgerRows: ComputedRoomLedgerRow[] = [];
  let prevCompletedMeterEnd: number | null = null;
  let seqMonth = 1;

  for (const bill of relevantBills) {
    const isVoid = bill.status === "void";
    const monthNumber = bill.month_number && bill.month_number >= 1 ? bill.month_number : seqMonth;
    if (!isVoid) {
      seqMonth = Math.max(seqMonth + 1, monthNumber + 1);
    }

    const derivedPeriod =
      assign && isValidIsoDate(assign.start_date)
        ? generateMonthlyBillingPeriod(assign.start_date, monthNumber)
        : null;

    const periodStart = bill.period_start ?? derivedPeriod?.periodStart ?? bill.billing_period;
    const periodEnd = bill.period_end ?? derivedPeriod?.periodEnd ?? bill.due_date ?? bill.billing_period;
    const dueDate = bill.due_date ?? periodEnd;
    const coverageMonth = bill.coverage_month || derivedPeriod?.coverageMonth || "";

    const meterStart =
      bill.meter_start !== null && bill.meter_start !== undefined
        ? Number(bill.meter_start)
        : resolveCycleMeterStart({
            monthNumber,
            roomStartingMeter: startingMeter,
            previousCycleMeterEnd: prevCompletedMeterEnd,
          });
    const meterEnd =
      bill.meter_end !== null && bill.meter_end !== undefined ? Number(bill.meter_end) : null;

    if (!isVoid && meterEnd !== null) {
      prevCompletedMeterEnd = meterEnd;
    }

    const snap = bill.applied_rates;
    const hasSnapshot =
      snap &&
      typeof snap.rental === "number" &&
      typeof snap.electric === "number" &&
      typeof snap.water === "number";

    const elecItem = bill.billing_items.find((i) => i.item_type === "electricity");
    const resolvedRates: AppliedRatesSnapshot = hasSnapshot
      ? {
          rental: Number(snap.rental ?? bill.rent_amount),
          electric: Number(snap.electric ?? elecItem?.unit_price ?? bundle.defaultRates.electric),
          water: Number(snap.water ?? bundle.defaultRates.water),
          garbageDisposal: Number(snap.garbageDisposal ?? bundle.defaultRates.garbageDisposal),
        }
      : {
          rental: Number(bill.rent_amount),
          electric: Number(elecItem?.unit_price ?? bundle.defaultRates.electric),
          water:
            bill.heads_count > 0 && Number(bill.water_amount) > 0
              ? round2(Number(bill.water_amount) / bill.heads_count)
              : bundle.defaultRates.water,
          garbageDisposal:
            bill.heads_count > 0 && Number(bill.garbage_disposal_amount) > 0
              ? round2(Number(bill.garbage_disposal_amount) / bill.heads_count)
              : bundle.defaultRates.garbageDisposal,
        };

    const payments: LedgerPaymentEntry[] = (bill.payments ?? []).map((p) => ({
      id: p.id,
      amount: Number(p.amount),
      method: p.method,
      paymentDate: p.payment_date.slice(0, 10),
      referenceNumber: p.reference_number,
      notes: p.notes,
    }));

    const calc = computeLedgerRowCharges({
      monthNumber,
      periodStart,
      periodEnd,
      dueDate,
      coverageMonth,
      headsCount: Number(bill.heads_count ?? 1),
      meterStart,
      meterEnd,
      rates: resolvedRates,
      otherCharges: Number(bill.other_amount ?? 0),
      payments,
      isVoid,
      todayIso,
    });

    // Preserve finalized bill's persisted amounts if they differ from recalculated values
    const isFinalized = bill.status !== "draft" && bill.status !== "void";
    const persistedTotalDue = round2(Number(bill.total_amount));
    const persistedTotalPaid = round2(Number(bill.amount_paid));
    const persistedBalance = round2(Math.max(0, Number(bill.balance ?? persistedTotalDue - persistedTotalPaid)));

    ledgerRows.push({
      ...calc,
      rentalAmount: isFinalized ? round2(Number(bill.rent_amount)) : calc.rentalAmount,
      electricityAmount: isFinalized ? round2(Number(bill.electricity_amount)) : calc.electricityAmount,
      waterAmount: isFinalized ? round2(Number(bill.water_amount)) : calc.waterAmount,
      garbageDisposalAmount: isFinalized
        ? round2(Number(bill.garbage_disposal_amount ?? 0))
        : calc.garbageDisposalAmount,
      totalDue: isFinalized ? persistedTotalDue : calc.totalDue,
      totalPaid: isFinalized ? persistedTotalPaid : calc.totalPaid,
      balanceDue: isFinalized ? persistedBalance : calc.balanceDue,
      billId: bill.id,
      billNumber: bill.bill_number,
      isProjected: false,
      isFinalized,
      rawStatus: bill.status,
    });
  }

  // Add next projected unbilled cycle if active assignment has a valid move-in date
  if (assign && isValidIsoDate(assign.start_date)) {
    const nextMonthNo = seqMonth;
    const nextPeriod = generateMonthlyBillingPeriod(assign.start_date, nextMonthNo);
    const alreadyExists = ledgerRows.some(
      (r) => !r.isProjected && r.rawStatus !== "void" && r.monthNumber === nextMonthNo,
    );
    if (!alreadyExists) {
      const nextRates = resolveEffectiveRatesSnapshot({
        adjustments: bundle.pricingAdjustments,
        effectiveTargetDate: nextPeriod.periodStart,
        fallbackRates: {
          rental: Number(assign.monthly_rent || bundle.room.monthly_rent),
          electric: bundle.defaultRates.electric,
          water: bundle.defaultRates.water,
          garbageDisposal: bundle.defaultRates.garbageDisposal,
        },
      });
      const nextMeterStart = resolveCycleMeterStart({
        monthNumber: nextMonthNo,
        roomStartingMeter: startingMeter,
        previousCycleMeterEnd: prevCompletedMeterEnd,
      });
      const projectedCalc = computeLedgerRowCharges({
        monthNumber: nextMonthNo,
        periodStart: nextPeriod.periodStart,
        periodEnd: nextPeriod.periodEnd,
        dueDate: nextPeriod.dueDate,
        coverageMonth: nextPeriod.coverageMonth,
        headsCount: 1,
        meterStart: nextMeterStart,
        meterEnd: null,
        rates: nextRates,
        payments: [],
        todayIso,
      });
      ledgerRows.push({
        ...projectedCalc,
        billId: null,
        billNumber: null,
        isProjected: true,
        isFinalized: false,
        rawStatus: "projected",
      });
    }
  }

  const billingSummary = computeRoomBillingSummary({
    ledgerRows,
    ...(selectedMonthNumber !== undefined ? { selectedMonthNumber } : {}),
    advanceSummary,
    depositSummary,
  });

  const finalizedBillCount = ledgerRows.filter((r) => r.isFinalized).length;

  return {
    ledgerRows,
    advanceSummary,
    depositSummary,
    billingSummary,
    hasFinalizedBills: finalizedBillCount > 0,
    finalizedBillCount,
  };
}

/**
 * Fetches all relational data for a Room's Rental Account, Monthly Ledger, and Billing Summary.
 */
export async function fetchRoomAccountBundle(roomId: string): Promise<RoomAccountBundle> {
  // Cast client for newly applied Lovable Cloud columns/tables not yet in generated types.ts
  const db = supabase as unknown as {
    from: (table: string) => ReturnType<typeof supabase.from>;
  };

  const [roomRes, assignRes, billsRes, fundRes, pricingRes, settingsRes] = await Promise.all([
    supabase
      .from("rooms")
      .select("id, room_number, description, monthly_rent, status, max_occupants, created_at, updated_at, electricity_meters(meter_number)")
      .eq("id", roomId)
      .single(),
    db
      .from("room_assignments")
      .select(
        "id, room_id, renter_id, start_date, end_date, monthly_rent, deposit_amount, starting_meter_kwh, advance_payment_amount, advance_payment_date, security_deposit_date, status, notes, created_at, updated_at, renters(id, full_name, mobile, email, status)",
      )
      .eq("room_id", roomId)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    db
      .from("billing_records")
      .select(
        "id, bill_number, renter_id, room_id, assignment_id, billing_period, due_date, month_number, period_start, period_end, coverage_month, heads_count, rent_amount, electricity_amount, water_amount, garbage_disposal_amount, other_amount, previous_balance, total_amount, amount_paid, balance, meter_start, meter_end, kwh_used, applied_rates, status, notes, created_at, updated_at, payments(id, amount, method, payment_date, reference_number, notes), billing_items(id, item_type, description, quantity, unit_price, amount)",
      )
      .eq("room_id", roomId)
      .order("billing_period", { ascending: true }),
    db
      .from("room_fund_transactions")
      .select("id, fund_type, transaction_type, amount, transaction_date, billing_record_id, payment_id, notes")
      .eq("room_id", roomId)
      .order("transaction_date", { ascending: true }),
    db
      .from("pricing_adjustments")
      .select("id, pricing_type, unit, amount, effectivity_date, coverage_month, status, notes, created_by, created_at, updated_at")
      .eq("status", "active")
      .order("effectivity_date", { ascending: false }),
    supabase
      .from("system_settings")
      .select("electricity_rate, water_rate")
      .limit(1)
      .maybeSingle(),
  ]);

  if (roomRes.error) throw roomRes.error;
  if (assignRes.error) throw assignRes.error;
  if (billsRes.error) throw billsRes.error;
  if (fundRes.error) throw fundRes.error;
  if (pricingRes.error) throw pricingRes.error;

  const r = roomRes.data as unknown as {
    id: string;
    room_number: string;
    description: string;
    monthly_rent: number;
    status: string;
    max_occupants: number;
    created_at: string;
    updated_at: string;
    electricity_meters: Array<{ meter_number: string }> | { meter_number: string } | null;
  };
  const meterNumber = Array.isArray(r.electricity_meters)
    ? (r.electricity_meters[0]?.meter_number ?? "")
    : (r.electricity_meters?.meter_number ?? "");

  return {
    room: {
      id: r.id,
      room_number: r.room_number,
      description: r.description,
      monthly_rent: Number(r.monthly_rent),
      status: r.status,
      max_occupants: Number(r.max_occupants),
      created_at: r.created_at,
      updated_at: r.updated_at,
      meter_number: meterNumber,
    },
    activeAssignment: (assignRes.data as unknown as RoomAssignmentAccountRow | null) ?? null,
    bills: (billsRes.data as unknown as RoomBillingRecordRow[]) ?? [],
    fundTransactions: (fundRes.data as unknown as RoomFundTransaction[]) ?? [],
    pricingAdjustments: (pricingRes.data as unknown as PricingAdjustmentRecord[]) ?? [],
    defaultRates: {
      rental: Number(r.monthly_rent),
      electric: Number(settingsRes.data?.electricity_rate ?? 0),
      water: Number(settingsRes.data?.water_rate ?? 0),
      garbageDisposal: 0,
    },
  };
}

/**
 * Updates an existing room assignment & renter record in place (no duplicate renters or assignments).
 * Reconciles billing schedule when Move-in Date changes while preserving finalized/paid bills.
 */
export async function updateRoomRentalAccount(params: {
  assignmentId: string;
  renterId: string;
  roomId: string;
  oldMoveInDate: string;
  newMoveInDate: string;
  startingMeterKwh: number;
  monthlyRent: number;
  advancePaymentAmount: number;
  advancePaymentDate: string | null;
  depositAmount: number;
  securityDepositDate: string | null;
  renterFullName: string;
  renterMobile: string;
  renterEmail: string;
}): Promise<{
  reconciled: Awaited<ReturnType<typeof reconcileRenterBillingOnMoveInChange>> | null;
}> {
  if (!isValidIsoDate(params.newMoveInDate)) {
    throw new Error("Enter a valid Move-in Date (YYYY-MM-DD).");
  }
  if (params.startingMeterKwh < 0 || params.monthlyRent < 0 || params.advancePaymentAmount < 0 || params.depositAmount < 0) {
    throw new Error("Numeric account values cannot be negative.");
  }

  const db = supabase as unknown as {
    from: (table: string) => ReturnType<typeof supabase.from>;
  };

  // Update original renter record in place
  const { error: renterErr } = await supabase
    .from("renters")
    .update({
      full_name: params.renterFullName.trim(),
      mobile: params.renterMobile.trim(),
      email: params.renterEmail.trim(),
    })
    .eq("id", params.renterId);
  if (renterErr) throw renterErr;

  // Update original room_assignments record in place
  const { error: assignErr } = await db
    .from("room_assignments")
    .update({
      start_date: params.newMoveInDate,
      monthly_rent: params.monthlyRent,
      starting_meter_kwh: params.startingMeterKwh,
      advance_payment_amount: params.advancePaymentAmount,
      advance_payment_date: params.advancePaymentDate || null,
      deposit_amount: params.depositAmount,
      security_deposit_date: params.securityDepositDate || null,
    } as Record<string, unknown>)
    .eq("id", params.assignmentId);
  if (assignErr) throw assignErr;

  let reconciled: Awaited<ReturnType<typeof reconcileRenterBillingOnMoveInChange>> | null = null;
  if (params.oldMoveInDate !== params.newMoveInDate) {
    reconciled = await reconcileRenterBillingOnMoveInChange({
      renterId: params.renterId,
      oldMoveInDate: params.oldMoveInDate,
      newMoveInDate: params.newMoveInDate,
      today: manilaTodayIso(),
    });
  }

  await supabase.from("audit_logs").insert({
    action: "update_room_rental_account",
    entity_type: "room_assignments",
    entity_id: params.assignmentId,
    old_data: { start_date: params.oldMoveInDate },
    new_data: {
      start_date: params.newMoveInDate,
      starting_meter_kwh: params.startingMeterKwh,
      monthly_rent: params.monthlyRent,
      advance_payment_amount: params.advancePaymentAmount,
      deposit_amount: params.depositAmount,
    },
  });

  return { reconciled };
}

/**
 * Records an Advance Payment or Security Deposit transaction in `room_fund_transactions`.
 * When `fundType === 'advance_payment'` and `transactionType === 'applied_to_bill'` with `billingRecordId`,
 * also records an explicit payment allocation on that bill.
 */
export async function recordRoomFundTransaction(params: {
  assignmentId: string;
  roomId: string;
  renterId: string;
  fundType: FundType;
  transactionType: FundTransactionType;
  amount: number;
  transactionDate: string;
  billingRecordId?: string | null;
  notes?: string;
}): Promise<void> {
  if (!Number.isFinite(params.amount) || params.amount <= 0) {
    throw new Error("Transaction amount must be greater than zero.");
  }
  if (!isValidIsoDate(params.transactionDate)) {
    throw new Error("Enter a valid transaction date.");
  }

  const db = supabase as unknown as {
    from: (table: string) => ReturnType<typeof supabase.from>;
  };

  let paymentId: string | null = null;

  if (
    params.fundType === "advance_payment" &&
    params.transactionType === "applied_to_bill" &&
    params.billingRecordId
  ) {
    const { data: bill, error: billErr } = await supabase
      .from("billing_records")
      .select("id, total_amount, amount_paid, balance, status")
      .eq("id", params.billingRecordId)
      .single();
    if (billErr || !bill) throw new Error("Target billing record not found.");
    if (bill.status === "void" || bill.status === "paid") {
      throw new Error("Cannot apply advance payment to a paid or voided bill.");
    }

    const remaining = round2(Math.max(0, Number(bill.balance ?? Number(bill.total_amount) - Number(bill.amount_paid))));
    if (params.amount > remaining) {
      throw new Error(`Amount exceeds remaining bill balance (${remaining.toFixed(2)}).`);
    }

    const { data: sessionData } = await supabase.auth.getSession();
    const { data: paymentRow, error: payErr } = await supabase
      .from("payments")
      .insert({
        billing_record_id: params.billingRecordId,
        renter_id: params.renterId,
        payment_date: new Date(`${params.transactionDate}T12:00:00+08:00`).toISOString(),
        amount: params.amount,
        method: "other",
        reference_number: "ADVANCE_PAYMENT",
        notes: `[ADVANCE_PAYMENT] ${params.notes?.trim() || "Applied from Advance Payment balance"}`.trim(),
        received_by: sessionData.session?.user.id ?? null,
      })
      .select("id")
      .single();
    if (payErr) throw payErr;
    paymentId = paymentRow.id;

    const nextPaid = round2(Number(bill.amount_paid) + params.amount);
    const nextStatus = nextPaid >= Number(bill.total_amount) ? "paid" : "partial";
    const { error: updBillErr } = await supabase
      .from("billing_records")
      .update({ amount_paid: nextPaid, status: nextStatus })
      .eq("id", params.billingRecordId);
    if (updBillErr) throw updBillErr;
  }

  const { data: sessionData } = await supabase.auth.getSession();
  const { error: txErr } = await db
    .from("room_fund_transactions")
    .insert({
      assignment_id: params.assignmentId,
      room_id: params.roomId,
      renter_id: params.renterId,
      fund_type: params.fundType,
      transaction_type: params.transactionType,
      amount: params.amount,
      transaction_date: params.transactionDate,
      billing_record_id: params.billingRecordId ?? null,
      payment_id: paymentId,
      notes: params.notes?.trim() ?? "",
      created_by: sessionData.session?.user.id ?? null,
    } as Record<string, unknown>);
  if (txErr) throw txErr;
}
