import { formatBillStatusLabel, isPaymentReversed } from "./billing-engine";

export type ReportGranularity = "daily" | "monthly" | "yearly" | "custom";

export interface ReportBillRow {
  id: string;
  bill_number: string;
  renter_id: string;
  room_id: string;
  billing_period: string;
  due_date: string | null;
  rent_amount: number;
  electricity_amount: number;
  water_amount: number;
  previous_balance: number;
  total_amount: number;
  amount_paid: number;
  balance: number | null;
  status: string;
  renter_name: string;
  room_number: string;
}

export interface ReportPaymentRow {
  id: string;
  billing_record_id: string;
  renter_id: string;
  room_id: string;
  payment_date: string;
  amount: number;
  method: string;
  notes: string;
  renter_name: string;
  room_number: string;
}

export interface ReportMeterReadingRow {
  id: string;
  room_id: string;
  room_number: string;
  billing_period: string;
  reading_date: string;
  consumption_kwh: number;
  rate_per_kwh: number;
  amount: number;
}

export interface ReportRoomRow {
  id: string;
  room_number: string;
  status: string;
  max_occupants: number;
}

export interface ReportAssignmentRow {
  id: string;
  room_id: string;
  room_number: string;
  renter_id: string;
  renter_name: string;
  start_date: string;
  end_date: string | null;
  status: string;
  monthly_rent: number;
}

export function toManilaIsoDate(isoTimestampOrDate: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoTimestampOrDate)) return isoTimestampOrDate;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date(isoTimestampOrDate));
}

export function getPeriodKey(isoDate: string, granularity: ReportGranularity): string {
  const d = toManilaIsoDate(isoDate);
  if (granularity === "daily" || granularity === "custom") return d;
  if (granularity === "yearly") return d.slice(0, 4);
  return d.slice(0, 7);
}

export function inDateRange(isoDate: string, startDate?: string, endDate?: string): boolean {
  const d = toManilaIsoDate(isoDate);
  if (startDate && d < startDate) return false;
  if (endDate && d > endDate) return false;
  return true;
}

export function activeBills(bills: ReportBillRow[]): ReportBillRow[] {
  return bills.filter((b) => b.status !== "void" && b.status !== "draft");
}

export function activePayments(payments: ReportPaymentRow[]): ReportPaymentRow[] {
  return payments.filter((p) => !isPaymentReversed(p.notes));
}

export function computeCollectionReport(bills: ReportBillRow[], payments: ReportPaymentRow[]) {
  const validBills = activeBills(bills);
  const validPayments = activePayments(payments);

  const totalBilled = validBills.reduce((s, b) => s + Number(b.total_amount), 0);
  const totalCollected = validPayments.reduce((s, p) => s + Number(p.amount), 0);
  const totalOutstanding = validBills
    .filter((b) => b.status !== "paid")
    .reduce((s, b) => s + Math.max(0, Number(b.balance ?? Number(b.total_amount) - Number(b.amount_paid))), 0);

  let fullyPaid = 0;
  let partiallyPaid = 0;
  let unpaid = 0;
  let overdue = 0;

  for (const b of validBills) {
    const tone = formatBillStatusLabel(b.status, b.due_date).tone;
    if (tone === "paid") fullyPaid++;
    else if (tone === "partial") partiallyPaid++;
    else if (tone === "overdue") overdue++;
    else if (tone === "unpaid") unpaid++;
  }

  return {
    totalBilled,
    totalCollected,
    totalOutstanding,
    fullyPaid,
    partiallyPaid,
    unpaid,
    overdue,
  };
}

export function computeRentalIncomeReport(
  bills: ReportBillRow[],
  payments: ReportPaymentRow[],
  granularity: ReportGranularity,
) {
  const validBills = activeBills(bills);
  const validPayments = activePayments(payments);
  const billById = new Map(validBills.map((b) => [b.id, b]));

  const totalRentalBilling = validBills.reduce((s, b) => s + Number(b.rent_amount), 0);
  const actualRentalCollections = validPayments.reduce((s, p) => {
    const bill = billById.get(p.billing_record_id);
    if (!bill || Number(bill.total_amount) <= 0) return s + Number(p.amount);
    const rentShare = Math.min(1, Number(bill.rent_amount) / Number(bill.total_amount));
    return s + Number(p.amount) * rentShare;
  }, 0);

  const outstandingRentalBalances = validBills
    .filter((b) => b.status !== "paid")
    .reduce((s, b) => {
      const bal = Math.max(0, Number(b.balance ?? Number(b.total_amount) - Number(b.amount_paid)));
      if (Number(b.total_amount) <= 0) return s + bal;
      return s + bal * Math.min(1, Number(b.rent_amount) / Number(b.total_amount));
    }, 0);

  const byPeriod = new Map<string, number>();
  for (const p of validPayments) {
    const key = getPeriodKey(p.payment_date, granularity);
    const bill = billById.get(p.billing_record_id);
    const share = bill && Number(bill.total_amount) > 0 ? Math.min(1, Number(bill.rent_amount) / Number(bill.total_amount)) : 1;
    byPeriod.set(key, (byPeriod.get(key) ?? 0) + Number(p.amount) * share);
  }

  const byRoom = new Map<string, { roomNumber: string; billed: number; collected: number; outstanding: number }>();
  for (const b of validBills) {
    const cur = byRoom.get(b.room_id) ?? { roomNumber: b.room_number, billed: 0, collected: 0, outstanding: 0 };
    cur.billed += Number(b.rent_amount);
    if (b.status !== "paid" && Number(b.total_amount) > 0) {
      const bal = Math.max(0, Number(b.balance ?? Number(b.total_amount) - Number(b.amount_paid)));
      cur.outstanding += bal * Math.min(1, Number(b.rent_amount) / Number(b.total_amount));
    }
    byRoom.set(b.room_id, cur);
  }
  for (const p of validPayments) {
    const bill = billById.get(p.billing_record_id);
    const roomId = bill?.room_id ?? p.room_id;
    const roomNum = bill?.room_number ?? p.room_number;
    const cur = byRoom.get(roomId) ?? { roomNumber: roomNum, billed: 0, collected: 0, outstanding: 0 };
    const share = bill && Number(bill.total_amount) > 0 ? Math.min(1, Number(bill.rent_amount) / Number(bill.total_amount)) : 1;
    cur.collected += Number(p.amount) * share;
    byRoom.set(roomId, cur);
  }

  return {
    totalRentalBilling,
    actualRentalCollections,
    outstandingRentalBalances,
    periodSeries: Array.from(byPeriod.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([period, amount]) => ({ period, amount })),
    perRoom: Array.from(byRoom.values()).sort((a, b) => a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true })),
  };
}

export function computeElectricityReport(readings: ReportMeterReadingRow[], granularity: ReportGranularity) {
  const totalKwh = readings.reduce((s, r) => s + Number(r.consumption_kwh), 0);
  const totalCharges = readings.reduce((s, r) => s + Number(r.amount), 0);

  const byRoom = new Map<string, { roomNumber: string; kwh: number; amount: number; count: number }>();
  const byPeriod = new Map<string, { period: string; kwh: number; revenue: number }>();

  for (const r of readings) {
    const rm = byRoom.get(r.room_id) ?? { roomNumber: r.room_number, kwh: 0, amount: 0, count: 0 };
    rm.kwh += Number(r.consumption_kwh);
    rm.amount += Number(r.amount);
    rm.count += 1;
    byRoom.set(r.room_id, rm);

    const pk = getPeriodKey(r.billing_period, granularity);
    const pr = byPeriod.get(pk) ?? { period: pk, kwh: 0, revenue: 0 };
    pr.kwh += Number(r.consumption_kwh);
    pr.revenue += Number(r.amount);
    byPeriod.set(pk, pr);
  }

  const perRoom = Array.from(byRoom.values()).sort((a, b) => a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true }));
  const averageKwhPerRoom = perRoom.length > 0 ? totalKwh / perRoom.length : 0;

  return {
    totalKwh,
    totalCharges,
    averageKwhPerRoom,
    perRoom,
    periodSeries: Array.from(byPeriod.values()).sort((a, b) => a.period.localeCompare(b.period)),
  };
}

export function computeWaterReport(bills: ReportBillRow[], granularity: ReportGranularity) {
  const validBills = activeBills(bills);
  const waterBills = validBills.filter((b) => Number(b.water_amount) > 0);
  const totalWaterCharges = waterBills.reduce((s, b) => s + Number(b.water_amount), 0);
  const uniqueRentersBilled = new Set(waterBills.map((b) => b.renter_id)).size;

  const byPeriod = new Map<string, { period: string; revenue: number; billsCount: number }>();
  for (const b of waterBills) {
    const pk = getPeriodKey(b.billing_period, granularity);
    const cur = byPeriod.get(pk) ?? { period: pk, revenue: 0, billsCount: 0 };
    cur.revenue += Number(b.water_amount);
    cur.billsCount += 1;
    byPeriod.set(pk, cur);
  }

  return {
    totalWaterCharges,
    totalOccupantsBilled: uniqueRentersBilled,
    totalWaterBillsCount: waterBills.length,
    periodSeries: Array.from(byPeriod.values()).sort((a, b) => a.period.localeCompare(b.period)),
  };
}

export interface TopPayerRow {
  rank: number;
  renterId: string;
  renterName: string;
  roomNumber: string;
  totalBills: number;
  onTimePayments: number;
  latePayments: number;
  onTimePercentage: number;
}

export function computeTopOnTimePayers(bills: ReportBillRow[], payments: ReportPaymentRow[]): TopPayerRow[] {
  const validBills = activeBills(bills).filter((b) => Boolean(b.due_date));
  const validPayments = activePayments(payments);

  // Latest payment date per billing_record_id
  const latestPayDateByBill = new Map<string, string>();
  for (const p of validPayments) {
    const d = toManilaIsoDate(p.payment_date);
    const prev = latestPayDateByBill.get(p.billing_record_id);
    if (!prev || d > prev) latestPayDateByBill.set(p.billing_record_id, d);
  }

  const byRenter = new Map<
    string,
    { renterId: string; renterName: string; roomNumber: string; totalBills: number; onTime: number; late: number }
  >();

  for (const b of validBills) {
    const entry = byRenter.get(b.renter_id) ?? {
      renterId: b.renter_id,
      renterName: b.renter_name,
      roomNumber: b.room_number,
      totalBills: 0,
      onTime: 0,
      late: 0,
    };
    entry.totalBills += 1;

    const settledDate = latestPayDateByBill.get(b.id);
    if (b.status === "paid" && settledDate && b.due_date && settledDate <= b.due_date) {
      entry.onTime += 1;
    } else if (b.status === "paid" || formatBillStatusLabel(b.status, b.due_date).tone === "overdue") {
      entry.late += 1;
    }
    byRenter.set(b.renter_id, entry);
  }

  return Array.from(byRenter.values())
    .map((e) => ({
      rank: 0,
      renterId: e.renterId,
      renterName: e.renterName,
      roomNumber: e.roomNumber,
      totalBills: e.totalBills,
      onTimePayments: e.onTime,
      latePayments: e.late,
      onTimePercentage: e.totalBills > 0 ? Math.round((e.onTime / e.totalBills) * 1000) / 10 : 0,
    }))
    .sort((a, b) => {
      if (b.onTimePercentage !== a.onTimePercentage) return b.onTimePercentage - a.onTimePercentage;
      if (b.onTimePayments !== a.onTimePayments) return b.onTimePayments - a.onTimePayments;
      return b.totalBills - a.totalBills;
    })
    .map((row, idx) => ({ ...row, rank: idx + 1 }));
}

export function computeOccupancyReport(rooms: ReportRoomRow[], assignments: ReportAssignmentRow[]) {
  const totalRooms = rooms.length;
  const occupiedRooms = rooms.filter((r) => r.status === "occupied").length;
  const vacantRooms = rooms.filter((r) => r.status === "vacant").length;
  const maintenanceRooms = rooms.filter((r) => r.status === "maintenance").length;
  const occupancyPercentage = totalRooms > 0 ? Math.round((occupiedRooms / totalRooms) * 1000) / 10 : 0;

  return {
    totalRooms,
    occupiedRooms,
    vacantRooms,
    maintenanceRooms,
    occupancyPercentage,
    renterHistory: assignments,
  };
}
