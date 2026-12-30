import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, Ban, Check, ChevronsUpDown, FileText, Plus, Printer, RotateCcw, Search, Sparkles, X } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";

import {
  BillingSummaryPrintDialog,
  type BillingSummaryPrintData,
} from "@/components/app/billing-summary-print-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import {
  formatShortDate,
  getBillingPeriodForDueDate,
  getMissingBillingPeriodsForAssignment,
  getNextDueDate,
} from "@/lib/billing-dates";
import {
  buildDismissalKey,
  dismissPendingBilling,
  fetchActiveBillingDismissals,
  isBillingPeriodDismissed,
  restorePendingBilling,
} from "@/lib/billing-dismissals";
import {
  computeElectricityReading,
  computeMonthlyBillBreakdown,
  formatBillStatusLabel,
  type BillCalculationResult,
  type WaterBillingMode,
} from "@/lib/billing-engine";
import { formatNumber, formatPeso, manilaTodayIso } from "@/lib/format";
import type { GcashSettings } from "@/lib/gcash-settings";
import {
  formatCoverageMonth,
  resolveEffectiveRatesSnapshot,
  type AppliedRatesSnapshot,
} from "@/lib/pricing-adjustments";
import { fetchPricingAdjustments } from "@/lib/pricing-service";
import {
  DEFAULT_RENTER_PREFS,
  fetchAllRenterPrefs,
  fetchAllRoomWaterPrefs,
  fetchWaterMeterReadings,
} from "@/lib/renter-prefs";
import { WATER_MODES } from "@/lib/settings";
import {
  computeUtilityChargeStatus,
  partitionUtilityChargesForBilling,
  type LinkedBillInfo,
  type UtilityReadingForBilling,
} from "@/lib/utility-billing";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/billing")({
  head: () => ({ meta: [{ title: "Billing | ABL Boarding House" }] }),
  component: BillingPage,
});

interface PreparedBreakdown {
  assignmentId: string;
  renterId: string;
  roomId: string;
  renterName: string;
  roomNumber: string;
  moveInDate: string;
  billingPeriodKey: string;
  periodStart: string;
  periodEnd: string;
  coverageMonth: string;
  monthNumber: number;
  periodLabel: string;
  dueDate: string;
  occupants: number;
  headsCount: number;
  garbageDisposalRate: number;
  garbageDisposalAmount: number;
  appliedRates: AppliedRatesSnapshot;
  internetFee: number;
  internetBillingType: "included" | "separate";
  waterMode: WaterBillingMode;
  waterModeLabel: string;
  waterCalculationNote: string;
  meterId: string | null;
  meterNumber: string;
  electricityPrev: number;
  electricityCurr: number;
  electricityRate: number;
  electricityMeterReadingId: string | null;
  activeOccupantsInRoom: number;
  waterRateUsed: number;
  waterAmountOverride: number | null;
  waterMeterReadingId: string | null;
  newElectricityCharges: UtilityReadingForBilling[];
  outstandingElectricityCharges: UtilityReadingForBilling[];
  outstandingWaterCharges: Array<{
    billId: string;
    billNumber: string;
    readingDate: string;
    originalCharge: number;
    amountPaid: number;
    remainingBalance: number;
  }>;
  warnings: string[];
  duplicateExists: boolean;
  breakdown: BillCalculationResult;
}

function BillingPage() {
  const queryClient = useQueryClient();
  const [billingDate, setBillingDate] = useState(manilaTodayIso);
  const [showAllActive, setShowAllActive] = useState(false);
  const [comboOpen, setComboOpen] = useState(false);
  const [selectedAssignmentId, setSelectedAssignmentId] = useState("");
  const [otherAmount, setOtherAmount] = useState("0");
  const [notes, setNotes] = useState("");
  const [prepared, setPrepared] = useState<PreparedBreakdown | null>(null);
  const [removeCandidate, setRemoveCandidate] = useState<{
    key: string;
    renterId: string;
    renterName: string;
    roomId: string;
    roomNumber: string;
    billingPeriodKey: string;
    dueDate: string;
    periodLabel: string;
  } | null>(null);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "unpaid" | "partial" | "paid" | "overdue" | "void">("all");
  const [printStatement, setPrintStatement] = useState<BillingSummaryPrintData | null>(null);

  const billsQuery = useQuery({
    queryKey: ["billing-records"],
    queryFn: async () => {
      const db = supabase as unknown as { from: (t: string) => ReturnType<typeof supabase.from> };
      const { data, error } = await db
        .from("billing_records")
        .select(
          "id, bill_number, renter_id, room_id, billing_period, due_date, month_number, period_start, period_end, coverage_month, heads_count, rent_amount, electricity_amount, water_amount, garbage_disposal_amount, previous_balance, other_amount, total_amount, amount_paid, balance, meter_start, meter_end, kwh_used, applied_rates, created_at, status, renters(full_name, mobile), rooms(room_number), room_assignments(start_date), billing_items(item_type, quantity, unit_price, amount)",
        )
        .order("created_at", { ascending: false })
        .limit(150);
      if (error) throw error;
      return (data ?? []) as unknown as Array<{
        id: string;
        bill_number: string;
        renter_id: string;
        room_id: string;
        billing_period: string;
        due_date: string | null;
        month_number?: number | null;
        period_start?: string | null;
        period_end?: string | null;
        coverage_month?: string;
        heads_count?: number;
        rent_amount: number;
        electricity_amount: number;
        water_amount: number;
        garbage_disposal_amount?: number;
        previous_balance: number;
        other_amount: number;
        total_amount: number;
        amount_paid: number;
        balance: number | null;
        meter_start?: number | null;
        meter_end?: number | null;
        kwh_used?: number | null;
        applied_rates?: Partial<AppliedRatesSnapshot> | null;
        created_at?: string;
        status: string;
        renters: { full_name?: string; mobile?: string } | null;
        rooms: { room_number?: string } | null;
        room_assignments: { start_date?: string } | null;
        billing_items?: Array<{ item_type: string; quantity: number; unit_price: number; amount: number }>;
      }>;
    },
  });

  const assignmentsQuery = useQuery({
    queryKey: ["active-assignments-for-billing"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("room_assignments")
        .select(
          "id, renter_id, room_id, start_date, monthly_rent, renters!inner(id, full_name, status), rooms!inner(id, room_number, electricity_meters(id, meter_number, is_active))",
        )
        .eq("status", "active")
        .eq("renters.status", "active");
      if (error) throw error;
      return data ?? [];
    },
  });

  const settingsQuery = useQuery({
    queryKey: ["system-settings"],
    queryFn: async () => {
      const { data } = await supabase.from("system_settings").select("*").limit(1).maybeSingle();
      return data;
    },
  });

  const renterPrefsQuery = useQuery({ queryKey: ["renter-billing-prefs"], queryFn: fetchAllRenterPrefs });
  const roomWaterPrefsQuery = useQuery({ queryKey: ["room-water-prefs"], queryFn: fetchAllRoomWaterPrefs });
  const waterReadingsQuery = useQuery({ queryKey: ["water-meter-readings"], queryFn: fetchWaterMeterReadings });
  const dismissalsQuery = useQuery({ queryKey: ["billing-dismissals"], queryFn: fetchActiveBillingDismissals });
  const pricingAdjustmentsQuery = useQuery({
    queryKey: ["pricing-adjustments"],
    queryFn: fetchPricingAdjustments,
  });

  const renterPrefsMap = useMemo(() => renterPrefsQuery.data ?? {}, [renterPrefsQuery.data]);
  const roomWaterMap = roomWaterPrefsQuery.data ?? {};
  const dismissedKeySet = useMemo(
    () => new Set((dismissalsQuery.data ?? []).map((d) => buildDismissalKey(d.renterId, d.billingPeriod))),
    [dismissalsQuery.data],
  );

  const existingBillKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const b of billsQuery.data ?? []) {
      if (b.status === "void") continue;
      keys.add(`${b.renter_id}::${b.room_id}::${b.billing_period}`);
    }
    return keys;
  }, [billsQuery.data]);

  const eligibleItems = useMemo(() => {
    const list = assignmentsQuery.data ?? [];
    const items: Array<{
      key: string;
      assignment: (typeof list)[number];
      dueDate: string;
      billingPeriodKey: string;
      periodLabel: string;
      dueStatus: "due_today" | "overdue" | "upcoming";
    }> = [];

    for (const a of list) {
      const existingForRenterRoom = new Set<string>();
      for (const k of existingBillKeys) {
        const prefix = `${a.renter_id}::${a.room_id}::`;
        if (k.startsWith(prefix)) existingForRenterRoom.add(k.slice(prefix.length));
      }

      const missing = getMissingBillingPeriodsForAssignment(a.start_date, billingDate, existingForRenterRoom).filter(
        (m) => !dismissedKeySet.has(buildDismissalKey(a.renter_id, m.billingPeriodKey)),
      );
      if (missing.length > 0) {
        for (const m of missing) {
          items.push({
            key: `${a.id}::${m.dueDate}`,
            assignment: a,
            dueDate: m.dueDate,
            billingPeriodKey: m.billingPeriodKey,
            periodLabel: m.periodLabel,
            dueStatus: m.status,
          });
        }
      } else if (showAllActive) {
        const nextDue = getNextDueDate(a.start_date, billingDate);
        const period = getBillingPeriodForDueDate(nextDue);
        if (!dismissedKeySet.has(buildDismissalKey(a.renter_id, period.billingPeriodKey))) {
          items.push({
            key: `${a.id}::${nextDue}`,
            assignment: a,
            dueDate: nextDue,
            billingPeriodKey: period.billingPeriodKey,
            periodLabel: period.periodLabel,
            dueStatus: "upcoming",
          });
        }
      }
    }
    return items;
  }, [assignmentsQuery.data, existingBillKeys, dismissedKeySet, billingDate, showAllActive]);

  const selectedItem = useMemo(
    () => eligibleItems.find((i) => i.key === selectedAssignmentId) ?? null,
    [eligibleItems, selectedAssignmentId],
  );

  async function prepareForAssignment(
    assign: NonNullable<typeof assignmentsQuery.data>[number],
    targetDueDate: string,
    extraOther = 0,
  ): Promise<PreparedBreakdown> {
    const s = settingsQuery.data;
    const renterPrefs = renterPrefsMap[assign.renter_id] ?? DEFAULT_RENTER_PREFS;
    const roomWater = roomWaterMap[assign.room_id];
    const warnings: string[] = [];

    const dueIso = targetDueDate;
    const periodInfo = getBillingPeriodForDueDate(dueIso);
    const periodKey = periodInfo.billingPeriodKey;

    // 0. Effective-date pricing snapshot (based on billing period start, never current date)
    const adjustments = pricingAdjustmentsQuery.data ?? [];
    const effectiveRates = resolveEffectiveRatesSnapshot({
      adjustments,
      effectiveTargetDate: periodInfo.periodStart,
      fallbackRates: {
        rental: Number(assign.monthly_rent),
        electric: Number(s?.electricity_rate ?? 0),
        water: Number(s?.water_rate ?? 0),
        garbageDisposal: 0,
      },
    });
    const hasRentalAdj = adjustments.some(
      (adj) =>
        adj.status === "active" &&
        adj.pricing_type.trim().toLowerCase() === "rental" &&
        adj.effectivity_date <= periodInfo.periodStart,
    );
    const effectiveMonthlyRent = hasRentalAdj ? effectiveRates.rental : Number(assign.monthly_rent);

    // 1. Check existing non-void bill for this renter, room, and period
    const { data: existingBill } = await supabase
      .from("billing_records")
      .select("id, bill_number, total_amount, amount_paid, balance, status")
      .eq("renter_id", assign.renter_id)
      .eq("room_id", assign.room_id)
      .eq("billing_period", periodKey)
      .neq("status", "void")
      .maybeSingle();

    if (existingBill) {
      const rem = Math.max(0, Number(existingBill.balance ?? Number(existingBill.total_amount) - Number(existingBill.amount_paid)));
      warnings.push(
        `Existing invoice ${existingBill.bill_number} (${formatBillStatusLabel(existingBill.status, dueIso).label}) already exists for this period — Remaining Balance: ${formatPeso(rem)}.`,
      );
    }

    // 2. Electricity reading lookup (prevent double-billing same reading, carry forward latest closing reading)
    const roomMeters = (
      assign.rooms as {
        electricity_meters?: Array<{ id: string; meter_number?: string; is_active?: boolean }> | { id: string; meter_number?: string; is_active?: boolean } | null;
      } | null
    )?.electricity_meters;
    const meterObj = Array.isArray(roomMeters) ? roomMeters[0] : roomMeters;
    const meterId = meterObj?.id ?? null;
    const meterNumber = meterObj?.meter_number ?? "Unassigned";

    let meterReading: {
      id: string;
      reading_date: string;
      previous_reading: number;
      current_reading: number;
      consumption_kwh: number | null;
      rate_per_kwh: number;
      amount: number;
    } | null = null;
    let latestClosingReading = 0;
    let newElectricityCharges: UtilityReadingForBilling[] = [];
    let outstandingElectricityCharges: UtilityReadingForBilling[] = [];

    if (meterId) {
      const { data: allReadings } = await supabase
        .from("meter_readings")
        .select(
          "id, billing_period, reading_date, previous_reading, current_reading, consumption_kwh, rate_per_kwh, amount, notes, billing_items(id, billing_records(id, bill_number, due_date, total_amount, amount_paid, balance, status, payments(amount, payment_date, notes)))",
        )
        .eq("meter_id", meterId)
        .order("reading_date", { ascending: false });

      const typedReadings = (allReadings ?? []) as unknown as Array<{
        id: string;
        billing_period: string;
        reading_date: string;
        previous_reading: number;
        current_reading: number;
        consumption_kwh: number | null;
        rate_per_kwh: number;
        amount: number;
        notes: string;
        billing_items: Array<{ id: string; billing_records: LinkedBillInfo | null }>;
      }>;

      const latestAny = typedReadings[0] ?? null;
      if (latestAny) {
        latestClosingReading = Number(latestAny.current_reading ?? 0);
      }

      const tracked: UtilityReadingForBilling[] = typedReadings.map((r) => {
        const linkedBill =
          (r.billing_items ?? []).find((bi) => bi.billing_records && bi.billing_records.status !== "void")
            ?.billing_records ?? null;
        let metaDue: string | null = null;
        try {
          const parsed = JSON.parse(r.notes || "{}") as { dueDate?: string };
          metaDue = parsed.dueDate ?? null;
        } catch {
          metaDue = null;
        }
        return {
          id: r.id,
          meterOrRoomLabel: meterNumber,
          readingDate: r.reading_date,
          previousReading: Number(r.previous_reading),
          currentReading: Number(r.current_reading),
          consumption: Number(r.consumption_kwh ?? 0),
          rate: Number(r.rate_per_kwh),
          amount: Number(r.amount),
          tracking: computeUtilityChargeStatus({
            chargeAmount: Number(r.amount),
            dueDate: metaDue || r.reading_date,
            linkedBill,
          }),
        };
      });

      const partitioned = partitionUtilityChargesForBilling(tracked);
      newElectricityCharges = partitioned.newCharges;
      outstandingElectricityCharges = partitioned.outstandingCharges;

      const periodMatch = typedReadings.find((r) => r.billing_period === periodKey) ?? null;
      const firstNew = newElectricityCharges[0]
        ? typedReadings.find((r) => r.id === newElectricityCharges[0]?.id) ?? null
        : null;
      meterReading = firstNew ?? periodMatch;
    } else {
      warnings.push("No electricity meter is assigned to this room. Assign a meter in Rooms or Electricity Meters.");
    }

    const defaultPrev = meterReading ? Number(meterReading.previous_reading) : latestClosingReading;
    const defaultCurr = meterReading ? Number(meterReading.current_reading) : latestClosingReading;
    const defaultRate = Number(meterReading?.rate_per_kwh ?? effectiveRates.electric ?? s?.electricity_rate ?? 0);

    if (meterId && newElectricityCharges.length === 0) {
      warnings.push(
        `No unbilled closing reading found yet. Previous reading loaded (${formatNumber(defaultPrev)} kWh) — enter the Current Reading below.`,
      );
    }

    // 3. Water mode & rate resolution (renter override -> room override -> global setting)
    const effectiveWaterMode: WaterBillingMode =
      renterPrefs.waterModeOverride ??
      roomWater?.waterMode ??
      ((s?.water_billing_mode ?? "fixed_per_renter") as WaterBillingMode);

    const effectiveWaterRate =
      renterPrefs.waterRateOverride ??
      roomWater?.waterRate ??
      effectiveRates.water ??
      Number(s?.water_rate ?? 0);

    const activeInRoom = (assignmentsQuery.data ?? []).filter((a) => a.room_id === assign.room_id).length || 1;

    let waterAmountOverride: number | null = null;
    let waterMeterReadingId: string | null = null;
    let waterCalculationNote = "";

    if (effectiveWaterMode === "fixed_per_renter") {
      waterCalculationNote = `${renterPrefs.numberOfOccupants} occupant(s) × ${formatPeso(effectiveWaterRate)}/head`;
    } else if (effectiveWaterMode === "fixed_per_room") {
      waterCalculationNote =
        activeInRoom > 1
          ? `${formatPeso(effectiveWaterRate)} room fee ÷ ${activeInRoom} renters`
          : `${formatPeso(effectiveWaterRate)} fixed room fee`;
    } else if (effectiveWaterMode === "metered") {
      const wm = (waterReadingsQuery.data ?? []).find(
        (r) => r.roomId === assign.room_id && r.billingPeriod === periodKey,
      );
      if (wm) {
        waterAmountOverride = wm.amount;
        waterMeterReadingId = wm.id;
        waterCalculationNote = `${formatNumber(wm.consumption)} m³ (${formatNumber(wm.previousReading)} → ${formatNumber(wm.currentReading)}) × ${formatPeso(wm.rate)}/m³`;
      } else {
        waterAmountOverride = 0;
        waterCalculationNote = "Missing water meter reading";
        warnings.push("No water meter reading found for this room and period (Water set to ₱0.00).");
      }
    } else {
      waterCalculationNote = "Included in monthly room rent";
    }

    // 4. Previous outstanding balance + initial balance if no bills yet
    const [{ data: prevBills }, { count: totalPriorBills }] = await Promise.all([
      supabase
        .from("billing_records")
        .select("id, bill_number, billing_period, due_date, water_amount, total_amount, amount_paid, balance, status, payments(amount, payment_date, notes)")
        .eq("renter_id", assign.renter_id)
        .in("status", ["unpaid", "partial", "overdue"])
        .neq("billing_period", periodKey),
      supabase
        .from("billing_records")
        .select("id", { count: "exact", head: true })
        .eq("renter_id", assign.renter_id)
        .neq("status", "void"),
    ]);

    const prevBalanceSum =
      (prevBills ?? []).reduce((sum, b) => sum + Math.max(0, Number(b.balance ?? 0)), 0) +
      ((totalPriorBills ?? 0) === 0 ? renterPrefs.initialBalance : 0);

    const outstandingWaterCharges = (prevBills ?? [])
      .filter((b) => Number(b.water_amount ?? 0) > 0)
      .map((b) => {
        const tracking = computeUtilityChargeStatus({
          chargeAmount: Number(b.water_amount),
          dueDate: b.due_date,
          linkedBill: b as unknown as LinkedBillInfo,
        });
        return {
          billId: b.id,
          billNumber: b.bill_number,
          readingDate: b.billing_period,
          originalCharge: tracking.amount,
          amountPaid: tracking.amountPaid,
          remainingBalance: tracking.remainingBalance,
        };
      })
      .filter((w) => w.remainingBalance > 0);

    const uninvoicedElecTotal = newElectricityCharges.reduce((s, r) => s + r.amount, 0);
    const uninvoicedElecKwh = newElectricityCharges.reduce((s, r) => s + r.consumption, 0);
    const elecCalc = computeElectricityReading({
      previousReading: defaultPrev,
      currentReading: defaultCurr,
      ratePerKwh: defaultRate,
    });

    const headsCount = Math.max(0, Number(renterPrefs.numberOfOccupants ?? 1));
    const garbageDisposalRate = Math.max(0, effectiveRates.garbageDisposal);
    const garbageDisposalAmount = Number((headsCount * garbageDisposalRate).toFixed(2));
    const monthNumber = (totalPriorBills ?? 0) + 1;

    const breakdown = computeMonthlyBillBreakdown({
      monthlyRent: effectiveMonthlyRent,
      electricityKwh: newElectricityCharges.length > 1 ? uninvoicedElecKwh : elecCalc.consumptionKwh,
      electricityRate: defaultRate,
      electricityAmountOverride: newElectricityCharges.length > 1 ? uninvoicedElecTotal : elecCalc.amount,
      waterMode: effectiveWaterMode,
      waterRate: effectiveWaterRate,
      waterAmountOverride,
      renterOccupants: headsCount,
      activeOccupantsInRoom: activeInRoom,
      internetFee: renterPrefs.internetFee,
      internetBillingType: renterPrefs.internetBillingType,
      previousBalance: prevBalanceSum,
      otherAmount: extraOther,
    });

    const appliedRates: AppliedRatesSnapshot = {
      rental: breakdown.rentAmount,
      electric: defaultRate,
      water: effectiveWaterRate,
      garbageDisposal: garbageDisposalRate,
      resolvedForDate: periodInfo.periodStart,
    };

    const waterModeLabel = WATER_MODES.find((m) => m.value === effectiveWaterMode)?.label ?? effectiveWaterMode;
    const renterObj = assign.renters as { full_name?: string } | null;
    const roomObj = assign.rooms as { room_number?: string } | null;

    return {
      assignmentId: assign.id,
      renterId: assign.renter_id,
      roomId: assign.room_id,
      renterName: renterObj?.full_name ?? "Renter",
      roomNumber: roomObj?.room_number ?? "—",
      moveInDate: assign.start_date,
      billingPeriodKey: periodKey,
      periodStart: periodInfo.periodStart,
      periodEnd: periodInfo.periodEnd,
      coverageMonth: formatCoverageMonth(periodInfo.periodStart),
      monthNumber,
      periodLabel: periodInfo.periodLabel,
      dueDate: periodInfo.dueDate,
      occupants: headsCount,
      headsCount,
      garbageDisposalRate,
      garbageDisposalAmount,
      appliedRates,
      internetFee: renterPrefs.internetFee,
      internetBillingType: renterPrefs.internetBillingType,
      waterMode: effectiveWaterMode,
      waterModeLabel,
      waterCalculationNote,
      meterId,
      meterNumber,
      electricityPrev: defaultPrev,
      electricityCurr: defaultCurr,
      electricityRate: defaultRate,
      electricityMeterReadingId: newElectricityCharges[0]?.id ?? null,
      activeOccupantsInRoom: activeInRoom,
      waterRateUsed: effectiveWaterRate,
      waterAmountOverride,
      waterMeterReadingId,
      newElectricityCharges,
      outstandingElectricityCharges,
      outstandingWaterCharges,
      warnings,
      duplicateExists: Boolean(existingBill),
      breakdown,
    };
  }

  async function handlePrepareBilling() {
    if (!selectedItem) {
      toast.error("Select an active renter & room first.");
      return;
    }
    const result = await prepareForAssignment(selectedItem.assignment, selectedItem.dueDate, Number(otherAmount) || 0);
    setPrepared(result);
  }

  function updatePreparedElectricity(nextCurr: number, nextRate: number) {
    setPrepared((prev) => {
      if (!prev) return prev;
      const safePrev = Math.max(0, prev.electricityPrev);
      const safeCurr = Number.isFinite(nextCurr) ? nextCurr : safePrev;
      const safeRate = Number.isFinite(nextRate) && nextRate >= 0 ? nextRate : prev.electricityRate;
      const isValidRange = safeCurr >= safePrev && safeCurr >= 0;
      const elecCalc = isValidRange
        ? computeElectricityReading({ previousReading: safePrev, currentReading: safeCurr, ratePerKwh: safeRate })
        : { consumptionKwh: 0, amount: 0 };

      const breakdown = computeMonthlyBillBreakdown({
        monthlyRent: prev.breakdown.rentAmount,
        electricityKwh: elecCalc.consumptionKwh,
        electricityRate: safeRate,
        electricityAmountOverride: elecCalc.amount,
        waterMode: prev.waterMode,
        waterRate: prev.waterRateUsed,
        waterAmountOverride: prev.headsCount === 0 ? 0 : prev.waterAmountOverride,
        renterOccupants: Math.max(1, prev.headsCount),
        activeOccupantsInRoom: prev.activeOccupantsInRoom,
        internetFee: prev.internetFee,
        internetBillingType: prev.internetBillingType,
        previousBalance: prev.breakdown.previousBalance,
        otherAmount: prev.breakdown.otherAmount,
      });

      return {
        ...prev,
        electricityCurr: safeCurr,
        electricityRate: safeRate,
        appliedRates: { ...prev.appliedRates, electric: safeRate },
        breakdown,
      };
    });
  }

  function updatePreparedHeads(nextHeadsRaw: number) {
    setPrepared((prev) => {
      if (!prev) return prev;
      const headsCount = Number.isFinite(nextHeadsRaw) ? Math.max(0, Math.floor(nextHeadsRaw)) : 0;
      const garbageDisposalAmount = Number((headsCount * prev.garbageDisposalRate).toFixed(2));
      const waterOverride =
        headsCount === 0 && prev.waterMode === "fixed_per_renter" ? 0 : prev.waterAmountOverride;
      const breakdown = computeMonthlyBillBreakdown({
        monthlyRent: prev.breakdown.rentAmount,
        electricityKwh: prev.breakdown.electricityKwh,
        electricityRate: prev.electricityRate,
        electricityAmountOverride: prev.breakdown.electricityAmount,
        waterMode: prev.waterMode,
        waterRate: prev.waterRateUsed,
        waterAmountOverride: waterOverride,
        renterOccupants: Math.max(1, headsCount),
        activeOccupantsInRoom: prev.activeOccupantsInRoom,
        internetFee: prev.internetFee,
        internetBillingType: prev.internetBillingType,
        previousBalance: prev.breakdown.previousBalance,
        otherAmount: prev.breakdown.otherAmount,
      });
      const waterCalculationNote =
        prev.waterMode === "fixed_per_renter"
          ? `${headsCount} head(s) × ${formatPeso(prev.waterRateUsed)}/head`
          : prev.waterCalculationNote;
      return {
        ...prev,
        occupants: headsCount,
        headsCount,
        garbageDisposalAmount,
        waterCalculationNote,
        breakdown,
      };
    });
  }

  const createBillMutation = useMutation({
    mutationFn: async () => {
      if (!prepared) throw new Error("Click PREPARE BILLING first.");
      if (prepared.duplicateExists) {
        throw new Error("A bill already exists for this renter and billing period.");
      }
      if (await isBillingPeriodDismissed(prepared.renterId, prepared.billingPeriodKey)) {
        throw new Error("This renter is dismissed from billing for this period. Restore them first if you want to generate a bill.");
      }
      if (!prepared.meterId) {
        throw new Error("Cannot create bill: no electricity meter is assigned to this room.");
      }
      const { amount: elecAmount } = computeElectricityReading({
        previousReading: prepared.electricityPrev,
        currentReading: prepared.electricityCurr,
        ratePerKwh: prepared.electricityRate,
      });

      let readingId = prepared.electricityMeterReadingId;
      if (!readingId) {
        const { data: savedReading, error: readErr } = await supabase
          .from("meter_readings")
          .upsert(
            {
              meter_id: prepared.meterId,
              billing_period: prepared.billingPeriodKey,
              reading_date: billingDate,
              previous_reading: prepared.electricityPrev,
              current_reading: prepared.electricityCurr,
              rate_per_kwh: prepared.electricityRate,
              amount: elecAmount,
            },
            { onConflict: "meter_id,billing_period" },
          )
          .select("id")
          .single();
        if (readErr) throw readErr;
        readingId = savedReading.id;
      }

      const b = prepared.breakdown;
      const otherCombined = Number((b.internetAmount + b.otherAmount).toFixed(2));
      const totalWithGarbage = Number((b.totalAmount + prepared.garbageDisposalAmount).toFixed(2));
      const billNumber = `INV-${billingDate.replace(/-/g, "")}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

      const { data: inserted, error } = await supabase
        .from("billing_records")
        .insert({
          bill_number: billNumber,
          renter_id: prepared.renterId,
          room_id: prepared.roomId,
          assignment_id: prepared.assignmentId,
          billing_period: prepared.billingPeriodKey,
          due_date: prepared.dueDate,
          month_number: prepared.monthNumber,
          period_start: prepared.periodStart,
          period_end: prepared.periodEnd,
          coverage_month: prepared.coverageMonth,
          heads_count: prepared.headsCount,
          rent_amount: b.rentAmount,
          electricity_amount: b.electricityAmount,
          water_amount: b.waterAmount,
          garbage_disposal_amount: prepared.garbageDisposalAmount,
          previous_balance: b.previousBalance,
          other_amount: otherCombined,
          total_amount: totalWithGarbage,
          meter_start: prepared.electricityPrev,
          meter_end: prepared.electricityCurr,
          kwh_used: b.electricityKwh,
          applied_rates: {
            ...prepared.appliedRates,
            lockedAt: new Date().toISOString(),
          },
          status: "unpaid",
          notes: notes.trim() || `Billing period: ${prepared.periodLabel}`,
        } as Record<string, unknown> as never)
        .select("id, bill_number")
        .single();

      if (error) {
        if (error.code === "23505") {
          throw new Error("Duplicate bill prevented: a bill already exists for this renter, room, and period.");
        }
        throw error;
      }

      const items: Array<{
        billing_record_id: string;
        item_type: string;
        description: string;
        quantity: number;
        unit_price: number;
        amount: number;
        meter_reading_id?: string | null;
      }> = [
        {
          billing_record_id: inserted.id,
          item_type: "rent",
          description: `Monthly Room Rent (Room ${prepared.roomNumber})`,
          quantity: 1,
          unit_price: b.rentAmount,
          amount: b.rentAmount,
        },
        {
          billing_record_id: inserted.id,
          item_type: "electricity",
          description: `Electricity (${prepared.meterNumber}: ${formatNumber(prepared.electricityPrev)} → ${formatNumber(prepared.electricityCurr)} = ${formatNumber(b.electricityKwh)} kWh)`,
          quantity: b.electricityKwh,
          unit_price: b.electricityRate,
          amount: b.electricityAmount,
          meter_reading_id: readingId,
        },
        {
          billing_record_id: inserted.id,
          item_type: "water",
          description: `Water (${prepared.waterModeLabel}: ${prepared.waterCalculationNote})`,
          quantity: 1,
          unit_price: b.waterAmount,
          amount: b.waterAmount,
        },
      ];

      if (prepared.garbageDisposalAmount > 0) {
        items.push({
          billing_record_id: inserted.id,
          item_type: "other",
          description: `Garbage Disposal (${prepared.headsCount} head(s) @ ${formatPeso(prepared.garbageDisposalRate)})`,
          quantity: prepared.headsCount,
          unit_price: prepared.garbageDisposalRate,
          amount: prepared.garbageDisposalAmount,
        });
      }
      if (b.internetAmount > 0) {
        items.push({
          billing_record_id: inserted.id,
          item_type: "other",
          description: "Monthly Internet Fee (Separate Charge)",
          quantity: 1,
          unit_price: b.internetAmount,
          amount: b.internetAmount,
        });
      }
      if (b.otherAmount !== 0) {
        items.push({
          billing_record_id: inserted.id,
          item_type: "other",
          description: "Other Authorized Charges",
          quantity: 1,
          unit_price: b.otherAmount,
          amount: b.otherAmount,
        });
      }
      if (b.previousBalance > 0) {
        items.push({
          billing_record_id: inserted.id,
          item_type: "previous_balance",
          description: "Previous Outstanding Balance",
          quantity: 1,
          unit_price: b.previousBalance,
          amount: b.previousBalance,
        });
      }

      const { error: itemsErr } = await supabase.from("billing_items").insert(items);
      if (itemsErr) throw itemsErr;

      await supabase.from("audit_logs").insert({
        action: "create_bill",
        entity_type: "billing_records",
        entity_id: inserted.id,
        new_data: {
          bill_number: inserted.bill_number,
          period_label: prepared.periodLabel,
          water_mode: prepared.waterMode,
          water_meter_reading_id: prepared.waterMeterReadingId,
          internet_amount: b.internetAmount,
          total_amount: b.totalAmount,
        },
      });

      return inserted;
    },
    onSuccess: (inserted) => {
      toast.success(`Bill ${inserted.bill_number} created and ready in Payment Collection`);
      setPrepared(null);
      setSelectedAssignmentId("");
      setOtherAmount("0");
      setNotes("");
      void queryClient.invalidateQueries({ queryKey: ["billing-records"] });
      void queryClient.invalidateQueries({ queryKey: ["all-bills-for-payments"] });
      void queryClient.invalidateQueries({ queryKey: ["meter-readings"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-bills"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-active-assignments"] });
      void queryClient.invalidateQueries({ queryKey: ["unread-notifications-count"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const batchDueMutation = useMutation({
    mutationFn: async () => {
      if (eligibleItems.length === 0) {
        throw new Error(`No renters are due on or before ${formatShortDate(billingDate)}.`);
      }
      let created = 0;
      let skipped = 0;
      for (const item of eligibleItems) {
        if (await isBillingPeriodDismissed(item.assignment.renter_id, item.billingPeriodKey)) {
          skipped++;
          continue;
        }
        const prep = await prepareForAssignment(item.assignment, item.dueDate, 0);
        if (prep.duplicateExists) {
          skipped++;
          continue;
        }
        const b = prep.breakdown;
        const totalWithGarbage = Number((b.totalAmount + prep.garbageDisposalAmount).toFixed(2));
        const billNumber = `INV-${billingDate.replace(/-/g, "")}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
        const { data: inserted, error } = await supabase
          .from("billing_records")
          .insert({
            bill_number: billNumber,
            renter_id: prep.renterId,
            room_id: prep.roomId,
            assignment_id: prep.assignmentId,
            billing_period: prep.billingPeriodKey,
            due_date: prep.dueDate,
            month_number: prep.monthNumber,
            period_start: prep.periodStart,
            period_end: prep.periodEnd,
            coverage_month: prep.coverageMonth,
            heads_count: prep.headsCount,
            rent_amount: b.rentAmount,
            electricity_amount: b.electricityAmount,
            water_amount: b.waterAmount,
            garbage_disposal_amount: prep.garbageDisposalAmount,
            previous_balance: b.previousBalance,
            other_amount: b.internetAmount,
            total_amount: totalWithGarbage,
            meter_start: prep.electricityPrev,
            meter_end: prep.electricityCurr,
            kwh_used: b.electricityKwh,
            applied_rates: {
              ...prep.appliedRates,
              lockedAt: new Date().toISOString(),
            },
            status: "unpaid",
            notes: `Due-date batch bill (${prep.periodLabel})`,
          } as Record<string, unknown> as never)
          .select("id")
          .single();

        if (error) {
          if (error.code === "23505") {
            skipped++;
            continue;
          }
          throw error;
        }

        const items = [
          {
            billing_record_id: inserted.id,
            item_type: "rent",
            description: `Monthly Room Rent (Room ${prep.roomNumber})`,
            quantity: 1,
            unit_price: b.rentAmount,
            amount: b.rentAmount,
          },
          {
            billing_record_id: inserted.id,
            item_type: "electricity",
            description: `Electricity (${formatNumber(b.electricityKwh)} kWh)`,
            quantity: b.electricityKwh,
            unit_price: b.electricityRate,
            amount: b.electricityAmount,
            meter_reading_id: prep.electricityMeterReadingId,
          },
          {
            billing_record_id: inserted.id,
            item_type: "water",
            description: `Water (${prep.waterModeLabel}: ${prep.waterCalculationNote})`,
            quantity: 1,
            unit_price: b.waterAmount,
            amount: b.waterAmount,
          },
        ];
        if (prep.garbageDisposalAmount > 0) {
          items.push({
            billing_record_id: inserted.id,
            item_type: "other",
            description: `Garbage Disposal (${prep.headsCount} head(s) @ ${formatPeso(prep.garbageDisposalRate)})`,
            quantity: prep.headsCount,
            unit_price: prep.garbageDisposalRate,
            amount: prep.garbageDisposalAmount,
            meter_reading_id: null,
          });
        }
      if (b.internetAmount > 0) {
          items.push({
            billing_record_id: inserted.id,
            item_type: "other",
            description: "Monthly Internet Fee (Separate Charge)",
            quantity: 1,
            unit_price: b.internetAmount,
            amount: b.internetAmount,
            meter_reading_id: null,
          });
        }
        if (b.previousBalance > 0) {
          items.push({
            billing_record_id: inserted.id,
            item_type: "previous_balance",
            description: "Previous Outstanding Balance",
            quantity: 1,
            unit_price: b.previousBalance,
            amount: b.previousBalance,
            meter_reading_id: null,
          });
        }
        await supabase.from("billing_items").insert(items);
        created++;
      }
      return { created, skipped };
    },
    onSuccess: ({ created, skipped }) => {
      toast.success(`Generated ${created} due bill(s)${skipped > 0 ? `, ${skipped} already existed` : ""}`);
      void queryClient.invalidateQueries({ queryKey: ["billing-records"] });
      void queryClient.invalidateQueries({ queryKey: ["all-bills-for-payments"] });
      void queryClient.invalidateQueries({ queryKey: ["meter-readings"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-bills"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-active-assignments"] });
      void queryClient.invalidateQueries({ queryKey: ["unread-notifications-count"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const dismissMutation = useMutation({
    mutationFn: async () => {
      if (!removeCandidate) throw new Error("No renter selected for removal.");
      return dismissPendingBilling({
        renterId: removeCandidate.renterId,
        billingPeriod: removeCandidate.billingPeriodKey,
        dueDate: removeCandidate.dueDate,
        roomId: removeCandidate.roomId,
        renterName: removeCandidate.renterName,
        roomNumber: removeCandidate.roomNumber,
        periodLabel: removeCandidate.periodLabel,
      });
    },
    onSuccess: (res) => {
      if (removeCandidate) {
        if (selectedAssignmentId === removeCandidate.key) {
          setSelectedAssignmentId("");
          setPrepared(null);
        }
        toast.success(
          res.created
            ? `${removeCandidate.renterName} removed from pending billing for ${removeCandidate.periodLabel}.`
            : `${removeCandidate.renterName} is already dismissed for this period.`,
        );
      }
      setRemoveCandidate(null);
      void queryClient.invalidateQueries({ queryKey: ["billing-dismissals"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const restoreMutation = useMutation({
    mutationFn: (params: { renterId: string; billingPeriod: string }) => restorePendingBilling(params),
    onSuccess: () => {
      toast.success("Pending billing candidate restored");
      void queryClient.invalidateQueries({ queryKey: ["billing-dismissals"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const voidMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("billing_records").update({ status: "void" }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Bill voided");
      void queryClient.invalidateQueries({ queryKey: ["billing-records"] });
      void queryClient.invalidateQueries({ queryKey: ["all-bills-for-payments"] });
      void queryClient.invalidateQueries({ queryKey: ["meter-readings"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-bills"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-active-assignments"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (billsQuery.data ?? []).filter((b) => {
      const st = formatBillStatusLabel(b.status, b.due_date);
      if (statusFilter === "all" && b.status === "void") return false;
      if (statusFilter === "void" && b.status !== "void") return false;
      if (statusFilter === "unpaid" && st.tone !== "unpaid") return false;
      if (statusFilter === "partial" && st.tone !== "partial") return false;
      if (statusFilter === "paid" && st.tone !== "paid") return false;
      if (statusFilter === "overdue" && st.tone !== "overdue") return false;
      if (!q) return true;
      const renter = (b.renters as { full_name?: string } | null)?.full_name ?? "";
      const room = (b.rooms as { room_number?: string } | null)?.room_number ?? "";
      return (
        b.bill_number.toLowerCase().includes(q) ||
        renter.toLowerCase().includes(q) ||
        room.toLowerCase().includes(q)
      );
    });
  }, [billsQuery.data, search, statusFilter]);

  function handleCreateSubmit(e: FormEvent) {
    e.preventDefault();
    createBillMutation.mutate();
  }

  return (
    <div className="space-y-6">
      {/* Billing Preparation Workspace */}
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <FileText className="size-5 text-primary" /> Prepare Monthly Rental Bill
            </CardTitle>
            <CardDescription>
              Select an active renter due for the chosen billing date, review actual utility readings, and create the invoice.
            </CardDescription>
          </div>
          <Button
            variant="outline"
            onClick={() => batchDueMutation.mutate()}
            disabled={batchDueMutation.isPending || eligibleItems.length === 0}
          >
            <Sparkles className="mr-1.5 size-4" />
            {batchDueMutation.isPending
              ? "Generating..."
              : `Auto-Generate Due Bills (${eligibleItems.length})`}
          </Button>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 md:grid-cols-12">
            <div className="space-y-1.5 md:col-span-3">
              <Label htmlFor="b-date">Billing Date (Asia/Manila)</Label>
              <Input
                id="b-date"
                type="date"
                value={billingDate}
                onChange={(e) => {
                  setBillingDate(e.target.value);
                  setSelectedAssignmentId("");
                  setPrepared(null);
                }}
              />
              <label className="flex items-center gap-2 pt-1 text-xs text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={showAllActive}
                  onChange={(e) => {
                    setShowAllActive(e.target.checked);
                    setSelectedAssignmentId("");
                    setPrepared(null);
                  }}
                />
                Show all active renters (override due-date filter)
              </label>
            </div>

            <div className="space-y-1.5 md:col-span-5">
              <Label>Select Active Renter & Room</Label>
              <Popover open={comboOpen} onOpenChange={setComboOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    role="combobox"
                    aria-expanded={comboOpen}
                    className="w-full justify-between font-normal"
                  >
                    {selectedItem ? (
                      <span className="truncate">
                        {(selectedItem.assignment.renters as { full_name?: string } | null)?.full_name} — Room{" "}
                        {(selectedItem.assignment.rooms as { room_number?: string } | null)?.room_number} (
                        {formatPeso(Number(selectedItem.assignment.monthly_rent))}) ·{" "}
                        {selectedItem.dueStatus === "overdue" ? "OVERDUE" : selectedItem.dueStatus === "due_today" ? "DUE TODAY" : "UPCOMING"}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">
                        {eligibleItems.length === 0
                          ? `No renters due on or before ${formatShortDate(billingDate)}`
                          : "Select Active Renter & Room..."}
                      </span>
                    )}
                    <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[460px] p-0" align="start">
                  <Command>
                    <CommandInput placeholder="Search renter name or room..." />
                    <CommandList>
                      <CommandEmpty>No eligible active renters found for this date.</CommandEmpty>
                      <CommandGroup>
                        {eligibleItems.map((item) => {
                          const a = item.assignment;
                          const rName = (a.renters as { full_name?: string } | null)?.full_name ?? "Renter";
                          const rmNum = (a.rooms as { room_number?: string } | null)?.room_number ?? "—";
                          const dueBadge =
                            item.dueStatus === "overdue"
                              ? "Overdue"
                              : item.dueStatus === "due_today"
                                ? "Due Today"
                                : "Upcoming";
                          return (
                            <CommandItem
                              key={item.key}
                              value={`${rName} Room ${rmNum} ${item.periodLabel}`}
                              onSelect={() => {
                                setSelectedAssignmentId(item.key);
                                setPrepared(null);
                                setComboOpen(false);
                              }}
                            >
                              <Check
                                className={cn(
                                  "mr-2 size-4",
                                  selectedAssignmentId === item.key ? "opacity-100" : "opacity-0",
                                )}
                              />
                              <div className="flex flex-1 flex-col text-xs">
                                <div className="flex items-center justify-between font-semibold">
                                  <span>
                                    {rName} · Room {rmNum}
                                  </span>
                                  <span>{formatPeso(Number(a.monthly_rent))}</span>
                                </div>
                                <div className="text-muted-foreground">
                                  Period: {item.periodLabel} · Due: {formatShortDate(item.dueDate)} ·{" "}
                                  <span className={item.dueStatus === "overdue" ? "font-semibold text-rose-500" : "font-semibold text-amber-500"}>
                                    {dueBadge}
                                  </span>
                                </div>
                              </div>
                            </CommandItem>
                          );
                        })}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>

            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="b-other">Other Charges (₱)</Label>
              <Input
                id="b-other"
                type="number"
                step="0.01"
                value={otherAmount}
                onChange={(e) => setOtherAmount(e.target.value)}
              />
            </div>

            <div className="flex items-end md:col-span-2">
              <Button
                type="button"
                className="w-full"
                onClick={handlePrepareBilling}
                disabled={!selectedItem}
              >
                <Plus className="mr-1.5 size-4" /> PREPARE BILLING
              </Button>
            </div>
          </div>

          {/* Visible Eligible Due & Overdue Renters Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Due & Overdue Renters Needing Billing ({eligibleItems.length})
              </p>
            </div>
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Renter</TableHead>
                    <TableHead>Room</TableHead>
                    <TableHead>Move-in Date</TableHead>
                    <TableHead>Billing Due Date</TableHead>
                    <TableHead>Billing Period</TableHead>
                    <TableHead>Monthly Rent</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {eligibleItems.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="py-6 text-center text-xs text-muted-foreground">
                        No unbilled due or overdue renters for {formatShortDate(billingDate)}.
                      </TableCell>
                    </TableRow>
                  ) : (
                    eligibleItems.map((item) => {
                      const a = item.assignment;
                      const rName = (a.renters as { full_name?: string } | null)?.full_name ?? "Renter";
                      const rmNum = (a.rooms as { room_number?: string } | null)?.room_number ?? "—";
                      return (
                        <TableRow key={item.key} className={item.dueStatus === "overdue" ? "bg-rose-500/5" : ""}>
                          <TableCell className="font-semibold">{rName}</TableCell>
                          <TableCell>Room {rmNum}</TableCell>
                          <TableCell>{formatShortDate(a.start_date)}</TableCell>
                          <TableCell>{formatShortDate(item.dueDate)}</TableCell>
                          <TableCell className="text-xs">{item.periodLabel}</TableCell>
                          <TableCell className="font-medium">{formatPeso(Number(a.monthly_rent))}</TableCell>
                          <TableCell>
                            <Badge variant={item.dueStatus === "overdue" ? "destructive" : "secondary"}>
                              {item.dueStatus === "overdue"
                                ? "Overdue"
                                : item.dueStatus === "due_today"
                                  ? "Due Today"
                                  : "Upcoming"}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                onClick={async () => {
                                  setSelectedAssignmentId(item.key);
                                  const res = await prepareForAssignment(a, item.dueDate, Number(otherAmount) || 0);
                                  setPrepared(res);
                                }}
                              >
                                Prepare Billing
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="text-destructive hover:text-destructive"
                                onClick={() =>
                                  setRemoveCandidate({
                                    key: item.key,
                                    renterId: a.renter_id,
                                    renterName: rName,
                                    roomId: a.room_id,
                                    roomNumber: rmNum,
                                    billingPeriodKey: item.billingPeriodKey,
                                    dueDate: item.dueDate,
                                    periodLabel: item.periodLabel,
                                  })
                                }
                              >
                                <X className="mr-1 size-3.5" /> Remove
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </div>

          {/* Prepared Bill Breakdown Preview */}
          {prepared && (
            <form onSubmit={handleCreateSubmit} className="rounded-xl border-2 border-primary/30 bg-card p-5 space-y-4">
              {prepared.warnings.length > 0 && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200 space-y-1">
                  {prepared.warnings.map((w, i) => (
                    <p key={i} className="flex items-center gap-2 font-medium">
                      <AlertTriangle className="size-4 shrink-0" /> {w}
                    </p>
                  ))}
                </div>
              )}

              <div className="flex flex-col gap-2 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-primary">
                    ABL BOARDING HOUSE — MONTHLY RENTAL BILL
                  </p>
                  <h3 className="text-lg font-bold">
                    {prepared.renterName} · Room {prepared.roomNumber}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Move-in Date: <strong>{formatShortDate(prepared.moveInDate)}</strong> · Monthly Rent:{" "}
                    <strong>{formatPeso(prepared.breakdown.rentAmount)}</strong>
                  </p>
                </div>
                <div className="text-xs sm:text-right">
                  <p>
                    <span className="text-muted-foreground">Billing Period:</span>{" "}
                    <strong>{prepared.periodLabel}</strong>
                  </p>
                  <p>
                    <span className="text-muted-foreground">Due Date:</span>{" "}
                    <strong>{formatShortDate(prepared.dueDate)}</strong>
                  </p>
                </div>
              </div>

              {/* Editable Electricity Meter & Closing Reading */}
              <div className="rounded-lg border border-border bg-muted/30 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Electricity Meter ({prepared.meterNumber})
                  </p>
                  {prepared.electricityCurr < prepared.electricityPrev && (
                    <span className="text-xs font-semibold text-destructive">
                      Current reading cannot be lower than previous ({formatNumber(prepared.electricityPrev)} kWh)
                    </span>
                  )}
                </div>
                <div className="grid gap-3 sm:grid-cols-4">
                  <div className="space-y-1">
                    <Label className="text-xs">Previous Reading (kWh)</Label>
                    <Input value={String(prepared.electricityPrev)} disabled className="bg-muted" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="prep-curr" className="text-xs">Current / Closing Reading (kWh) *</Label>
                    <Input
                      id="prep-curr"
                      type="number"
                      step="0.001"
                      min={prepared.electricityPrev}
                      value={String(prepared.electricityCurr)}
                      disabled={Boolean(prepared.electricityMeterReadingId)}
                      onChange={(e) => updatePreparedElectricity(Number(e.target.value), prepared.electricityRate)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="prep-rate" className="text-xs">Rate (₱/kWh)</Label>
                    <Input
                      id="prep-rate"
                      type="number"
                      step="0.01"
                      min="0"
                      value={String(prepared.electricityRate)}
                      disabled={Boolean(prepared.electricityMeterReadingId)}
                      onChange={(e) => updatePreparedElectricity(prepared.electricityCurr, Number(e.target.value))}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Consumption & Amount</Label>
                    <div className="flex h-9 items-center justify-between rounded-md border border-border bg-background px-3 text-xs font-semibold">
                      <span>{formatNumber(prepared.breakdown.electricityKwh)} kWh</span>
                      <span className="text-primary">{formatPeso(prepared.breakdown.electricityAmount)}</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span>A. Monthly Room Rent</span>
                  <span className="font-medium">{formatPeso(prepared.breakdown.rentAmount)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">
                    B. New Electricity Charges ({prepared.meterNumber} · {formatNumber(prepared.breakdown.electricityKwh)} kWh @{" "}
                    {formatPeso(prepared.breakdown.electricityRate)}/kWh)
                  </span>
                  <span className="font-medium">{formatPeso(prepared.breakdown.electricityAmount)}</span>
                </div>
                {prepared.outstandingElectricityCharges.length > 0 && (
                  <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-2.5 text-xs space-y-1">
                    <p className="font-semibold text-amber-700 dark:text-amber-300">
                      C. Outstanding Electricity (Already Invoiced — Not Duplicated)
                    </p>
                    {prepared.outstandingElectricityCharges.map((oe) => (
                      <div key={oe.id} className="flex justify-between text-muted-foreground">
                        <span>
                          Reading {formatShortDate(oe.readingDate)} (Orig: {formatPeso(oe.amount)}, Paid: {formatPeso(oe.tracking.amountPaid)})
                        </span>
                        <span className="font-semibold text-foreground">{formatPeso(oe.tracking.remainingBalance)}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-muted-foreground">
                    D. New Water Charges ({prepared.waterModeLabel}: {prepared.waterCalculationNote})
                  </span>
                  <span className="font-medium">{formatPeso(prepared.breakdown.waterAmount)}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <span>Garbage Disposal ({formatPeso(prepared.garbageDisposalRate)}/head)</span>
                    <Label htmlFor="prep-heads" className="text-xs">Heads:</Label>
                    <Input
                      id="prep-heads"
                      type="number"
                      min="0"
                      className="h-7 w-16 text-xs"
                      value={String(prepared.headsCount)}
                      onChange={(e) => updatePreparedHeads(Number(e.target.value))}
                    />
                  </div>
                  <span className="font-medium">{formatPeso(prepared.garbageDisposalAmount)}</span>
                </div>
                {prepared.outstandingWaterCharges.length > 0 && (
                  <div className="rounded-md border border-sky-500/30 bg-sky-500/5 p-2.5 text-xs space-y-1">
                    <p className="font-semibold text-sky-700 dark:text-sky-300">
                      E. Outstanding Water (Already Invoiced — Not Duplicated)
                    </p>
                    {prepared.outstandingWaterCharges.map((ow) => (
                      <div key={ow.billId} className="flex justify-between text-muted-foreground">
                        <span>
                          {ow.billNumber} · {formatShortDate(ow.readingDate)} (Orig: {formatPeso(ow.originalCharge)}, Paid: {formatPeso(ow.amountPaid)})
                        </span>
                        <span className="font-semibold text-foreground">{formatPeso(ow.remainingBalance)}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-muted-foreground">
                    F. Internet & Other Charges ({prepared.internetBillingType === "separate" ? "Internet Separate" : "Internet Included"})
                  </span>
                  <span className="font-medium">
                    {formatPeso(prepared.breakdown.internetAmount + prepared.breakdown.otherAmount)}
                  </span>
                </div>

                <div className="border-t border-border pt-2 flex justify-between font-semibold">
                  <span>Subtotal (New Cycle Charges)</span>
                  <span>{formatPeso(prepared.breakdown.subtotalAmount + prepared.garbageDisposalAmount)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Previous Outstanding Balance (Includes C & E)</span>
                  <span className="font-medium">{formatPeso(prepared.breakdown.previousBalance)}</span>
                </div>
                <div className="border-t border-border pt-2 flex justify-between text-base font-extrabold text-primary">
                  <span>G. GRAND TOTAL PAYABLE</span>
                  <span>{formatPeso(prepared.breakdown.totalAmount + prepared.garbageDisposalAmount)}</span>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="b-notes">Billing Notes (optional)</Label>
                <Textarea id="b-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
              </div>

              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setPrepared(null)}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={
                    createBillMutation.isPending ||
                    prepared.duplicateExists ||
                    !prepared.meterId ||
                    prepared.electricityCurr < prepared.electricityPrev
                  }
                >
                  {createBillMutation.isPending ? "Creating Bill..." : "CREATE BILL"}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      {/* Generated Bills List */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Generated Invoices</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-56 flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search invoice, renter, room..."
                className="pl-9"
              />
            </div>
            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}>
              <SelectTrigger className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="unpaid">Unpaid</SelectItem>
                <SelectItem value="partial">Partially Paid</SelectItem>
                <SelectItem value="paid">Fully Paid</SelectItem>
                <SelectItem value="overdue">Overdue</SelectItem>
                <SelectItem value="void">Void / Obsolete</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Invoice No.</TableHead>
                  <TableHead>Renter</TableHead>
                  <TableHead>Room</TableHead>
                  <TableHead>Move-in Date</TableHead>
                  <TableHead>Period</TableHead>
                  <TableHead>Due Date</TableHead>
                  <TableHead>Total Due</TableHead>
                  <TableHead>Paid</TableHead>
                  <TableHead>Balance</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={11} className="py-8 text-center text-muted-foreground">
                      No billing records found.
                    </TableCell>
                  </TableRow>
                ) : (
                  filtered.map((b) => {
                    const st = formatBillStatusLabel(b.status, b.due_date);
                    const moveIn = (b.room_assignments as { start_date?: string } | null)?.start_date ?? "";
                    return (
                      <TableRow key={b.id}>
                        <TableCell className="font-mono text-xs">{b.bill_number}</TableCell>
                        <TableCell className="font-medium">
                          {(b.renters as { full_name?: string } | null)?.full_name ?? "—"}
                        </TableCell>
                        <TableCell>Room {(b.rooms as { room_number?: string } | null)?.room_number ?? "—"}</TableCell>
                        <TableCell>{moveIn ? formatShortDate(moveIn) : "—"}</TableCell>
                        <TableCell>{formatShortDate(b.billing_period)}</TableCell>
                        <TableCell>{b.due_date ? formatShortDate(b.due_date) : "—"}</TableCell>
                        <TableCell className="font-semibold">{formatPeso(Number(b.total_amount))}</TableCell>
                        <TableCell>{formatPeso(Number(b.amount_paid))}</TableCell>
                        <TableCell className="font-semibold">{formatPeso(Number(b.balance ?? 0))}</TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              st.tone === "paid"
                                ? "default"
                                : st.tone === "overdue"
                                  ? "destructive"
                                  : "secondary"
                            }
                          >
                            {st.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            <Button
                              size="icon"
                              variant="ghost"
                              title="Print Billing Summary"
                              onClick={() => {
                                const row = b as unknown as {
                                  id: string;
                                  bill_number: string;
                                  billing_period: string;
                                  due_date: string | null;
                                  period_start?: string | null;
                                  period_end?: string | null;
                                  coverage_month?: string;
                                  heads_count?: number;
                                  rent_amount: number;
                                  electricity_amount: number;
                                  water_amount: number;
                                  garbage_disposal_amount?: number;
                                  previous_balance: number;
                                  other_amount: number;
                                  total_amount: number;
                                  amount_paid: number;
                                  balance: number | null;
                                  meter_start?: number | null;
                                  meter_end?: number | null;
                                  kwh_used?: number | null;
                                  applied_rates?: Partial<AppliedRatesSnapshot> | null;
                                  created_at?: string;
                                  status: string;
                                  renters?: { full_name?: string; mobile?: string } | null;
                                  rooms?: { room_number?: string } | null;
                                  room_assignments?: { start_date?: string } | null;
                                  billing_items?: Array<{ item_type: string; quantity: number; unit_price: number; amount: number }>;
                                };
                                const s = settingsQuery.data;
                                const g = (s ?? {}) as unknown as Partial<GcashSettings>;
                                const elecItem = row.billing_items?.find((i) => i.item_type === "electricity");
                                const kwh = row.kwh_used ?? (elecItem ? Number(elecItem.quantity) : null);
                                const elecRate = Number(row.applied_rates?.electric ?? elecItem?.unit_price ?? s?.electricity_rate ?? 0);
                                const heads = Number(row.heads_count ?? 1);
                                const garbageAmt = Number(row.garbage_disposal_amount ?? 0);
                                const waterRate = Number(row.applied_rates?.water ?? (heads > 0 ? Number(row.water_amount) / heads : 0));
                                const garbageRate = Number(row.applied_rates?.garbageDisposal ?? (heads > 0 ? garbageAmt / heads : 0));
                                const totalCharges =
                                  Number(row.electricity_amount) +
                                  Number(row.water_amount) +
                                  garbageAmt +
                                  Number(row.other_amount ?? 0);
                                const remBal = Math.max(0, Number(row.balance ?? Number(row.total_amount) - Number(row.amount_paid)));
                                const periodLabel =
                                  row.period_start && row.period_end
                                    ? `${formatShortDate(row.period_start)} – ${formatShortDate(row.period_end)}`
                                    : formatShortDate(row.billing_period);

                                setPrintStatement({
                                  billNumber: row.bill_number,
                                  issuedAt: row.created_at ?? new Date().toISOString(),
                                  billingPeriodLabel: periodLabel,
                                  coverageMonth: row.coverage_month || formatCoverageMonth(row.period_start || row.billing_period),
                                  roomNumber: row.rooms?.room_number ?? "—",
                                  renterName: row.renters?.full_name ?? "Renter",
                                  ...(row.renters?.mobile ? { renterMobile: row.renters.mobile } : {}),
                                  ...(row.room_assignments?.start_date ? { moveInDate: row.room_assignments.start_date } : {}),
                                  ...(row.due_date ? { dueDate: row.due_date } : {}),
                                  boardingHouseName: s?.boarding_house_name ?? "ABL Boarding House",
                                  ...(s?.address ? { boardingHouseAddress: s.address } : {}),
                                  ...(s?.owner_mobile ? { boardingHouseMobile: s.owner_mobile } : {}),
                                  ...(s?.receipt_footer ? { receiptFooter: s.receipt_footer } : {}),
                                  meterStart: row.meter_start ?? null,
                                  meterEnd: row.meter_end ?? null,
                                  kwhUsed: kwh,
                                  meterNotYetRead: kwh === null && Number(row.electricity_amount) === 0,
                                  headsCount: heads,
                                  rentAmount: Number(row.rent_amount),
                                  electricityRate: elecRate,
                                  electricityAmount: Number(row.electricity_amount),
                                  waterRate,
                                  waterAmount: Number(row.water_amount),
                                  garbageDisposalRate: garbageRate,
                                  garbageDisposalAmount: garbageAmt,
                                  otherAmount: Number(row.other_amount ?? 0),
                                  previousBalance: Number(row.previous_balance ?? 0),
                                  totalCharges,
                                  totalDue: Number(row.total_amount),
                                  totalPaid: Number(row.amount_paid),
                                  remainingBalance: remBal,
                                  paymentStatus: st.label,
                                  gcashEnabled: Boolean(g.gcash_enabled),
                                  ...(g.gcash_account_name ? { gcashAccountName: g.gcash_account_name } : {}),
                                  ...(g.gcash_mobile_number ? { gcashMobileNumber: g.gcash_mobile_number } : {}),
                                  ...(g.gcash_qr_path ? { gcashQrPath: g.gcash_qr_path } : {}),
                                });
                              }}
                            >
                              <Printer className="size-4" />
                            </Button>
                            {b.status !== "void" && Number(b.amount_paid) === 0 && (
                              <Button
                                size="icon"
                                variant="ghost"
                                onClick={() => voidMutation.mutate(b.id)}
                                title="Void bill"
                              >
                                <Ban className="size-4 text-destructive" />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {(dismissalsQuery.data ?? []).length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Dismissed Pending Bills ({(dismissalsQuery.data ?? []).length})</CardTitle>
            <CardDescription>
              Renters removed from pending billing for a specific period. Restore any entry to make it eligible again.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Renter</TableHead>
                    <TableHead>Room</TableHead>
                    <TableHead>Billing Period</TableHead>
                    <TableHead>Dismissed By</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(dismissalsQuery.data ?? []).map((d) => (
                    <TableRow key={buildDismissalKey(d.renterId, d.billingPeriod)}>
                      <TableCell className="font-medium">{d.renterName}</TableCell>
                      <TableCell>Room {d.roomNumber}</TableCell>
                      <TableCell className="text-xs">{d.periodLabel}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {d.dismissedBy} &bull; {new Date(d.dismissedAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={restoreMutation.isPending}
                          onClick={() => restoreMutation.mutate({ renterId: d.renterId, billingPeriod: d.billingPeriod })}
                        >
                          <RotateCcw className="mr-1.5 size-3.5" /> Restore
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      <Dialog open={Boolean(removeCandidate)} onOpenChange={(open) => !open && setRemoveCandidate(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove Renter from Pending Billing</DialogTitle>
            <DialogDescription>
              Remove this renter from the current billing preparation list? No billing record will be created for this
              renter for the selected billing period.
            </DialogDescription>
          </DialogHeader>
          {removeCandidate && (
            <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm space-y-1">
              <p>
                <strong>Renter:</strong> {removeCandidate.renterName} (Room {removeCandidate.roomNumber})
              </p>
              <p>
                <strong>Billing Period:</strong> {removeCandidate.periodLabel} ({removeCandidate.billingPeriodKey})
              </p>
              <p className="text-xs text-muted-foreground">
                The renter profile, room assignment, and existing payment history will remain untouched.
              </p>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRemoveCandidate(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={dismissMutation.isPending}
              onClick={() => dismissMutation.mutate()}
            >
              {dismissMutation.isPending ? "Removing..." : "Confirm Remove"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <BillingSummaryPrintDialog
        open={Boolean(printStatement)}
        onOpenChange={(o) => !o && setPrintStatement(null)}
        statement={printStatement}
      />
    </div>
  );
}
