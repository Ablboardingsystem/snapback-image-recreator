import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  Activity,
  AlertCircle,
  BellRing,
  CalendarClock,
  CreditCard,
  DoorClosed,
  DoorOpen,
  FilePlus2,
  Percent,
  Plus,
  TrendingUp,
  UserPlus,
  Users,
  Wrench,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { DueDateRemindersCard } from "@/components/app/due-date-reminders-card";
import { TrialStatusBanner } from "@/components/app/trial-status-banner";
import {
  OutstandingAlertModal,
  type ActiveAssignmentSummaryRow,
  type OutstandingBillSummaryRow,
} from "@/components/app/outstanding-alert-modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import { formatShortDate } from "@/lib/billing-dates";
import {
  buildDashboardDueReminders,
  type DashboardReminderAssignmentInput,
  type DashboardReminderBillInput,
} from "@/lib/due-reminders";
import { formatNumber, formatPeso, formatPesoCompact, monthLabel } from "@/lib/format";
import { ROOM_STATUS_LABEL, type RoomStatus } from "@/lib/rooms";

export const Route = createFileRoute("/_app/dashboard")({
  head: () => ({ meta: [{ title: "Dashboard | ABL Boarding House" }] }),
  component: DashboardPage,
});

interface DashboardRpc {
  total_rooms: number;
  occupied_rooms: number;
  vacant_rooms: number;
  maintenance_rooms: number;
  active_renters: number;
  monthly_rental_income: number;
  monthly_collections: number;
  monthly_kwh: number;
  outstanding: number;
  series: Array<{
    month: string;
    collections: number;
    kwh: number;
    billed: number;
    water: number;
  }> | null;
}

const PIE_COLORS = ["#356AE6", "#10B981", "#F59E0B", "#EF4444", "#64748B"];

function EmptyChart({ message }: { message: string }) {
  return (
    <div className="flex h-56 flex-col items-center justify-center rounded-lg border border-dashed border-border bg-muted/30 px-4 text-center">
      <p className="text-sm font-medium text-muted-foreground">{message}</p>
    </div>
  );
}

function DashboardPage() {
  const navigate = useNavigate();
  const dashQuery = useQuery({
    queryKey: ["dashboard-rpc"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_dashboard");
      if (error) throw error;
      return data as unknown as DashboardRpc;
    },
  });

  const roomsQuery = useQuery({
    queryKey: ["dashboard-rooms"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("rooms")
        .select("id, room_number, status, monthly_rent, max_occupants, updated_at")
        .order("updated_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const billsQuery = useQuery({
    queryKey: ["dashboard-bills"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("billing_records")
        .select(
          "id, renter_id, room_id, assignment_id, billing_period, bill_number, status, due_date, month_number, period_start, period_end, coverage_month, total_amount, amount_paid, balance, renters(full_name), rooms(room_number), payments(amount, notes)",
        )
        .neq("status", "void")
        .order("due_date", { ascending: true });
      if (error) throw error;
      return (data ?? []) as unknown as Array<
        DashboardReminderBillInput & {
          renters: { full_name: string } | null;
          rooms: { room_number: string } | null;
        }
      >;
    },
  });

  const activeAssignmentsQuery = useQuery({
    queryKey: ["dashboard-active-assignments"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("room_assignments")
        .select("id, renter_id, room_id, start_date, monthly_rent, renters!inner(full_name, status), rooms(room_number)")
        .eq("status", "active")
        .eq("renters.status", "active");
      if (error) throw error;
      return data ?? [];
    },
  });

  const activityQuery = useQuery({
    queryKey: ["dashboard-activity"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("audit_logs")
        .select("id, action, entity_type, created_at")
        .order("created_at", { ascending: false })
        .limit(6);
      if (error) throw error;
      return data ?? [];
    },
  });

  const ownerProfileQuery = useQuery({
    queryKey: ["dashboard-owner-profile"],
    queryFn: async () => {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session?.user.id) return null;
      const { data } = await supabase
        .from("profiles")
        .select("full_name")
        .eq("id", session.session.user.id)
        .maybeSingle();
      return data;
    },
  });

  const [alertOpen, setAlertOpen] = useState(false);

  useEffect(() => {
    if (!dashQuery.isSuccess || !billsQuery.isSuccess || !activeAssignmentsQuery.isSuccess) return;
    if (typeof window === "undefined") return;
    if (sessionStorage.getItem("abl_login_alert_shown") === "1") return;
    sessionStorage.setItem("abl_login_alert_shown", "1");
    setAlertOpen(true);
  }, [dashQuery.isSuccess, billsQuery.isSuccess, activeAssignmentsQuery.isSuccess]);

  const d = dashQuery.data;
  const totalRooms = d?.total_rooms ?? 0;
  const occupiedRooms = d?.occupied_rooms ?? 0;
  const vacantRooms = d?.vacant_rooms ?? 0;
  const maintenanceRooms = d?.maintenance_rooms ?? 0;
  const occupancyRate = totalRooms > 0 ? Math.round((occupiedRooms / totalRooms) * 100) : 0;
  const monthlyRevenue = Number(d?.monthly_collections ?? 0);
  const pendingPayments = Number(d?.outstanding ?? 0);
  const activeRenters = d?.active_renters ?? 0;

  const series = (d?.series ?? []).map((item) => ({
    ...item,
    label: monthLabel(item.month),
    collections: Number(item.collections ?? 0),
    billed: Number(item.billed ?? 0),
    kwh: Number(item.kwh ?? 0),
  }));

  const hasRevenueData = series.some((s) => s.collections > 0 || s.billed > 0);
  const hasKwhData = series.some((s) => s.kwh > 0);

  const occupancyChartData = [
    { name: "Occupied", value: occupiedRooms, color: "#356AE6" },
    { name: "Vacant", value: vacantRooms, color: "#10B981" },
    { name: "Maintenance", value: maintenanceRooms, color: "#F59E0B" },
  ].filter((x) => x.value > 0);

  const bills = billsQuery.data ?? [];
  const paymentStatusMap = new Map<string, number>();
  for (const b of bills) {
    paymentStatusMap.set(b.status, (paymentStatusMap.get(b.status) ?? 0) + 1);
  }
  const paymentStatusData = Array.from(paymentStatusMap.entries()).map(([status, count]) => ({
    name: status.charAt(0).toUpperCase() + status.slice(1),
    count,
  }));

  const rooms = roomsQuery.data ?? [];
  const categoryMap = new Map<string, number>();
  for (const r of rooms) {
    const label = r.max_occupants === 1 ? "Solo (1)" : r.max_occupants === 2 ? "Double (2)" : `Shared (${r.max_occupants}+)`;
    categoryMap.set(label, (categoryMap.get(label) ?? 0) + 1);
  }
  const categoryData = Array.from(categoryMap.entries()).map(([name, count]) => ({ name, count }));

  const remindersSummary = useMemo(
    () =>
      buildDashboardDueReminders({
        bills: (billsQuery.data ?? []) as unknown as DashboardReminderBillInput[],
        activeAssignments: (activeAssignmentsQuery.data ?? []) as unknown as DashboardReminderAssignmentInput[],
      }),
    [billsQuery.data, activeAssignmentsQuery.data],
  );

  const upcomingDue = bills
    .filter((b) => b.status === "unpaid" || b.status === "partial" || b.status === "overdue")
    .slice(0, 5);

  const recentRooms = rooms.slice(0, 5);
  const recentActivity = activityQuery.data ?? [];

  const kpis = [
    { label: "Total Rooms", value: formatNumber(totalRooms), icon: DoorClosed, tone: "text-primary bg-primary/10" },
    { label: "Occupied Rooms", value: formatNumber(occupiedRooms), icon: Users, tone: "text-emerald-600 bg-emerald-500/10" },
    { label: "Vacant Rooms", value: formatNumber(vacantRooms), icon: DoorOpen, tone: "text-sky-600 bg-sky-500/10" },
    { label: "Under Maintenance", value: formatNumber(maintenanceRooms), icon: Wrench, tone: "text-amber-600 bg-amber-500/10" },
    { label: "Occupancy Rate", value: `${occupancyRate}%`, icon: Percent, tone: "text-indigo-600 bg-indigo-500/10" },
    { label: "Monthly Revenue", value: formatPeso(monthlyRevenue), icon: TrendingUp, tone: "text-emerald-600 bg-emerald-500/10" },
    { label: "Pending Payments", value: formatPeso(pendingPayments), icon: AlertCircle, tone: "text-rose-600 bg-rose-500/10" },
    { label: "Active Renters", value: formatNumber(activeRenters), icon: Users, tone: "text-primary bg-primary/10" },
  ];

  return (
    <div className="space-y-6">
      <OutstandingAlertModal
        open={alertOpen}
        onOpenChange={setAlertOpen}
        ownerName={ownerProfileQuery.data?.full_name ?? "Owner"}
        bills={bills as unknown as OutstandingBillSummaryRow[]}
        activeAssignments={(activeAssignmentsQuery.data ?? []) as unknown as ActiveAssignmentSummaryRow[]}
        monthlyCollected={monthlyRevenue}
      />

      <TrialStatusBanner />

      {/* Quick Actions */}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div>
            <h2 className="text-sm font-semibold">Quick Actions</h2>
            <p className="text-xs text-muted-foreground">Jump directly into daily boarding house operations.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setAlertOpen(true)}>
              <BellRing className="mr-1.5 size-4 text-primary" /> Collection Update
            </Button>
            <Button asChild size="sm">
              <Link to="/rooms">
                <Plus className="mr-1.5 size-4" /> Add Room
              </Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link to="/renters">
                <UserPlus className="mr-1.5 size-4" /> Add Renter
              </Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link to="/electricity-meters">
                <Zap className="mr-1.5 size-4" /> Record Meter
              </Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link to="/billing">
                <FilePlus2 className="mr-1.5 size-4" /> Generate Bill
              </Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link to="/payments">
                <CreditCard className="mr-1.5 size-4" /> Record Payment
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* BOARDING HOUSE | DUE DATE REMINDERS */}
      <DueDateRemindersCard
        summary={remindersSummary}
        isLoading={billsQuery.isLoading || activeAssignmentsQuery.isLoading}
        error={(billsQuery.error ?? activeAssignmentsQuery.error) as Error | null}
        onSelectReminder={(item) => {
          void navigate({
            to: "/rooms",
            search: {
              room: item.roomId,
              ...(item.monthNumber ? { month: item.monthNumber } : {}),
            } as never,
          });
        }}
      />

      {/* 8 Live KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Card key={kpi.label}>
              <CardContent className="flex items-center justify-between p-5">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-muted-foreground">{kpi.label}</p>
                  <p className="mt-1 truncate text-2xl font-bold tracking-tight">{kpi.value}</p>
                </div>
                <div className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${kpi.tone}`}>
                  <Icon className="size-5" />
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* 5 Charts */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Revenue Trend</CardTitle>
            <CardDescription>Monthly collections vs. billed amount (last 6 months)</CardDescription>
          </CardHeader>
          <CardContent>
            {hasRevenueData ? (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={series}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                    <XAxis dataKey="label" fontSize={12} />
                    <YAxis fontSize={12} tickFormatter={(v) => formatPesoCompact(Number(v))} />
                    <Tooltip formatter={(v) => formatPeso(Number(v))} />
                    <Area type="monotone" dataKey="billed" name="Billed" stroke="#64748B" fill="#64748B" fillOpacity={0.15} />
                    <Area type="monotone" dataKey="collections" name="Collections" stroke="#356AE6" fill="#356AE6" fillOpacity={0.25} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyChart message="No billing or payment history recorded yet." />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Room Occupancy Overview</CardTitle>
            <CardDescription>Current status breakdown across all rooms</CardDescription>
          </CardHeader>
          <CardContent>
            {occupancyChartData.length > 0 ? (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={occupancyChartData} dataKey="value" nameKey="name" innerRadius={50} outerRadius={80} paddingAngle={3}>
                      {occupancyChartData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyChart message="Add rooms to see occupancy distribution." />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Electricity Consumption</CardTitle>
            <CardDescription>Total kWh recorded per billing period</CardDescription>
          </CardHeader>
          <CardContent>
            {hasKwhData ? (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={series}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                    <XAxis dataKey="label" fontSize={12} />
                    <YAxis fontSize={12} />
                    <Tooltip formatter={(v) => `${formatNumber(Number(v))} kWh`} />
                    <Bar dataKey="kwh" name="kWh" fill="#356AE6" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyChart message="No electricity meter readings recorded yet." />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Payment Status</CardTitle>
            <CardDescription>Distribution of active billing records by status</CardDescription>
          </CardHeader>
          <CardContent>
            {paymentStatusData.length > 0 ? (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={paymentStatusData}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                    <XAxis dataKey="name" fontSize={12} />
                    <YAxis allowDecimals={false} fontSize={12} />
                    <Tooltip />
                    <Bar dataKey="count" name="Bills" radius={[6, 6, 0, 0]}>
                      {paymentStatusData.map((_, i) => (
                        <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyChart message="No billing records generated yet." />
            )}
          </CardContent>
        </Card>
      </div>

      {/* 5th Chart + Occupancy Summary */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Room Category Distribution</CardTitle>
            <CardDescription>Rooms grouped by maximum occupant capacity</CardDescription>
          </CardHeader>
          <CardContent>
            {categoryData.length > 0 ? (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={categoryData} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                    <XAxis type="number" allowDecimals={false} fontSize={12} />
                    <YAxis type="category" dataKey="name" width={100} fontSize={12} />
                    <Tooltip />
                    <Bar dataKey="count" name="Rooms" fill="#1E3A8A" radius={[0, 6, 6, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyChart message="No rooms configured yet." />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Occupancy Summary</CardTitle>
            <CardDescription>Live capacity & rental potential</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Occupancy Rate</span>
                <span className="font-semibold">{occupancyRate}%</span>
              </div>
              <div className="h-2.5 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${occupancyRate}%` }} />
              </div>
            </div>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Occupied / Total</span>
                <span className="font-medium">
                  {occupiedRooms} / {totalRooms}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Active Renters</span>
                <span className="font-medium">{activeRenters}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Expected Monthly Rent</span>
                <span className="font-medium">{formatPeso(Number(d?.monthly_rental_income ?? 0))}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Monthly kWh</span>
                <span className="font-medium">{formatNumber(Number(d?.monthly_kwh ?? 0))} kWh</span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Additional Sections: Upcoming Due Dates, Recent Room Updates, Recent Activity */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-base">Upcoming Due Dates</CardTitle>
              <CardDescription>Unpaid & partial bills</CardDescription>
            </div>
            <CalendarClock className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            {upcomingDue.length === 0 ? (
              <p className="text-sm text-muted-foreground">No upcoming unpaid bills.</p>
            ) : (
              <ul className="space-y-3">
                {upcomingDue.map((b) => {
                  const renterName = (b.renters as { full_name?: string } | null)?.full_name ?? "Renter";
                  const roomNum = (b.rooms as { room_number?: string } | null)?.room_number ?? "—";
                  return (
                    <li key={b.id} className="flex items-center justify-between gap-2 border-b border-border/60 pb-2 last:border-0 last:pb-0">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{renterName}</p>
                        <p className="text-xs text-muted-foreground">
                          Room {roomNum} · Due {b.due_date ? formatShortDate(b.due_date) : "—"}
                        </p>
                      </div>
                      <span className="shrink-0 text-sm font-semibold">{formatPeso(Number(b.balance ?? 0))}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Recent Room Updates</CardTitle>
            <CardDescription>Latest modified rooms</CardDescription>
          </CardHeader>
          <CardContent>
            {recentRooms.length === 0 ? (
              <p className="text-sm text-muted-foreground">No rooms added yet.</p>
            ) : (
              <ul className="space-y-3">
                {recentRooms.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2 border-b border-border/60 pb-2 last:border-0 last:pb-0">
                    <div>
                      <p className="text-sm font-medium">Room {r.room_number}</p>
                      <p className="text-xs text-muted-foreground">{formatPeso(Number(r.monthly_rent))} / mo</p>
                    </div>
                    <Badge variant={r.status === "occupied" ? "default" : r.status === "vacant" ? "secondary" : "outline"}>
                      {ROOM_STATUS_LABEL[r.status as RoomStatus] ?? r.status}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-base">Recent Activity</CardTitle>
              <CardDescription>Latest system audit events</CardDescription>
            </div>
            <Activity className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            {recentActivity.length === 0 ? (
              <p className="text-sm text-muted-foreground">No recent activity logged yet.</p>
            ) : (
              <ul className="space-y-3">
                {recentActivity.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-2 border-b border-border/60 pb-2 last:border-0 last:pb-0">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium capitalize">
                        {a.action.replace(/_/g, " ")} · {a.entity_type}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {new Date(a.created_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
