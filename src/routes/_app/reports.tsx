import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Award, Download, FileDown, Printer, Search } from "lucide-react";
import { useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import { formatShortDate } from "@/lib/billing-dates";
import { formatNumber, formatPeso, formatPesoCompact } from "@/lib/format";
import {
  computeCollectionReport,
  computeElectricityReport,
  computeOccupancyReport,
  computeRentalIncomeReport,
  computeTopOnTimePayers,
  computeWaterReport,
  inDateRange,
  type ReportAssignmentRow,
  type ReportBillRow,
  type ReportGranularity,
  type ReportMeterReadingRow,
  type ReportPaymentRow,
  type ReportRoomRow,
} from "@/lib/reports-engine";
import { WATER_MODES } from "@/lib/settings";

export const Route = createFileRoute("/_app/reports")({
  head: () => ({ meta: [{ title: "Reports & Analytics | ABL Boarding House" }] }),
  component: ReportsPage,
});

function EmptyChart({ text }: { text: string }) {
  return (
    <div className="flex h-52 items-center justify-center rounded-lg border border-dashed border-border bg-muted/30 px-4 text-center text-sm text-muted-foreground">
      {text}
    </div>
  );
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const csv = [headers.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function ReportsPage() {
  const [tab, setTab] = useState("charts");
  const [granularity, setGranularity] = useState<ReportGranularity>("monthly");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [roomFilter, setRoomFilter] = useState("all");
  const [renterFilter, setRenterFilter] = useState("all");
  const [search, setSearch] = useState("");

  const billsQuery = useQuery({
    queryKey: ["report-bills"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("billing_records")
        .select(
          "id, bill_number, renter_id, room_id, billing_period, due_date, rent_amount, electricity_amount, water_amount, previous_balance, total_amount, amount_paid, balance, status, renters(full_name), rooms(room_number)",
        )
        .order("billing_period", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((b) => ({
        ...b,
        renter_name: (b.renters as { full_name?: string } | null)?.full_name ?? "Renter",
        room_number: (b.rooms as { room_number?: string } | null)?.room_number ?? "—",
      })) as ReportBillRow[];
    },
  });

  const paymentsQuery = useQuery({
    queryKey: ["report-payments"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("payments")
        .select(
          "id, billing_record_id, renter_id, payment_date, amount, method, notes, renters(full_name), billing_records(room_id, rooms(room_number))",
        )
        .order("payment_date", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((p) => {
        const br = p.billing_records as { room_id?: string; rooms?: { room_number?: string } | null } | null;
        return {
          id: p.id,
          billing_record_id: p.billing_record_id,
          renter_id: p.renter_id,
          room_id: br?.room_id ?? "",
          payment_date: p.payment_date,
          amount: Number(p.amount),
          method: p.method,
          notes: p.notes,
          renter_name: (p.renters as { full_name?: string } | null)?.full_name ?? "Renter",
          room_number: br?.rooms?.room_number ?? "—",
        };
      }) as ReportPaymentRow[];
    },
  });

  const readingsQuery = useQuery({
    queryKey: ["report-readings"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("meter_readings")
        .select("id, billing_period, reading_date, consumption_kwh, rate_per_kwh, amount, electricity_meters(room_id, rooms(room_number))")
        .order("billing_period", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((r) => {
        const em = r.electricity_meters as { room_id?: string; rooms?: { room_number?: string } | null } | null;
        return {
          id: r.id,
          room_id: em?.room_id ?? "",
          room_number: em?.rooms?.room_number ?? "—",
          billing_period: r.billing_period,
          reading_date: r.reading_date,
          consumption_kwh: Number(r.consumption_kwh ?? 0),
          rate_per_kwh: Number(r.rate_per_kwh),
          amount: Number(r.amount),
        };
      }) as ReportMeterReadingRow[];
    },
  });

  const roomsQuery = useQuery({
    queryKey: ["report-rooms"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("rooms")
        .select("id, room_number, status, max_occupants")
        .order("room_number", { ascending: true });
      if (error) throw error;
      return (data ?? []) as ReportRoomRow[];
    },
  });

  const assignmentsQuery = useQuery({
    queryKey: ["report-assignments"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("room_assignments")
        .select("id, room_id, renter_id, start_date, end_date, status, monthly_rent, renters(full_name), rooms(room_number)")
        .order("start_date", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((a) => ({
        id: a.id,
        room_id: a.room_id,
        room_number: (a.rooms as { room_number?: string } | null)?.room_number ?? "—",
        renter_id: a.renter_id,
        renter_name: (a.renters as { full_name?: string } | null)?.full_name ?? "Renter",
        start_date: a.start_date,
        end_date: a.end_date,
        status: a.status,
        monthly_rent: Number(a.monthly_rent),
      })) as ReportAssignmentRow[];
    },
  });

  const rentersQuery = useQuery({
    queryKey: ["report-renters"],
    queryFn: async () => {
      const { data } = await supabase.from("renters").select("id, full_name").order("full_name");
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

  const q = search.trim().toLowerCase();
  const effStart = granularity === "custom" ? startDate : startDate;
  const effEnd = granularity === "custom" ? endDate : endDate;

  const filteredBills = useMemo(() => {
    return (billsQuery.data ?? []).filter((b) => {
      if (roomFilter !== "all" && b.room_id !== roomFilter) return false;
      if (renterFilter !== "all" && b.renter_id !== renterFilter) return false;
      if (!inDateRange(b.billing_period, effStart, effEnd)) return false;
      if (q && !b.renter_name.toLowerCase().includes(q) && !b.room_number.toLowerCase().includes(q) && !b.bill_number.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [billsQuery.data, roomFilter, renterFilter, effStart, effEnd, q]);

  const filteredPayments = useMemo(() => {
    return (paymentsQuery.data ?? []).filter((p) => {
      if (roomFilter !== "all" && p.room_id !== roomFilter) return false;
      if (renterFilter !== "all" && p.renter_id !== renterFilter) return false;
      if (!inDateRange(p.payment_date, effStart, effEnd)) return false;
      if (q && !p.renter_name.toLowerCase().includes(q) && !p.room_number.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [paymentsQuery.data, roomFilter, renterFilter, effStart, effEnd, q]);

  const filteredReadings = useMemo(() => {
    return (readingsQuery.data ?? []).filter((r) => {
      if (roomFilter !== "all" && r.room_id !== roomFilter) return false;
      if (!inDateRange(r.billing_period, effStart, effEnd)) return false;
      if (q && !r.room_number.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [readingsQuery.data, roomFilter, effStart, effEnd, q]);

  const filteredAssignments = useMemo(() => {
    return (assignmentsQuery.data ?? []).filter((a) => {
      if (roomFilter !== "all" && a.room_id !== roomFilter) return false;
      if (renterFilter !== "all" && a.renter_id !== renterFilter) return false;
      if (q && !a.renter_name.toLowerCase().includes(q) && !a.room_number.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [assignmentsQuery.data, roomFilter, renterFilter, q]);

  const rentalReport = useMemo(
    () => computeRentalIncomeReport(filteredBills, filteredPayments, granularity),
    [filteredBills, filteredPayments, granularity],
  );
  const elecReport = useMemo(
    () => computeElectricityReport(filteredReadings, granularity),
    [filteredReadings, granularity],
  );
  const waterReport = useMemo(() => computeWaterReport(filteredBills, granularity), [filteredBills, granularity]);
  const topPayers = useMemo(
    () => computeTopOnTimePayers(filteredBills, filteredPayments),
    [filteredBills, filteredPayments],
  );
  const collectionReport = useMemo(
    () => computeCollectionReport(filteredBills, filteredPayments),
    [filteredBills, filteredPayments],
  );
  const occupancyReport = useMemo(
    () => computeOccupancyReport(roomsQuery.data ?? [], filteredAssignments),
    [roomsQuery.data, filteredAssignments],
  );

  // Outstanding balances trend by period
  const outstandingByPeriod = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of filteredBills) {
      if (b.status === "void" || b.status === "draft") continue;
      const key = b.billing_period.slice(0, 7);
      const bal = b.status === "paid" ? 0 : Math.max(0, Number(b.balance ?? Number(b.total_amount) - Number(b.amount_paid)));
      map.set(key, (map.get(key) ?? 0) + bal);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([period, outstanding]) => ({ period, outstanding }));
  }, [filteredBills]);

  // Occupancy trend by month from assignments
  const occupancyTrend = useMemo(() => {
    const totalRooms = (roomsQuery.data ?? []).length || 1;
    const months = new Set<string>();
    for (const a of filteredAssignments) months.add(a.start_date.slice(0, 7));
    if (months.size === 0) months.add(new Date().toISOString().slice(0, 7));
    return Array.from(months)
      .sort()
      .map((m) => {
        const monthEnd = `${m}-31`;
        const activeRooms = new Set(
          filteredAssignments
            .filter((a) => a.start_date <= monthEnd && (!a.end_date || a.end_date >= `${m}-01`))
            .map((a) => a.room_id),
        );
        return { period: m, occupancyPct: Math.round((activeRooms.size / totalRooms) * 100) };
      });
  }, [filteredAssignments, roomsQuery.data]);

  function handleExportCsv() {
    if (tab === "rental") {
      downloadCsv(
        "abl-rental-income.csv",
        ["Room", "Rental Billed", "Actual Rental Collected", "Outstanding"],
        rentalReport.perRoom.map((r) => [r.roomNumber, r.billed.toFixed(2), r.collected.toFixed(2), r.outstanding.toFixed(2)]),
      );
    } else if (tab === "electricity") {
      downloadCsv(
        "abl-electricity-report.csv",
        ["Room", "Total kWh", "Total Charges"],
        elecReport.perRoom.map((r) => [r.roomNumber, r.kwh.toFixed(2), r.amount.toFixed(2)]),
      );
    } else if (tab === "water") {
      downloadCsv(
        "abl-water-report.csv",
        ["Period", "Bills Count", "Water Revenue"],
        waterReport.periodSeries.map((r) => [r.period, r.billsCount, r.revenue.toFixed(2)]),
      );
    } else if (tab === "payers") {
      downloadCsv(
        "abl-top-on-time-payers.csv",
        ["Rank", "Renter", "Room", "Total Bills", "On-Time", "Late", "On-Time %"],
        topPayers.map((p) => [p.rank, p.renterName, p.roomNumber, p.totalBills, p.onTimePayments, p.latePayments, `${p.onTimePercentage}%`]),
      );
    } else if (tab === "occupancy") {
      downloadCsv(
        "abl-occupancy-history.csv",
        ["Renter", "Room", "Move-in", "Move-out", "Status", "Monthly Rent"],
        occupancyReport.renterHistory.map((a) => [a.renter_name, a.room_number, a.start_date, a.end_date ?? "Present", a.status, a.monthly_rent]),
      );
    } else {
      downloadCsv(
        "abl-collection-summary.csv",
        ["Total Billed", "Total Collected", "Total Outstanding", "Fully Paid", "Partially Paid", "Unpaid", "Overdue"],
        [[
          collectionReport.totalBilled.toFixed(2),
          collectionReport.totalCollected.toFixed(2),
          collectionReport.totalOutstanding.toFixed(2),
          collectionReport.fullyPaid,
          collectionReport.partiallyPaid,
          collectionReport.unpaid,
          collectionReport.overdue,
        ]],
      );
    }
  }

  function handlePrintOrPdf() {
    window.print();
  }

  const waterModeLabel =
    WATER_MODES.find((m) => m.value === settingsQuery.data?.water_billing_mode)?.label ?? "Fixed per renter";

  return (
    <div className="space-y-6">
      {/* Global Filter Bar */}
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Reports & Analytics</CardTitle>
            <CardDescription>
              Financial totals strictly separate billed invoices from non-reversed cash collections.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={handlePrintOrPdf}>
              <Printer className="mr-1.5 size-4" /> Print
            </Button>
            <Button variant="outline" size="sm" onClick={handleExportCsv}>
              <Download className="mr-1.5 size-4" /> CSV Export
            </Button>
            <Button size="sm" onClick={handlePrintOrPdf}>
              <FileDown className="mr-1.5 size-4" /> PDF Export
            </Button>
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <Select value={granularity} onValueChange={(v) => setGranularity(v as ReportGranularity)}>
            <SelectTrigger>
              <SelectValue placeholder="Granularity" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="daily">Daily</SelectItem>
              <SelectItem value="monthly">Monthly</SelectItem>
              <SelectItem value="yearly">Yearly</SelectItem>
              <SelectItem value="custom">Custom Date Range</SelectItem>
            </SelectContent>
          </Select>

          <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} aria-label="Start date" />
          <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} aria-label="End date" />

          <Select value={roomFilter} onValueChange={setRoomFilter}>
            <SelectTrigger>
              <SelectValue placeholder="Room" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Rooms</SelectItem>
              {(roomsQuery.data ?? []).map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  Room {r.room_number}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={renterFilter} onValueChange={setRenterFilter}>
            <SelectTrigger>
              <SelectValue placeholder="Renter" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Renters</SelectItem>
              {(rentersQuery.data ?? []).map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.full_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search..." className="pl-9" />
          </div>
        </CardContent>
      </Card>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex flex-wrap">
          <TabsTrigger value="charts">Analytics Charts</TabsTrigger>
          <TabsTrigger value="rental">Rental Income</TabsTrigger>
          <TabsTrigger value="electricity">Electricity</TabsTrigger>
          <TabsTrigger value="water">Water</TabsTrigger>
          <TabsTrigger value="payers">Top On-Time Payers</TabsTrigger>
          <TabsTrigger value="collections">Collections</TabsTrigger>
          <TabsTrigger value="occupancy">Occupancy</TabsTrigger>
        </TabsList>

        {/* G. 6 Dashboard Charts */}
        <TabsContent value="charts" className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Rental Collections Trend</CardTitle>
            </CardHeader>
            <CardContent>
              {rentalReport.periodSeries.length === 0 ? (
                <EmptyChart text="No rental collections in selected range." />
              ) : (
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={rentalReport.periodSeries}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                      <XAxis dataKey="period" fontSize={12} />
                      <YAxis fontSize={12} tickFormatter={(v) => formatPesoCompact(Number(v))} />
                      <Tooltip formatter={(v) => formatPeso(Number(v))} />
                      <Area type="monotone" dataKey="amount" name="Collected" stroke="#356AE6" fill="#356AE6" fillOpacity={0.25} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Electricity Consumption (kWh)</CardTitle>
            </CardHeader>
            <CardContent>
              {elecReport.periodSeries.length === 0 ? (
                <EmptyChart text="No meter readings in selected range." />
              ) : (
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={elecReport.periodSeries}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                      <XAxis dataKey="period" fontSize={12} />
                      <YAxis fontSize={12} />
                      <Tooltip formatter={(v) => `${formatNumber(Number(v))} kWh`} />
                      <Line type="monotone" dataKey="kwh" name="kWh" stroke="#F59E0B" strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Electricity Revenue</CardTitle>
            </CardHeader>
            <CardContent>
              {elecReport.periodSeries.length === 0 ? (
                <EmptyChart text="No electricity charges in selected range." />
              ) : (
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={elecReport.periodSeries}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                      <XAxis dataKey="period" fontSize={12} />
                      <YAxis fontSize={12} tickFormatter={(v) => formatPesoCompact(Number(v))} />
                      <Tooltip formatter={(v) => formatPeso(Number(v))} />
                      <Bar dataKey="revenue" name="Revenue" fill="#356AE6" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Water Charges</CardTitle>
            </CardHeader>
            <CardContent>
              {waterReport.periodSeries.length === 0 ? (
                <EmptyChart text="No water charges in selected range." />
              ) : (
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={waterReport.periodSeries}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                      <XAxis dataKey="period" fontSize={12} />
                      <YAxis fontSize={12} tickFormatter={(v) => formatPesoCompact(Number(v))} />
                      <Tooltip formatter={(v) => formatPeso(Number(v))} />
                      <Bar dataKey="revenue" name="Water" fill="#0EA5E9" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Occupancy Trends (%)</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={occupancyTrend}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                    <XAxis dataKey="period" fontSize={12} />
                    <YAxis domain={[0, 100]} fontSize={12} />
                    <Tooltip formatter={(v) => `${v}%`} />
                    <Line type="monotone" dataKey="occupancyPct" name="Occupancy %" stroke="#10B981" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Outstanding Balances</CardTitle>
            </CardHeader>
            <CardContent>
              {outstandingByPeriod.length === 0 ? (
                <EmptyChart text="No outstanding balances in selected range." />
              ) : (
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={outstandingByPeriod}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                      <XAxis dataKey="period" fontSize={12} />
                      <YAxis fontSize={12} tickFormatter={(v) => formatPesoCompact(Number(v))} />
                      <Tooltip formatter={(v) => formatPeso(Number(v))} />
                      <Bar dataKey="outstanding" name="Outstanding" fill="#EF4444" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* A. Rental Income Reports */}
        <TabsContent value="rental" className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Total Rental Billing</p>
                <p className="mt-1 text-xl font-bold">{formatPeso(rentalReport.totalRentalBilling)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Actual Rental Collections</p>
                <p className="mt-1 text-xl font-bold text-emerald-600">{formatPeso(rentalReport.actualRentalCollections)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Outstanding Rental Balances</p>
                <p className="mt-1 text-xl font-bold text-rose-600">{formatPeso(rentalReport.outstandingRentalBalances)}</p>
              </CardContent>
            </Card>
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Rental Income per Room</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Room</TableHead>
                    <TableHead>Rental Billed</TableHead>
                    <TableHead>Actual Collected</TableHead>
                    <TableHead className="text-right">Outstanding</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rentalReport.perRoom.map((r) => (
                    <TableRow key={r.roomNumber}>
                      <TableCell className="font-medium">Room {r.roomNumber}</TableCell>
                      <TableCell>{formatPeso(r.billed)}</TableCell>
                      <TableCell className="text-emerald-600">{formatPeso(r.collected)}</TableCell>
                      <TableCell className="text-right font-semibold">{formatPeso(r.outstanding)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* B. Electricity Reports */}
        <TabsContent value="electricity" className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Total Electricity kWh Consumed</p>
                <p className="mt-1 text-xl font-bold">{formatNumber(elecReport.totalKwh)} kWh</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Total Electricity Charges</p>
                <p className="mt-1 text-xl font-bold">{formatPeso(elecReport.totalCharges)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Average kWh per Room</p>
                <p className="mt-1 text-xl font-bold">{formatNumber(elecReport.averageKwhPerRoom)} kWh</p>
              </CardContent>
            </Card>
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Consumption per Room</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Room</TableHead>
                    <TableHead>Readings</TableHead>
                    <TableHead>Total kWh</TableHead>
                    <TableHead className="text-right">Total Charges</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {elecReport.perRoom.map((r) => (
                    <TableRow key={r.roomNumber}>
                      <TableCell className="font-medium">Room {r.roomNumber}</TableCell>
                      <TableCell>{r.count}</TableCell>
                      <TableCell>{formatNumber(r.kwh)} kWh</TableCell>
                      <TableCell className="text-right font-semibold">{formatPeso(r.amount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* C. Water Reports */}
        <TabsContent value="water" className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Total Water Charges ({waterModeLabel})</p>
                <p className="mt-1 text-xl font-bold">{formatPeso(waterReport.totalWaterCharges)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Total Occupants Billed</p>
                <p className="mt-1 text-xl font-bold">{waterReport.totalOccupantsBilled}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Water Bills Count</p>
                <p className="mt-1 text-xl font-bold">{waterReport.totalWaterBillsCount}</p>
              </CardContent>
            </Card>
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Water Revenue by Period</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Period</TableHead>
                    <TableHead>Bills Billed</TableHead>
                    <TableHead className="text-right">Water Revenue</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {waterReport.periodSeries.map((r) => (
                    <TableRow key={r.period}>
                      <TableCell className="font-medium">{r.period}</TableCell>
                      <TableCell>{r.billsCount}</TableCell>
                      <TableCell className="text-right font-semibold">{formatPeso(r.revenue)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* D. Top On-Time Payers */}
        <TabsContent value="payers">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Award className="size-4 text-amber-500" /> Top On-Time Payers
              </CardTitle>
              <CardDescription>
                Ranked by On-Time Payment Percentage (On-Time Fully Settled Bills / Eligible Bills × 100), never by amount alone.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Rank</TableHead>
                    <TableHead>Renter Name</TableHead>
                    <TableHead>Room</TableHead>
                    <TableHead>Total Bills</TableHead>
                    <TableHead>On-Time</TableHead>
                    <TableHead>Late</TableHead>
                    <TableHead className="text-right">On-Time %</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {topPayers.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                        No eligible bills with due dates yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    topPayers.map((p) => (
                      <TableRow key={p.renterId}>
                        <TableCell className="font-bold">#{p.rank}</TableCell>
                        <TableCell className="font-medium">{p.renterName}</TableCell>
                        <TableCell>Room {p.roomNumber}</TableCell>
                        <TableCell>{p.totalBills}</TableCell>
                        <TableCell className="text-emerald-600">{p.onTimePayments}</TableCell>
                        <TableCell className="text-rose-600">{p.latePayments}</TableCell>
                        <TableCell className="text-right font-bold">{p.onTimePercentage}%</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* E. Collection Report */}
        <TabsContent value="collections">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Total Amount Billed</p>
                <p className="mt-1 text-xl font-bold">{formatPeso(collectionReport.totalBilled)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Total Amount Collected (Cash)</p>
                <p className="mt-1 text-xl font-bold text-emerald-600">{formatPeso(collectionReport.totalCollected)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Total Outstanding Receivables</p>
                <p className="mt-1 text-xl font-bold text-rose-600">{formatPeso(collectionReport.totalOutstanding)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Bill Status Breakdown</p>
                <p className="mt-1 text-xs font-medium">
                  Paid: {collectionReport.fullyPaid} · Partial: {collectionReport.partiallyPaid} · Unpaid: {collectionReport.unpaid} · Overdue: {collectionReport.overdue}
                </p>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* F. Occupancy Report */}
        <TabsContent value="occupancy" className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-5">
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Total Rooms</p>
                <p className="mt-1 text-xl font-bold">{occupancyReport.totalRooms}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Occupied</p>
                <p className="mt-1 text-xl font-bold">{occupancyReport.occupiedRooms}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Vacant</p>
                <p className="mt-1 text-xl font-bold">{occupancyReport.vacantRooms}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Maintenance</p>
                <p className="mt-1 text-xl font-bold">{occupancyReport.maintenanceRooms}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Occupancy %</p>
                <p className="mt-1 text-xl font-bold">{occupancyReport.occupancyPercentage}%</p>
              </CardContent>
            </Card>
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Renter Assignment History</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Renter</TableHead>
                    <TableHead>Room</TableHead>
                    <TableHead>Move-in</TableHead>
                    <TableHead>Move-out</TableHead>
                    <TableHead>Monthly Rent</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {occupancyReport.renterHistory.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell className="font-medium">{a.renter_name}</TableCell>
                      <TableCell>Room {a.room_number}</TableCell>
                      <TableCell>{formatShortDate(a.start_date)}</TableCell>
                      <TableCell>{a.end_date ? formatShortDate(a.end_date) : "Present"}</TableCell>
                      <TableCell>{formatPeso(a.monthly_rent)}</TableCell>
                      <TableCell>
                        <Badge variant={a.status === "active" ? "default" : "secondary"}>{a.status}</Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
