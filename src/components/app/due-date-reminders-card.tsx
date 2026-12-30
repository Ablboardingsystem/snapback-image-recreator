import { AlertTriangle, CalendarCheck2, CalendarClock, Clock, ReceiptText } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatShortDate } from "@/lib/billing-dates";
import type { DashboardDueRemindersSummary, DashboardReminderItem } from "@/lib/due-reminders";
import { formatPeso } from "@/lib/format";

function statusBadgeVariant(status: DashboardReminderItem["status"]) {
  if (status === "Overdue") return "destructive" as const;
  if (status === "Due Today") return "default" as const;
  if (status === "Due Soon" || status === "Partially Paid") return "secondary" as const;
  return "outline" as const;
}

function formatDaysLeft(daysLeft: number): string {
  if (daysLeft < 0) {
    const overdueDays = Math.abs(daysLeft);
    return `${overdueDays} day${overdueDays === 1 ? "" : "s"} overdue`;
  }
  if (daysLeft === 0) return "Due Today";
  return `in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`;
}

export function DueDateRemindersCard({
  summary,
  isLoading,
  error,
  onSelectReminder,
}: {
  summary: DashboardDueRemindersSummary;
  isLoading: boolean;
  error: Error | null;
  onSelectReminder: (item: DashboardReminderItem) => void;
}) {
  const cards = [
    {
      label: "Overdue Accounts",
      value: String(summary.overdueAccounts),
      icon: AlertTriangle,
      tone: summary.overdueAccounts > 0 ? "text-rose-600 bg-rose-500/10" : "text-muted-foreground bg-muted",
    },
    {
      label: "Due Today",
      value: String(summary.dueToday),
      icon: Clock,
      tone: summary.dueToday > 0 ? "text-amber-600 bg-amber-500/10" : "text-muted-foreground bg-muted",
    },
    {
      label: "Due Within 7 Days",
      value: String(summary.dueWithin7Days),
      icon: CalendarClock,
      tone: summary.dueWithin7Days > 0 ? "text-sky-600 bg-sky-500/10" : "text-muted-foreground bg-muted",
    },
    {
      label: "Next Unpaid Bills",
      value: String(summary.nextUnpaidBills),
      icon: ReceiptText,
      tone: "text-primary bg-primary/10",
    },
    {
      label: "Total Outstanding Balance",
      value: formatPeso(summary.totalOutstandingBalance),
      icon: CalendarCheck2,
      tone: summary.totalOutstandingBalance > 0 ? "text-rose-600 bg-rose-500/10" : "text-emerald-600 bg-emerald-500/10",
    },
  ];

  return (
    <Card className="border-primary/20">
      <CardHeader className="space-y-3 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base tracking-wide uppercase">
              BOARDING HOUSE | DUE DATE REMINDERS
            </CardTitle>
            <CardDescription>
              Today: {formatShortDate(summary.todayIso)} (Asia/Manila) · Click any row to open its Room Rental Account & Ledger
            </CardDescription>
          </div>
          {summary.nextDue && (
            <button
              type="button"
              onClick={() => onSelectReminder(summary.nextDue!)}
              className={`rounded-lg border px-3 py-1.5 text-left text-xs font-semibold transition hover:opacity-90 ${
                summary.nextDue.daysLeft < 0
                  ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                  : summary.nextDue.daysLeft === 0
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              }`}
            >
              NEXT DUE: {summary.nextDue.roomName} · {formatShortDate(summary.nextDue.dueDate)} ·{" "}
              {formatDaysLeft(summary.nextDue.daysLeft)}
            </button>
          )}
        </div>

        {/* 5 Summary Cards */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {cards.map((c) => {
            const Icon = c.icon;
            return (
              <div
                key={c.label}
                className="flex items-center justify-between rounded-lg border border-border bg-card p-3"
              >
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-muted-foreground">{c.label}</p>
                  <p className="mt-0.5 truncate text-lg font-bold">{c.value}</p>
                </div>
                <div className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${c.tone}`}>
                  <Icon className="size-4" />
                </div>
              </div>
            );
          })}
        </div>
      </CardHeader>

      <CardContent>
        {isLoading ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Loading due date reminders...</p>
        ) : error ? (
          <p className="py-6 text-center text-sm text-destructive">{error.message}</p>
        ) : summary.items.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border py-8 text-center">
            <p className="text-sm font-medium text-muted-foreground">
              No unpaid or overdue bills right now.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table className="text-xs sm:text-sm">
              <TableHeader>
                <TableRow>
                  <TableHead>Room</TableHead>
                  <TableHead>Renter</TableHead>
                  <TableHead>Billing Period</TableHead>
                  <TableHead>Due Date</TableHead>
                  <TableHead>Days Left</TableHead>
                  <TableHead className="text-right">Amount Due</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {summary.items.map((item) => {
                  const rowTone =
                    item.daysLeft < 0
                      ? "bg-rose-500/5 hover:bg-rose-500/10"
                      : item.daysLeft === 0
                        ? "bg-amber-500/5 hover:bg-amber-500/10"
                        : "hover:bg-muted/50";
                  return (
                    <TableRow
                      key={item.billId}
                      className={`cursor-pointer transition-colors ${rowTone}`}
                      onClick={() => onSelectReminder(item)}
                    >
                      <TableCell className="font-semibold">{item.roomName}</TableCell>
                      <TableCell>{item.renterName}</TableCell>
                      <TableCell className="whitespace-nowrap">{item.billingPeriod}</TableCell>
                      <TableCell className="whitespace-nowrap">{formatShortDate(item.dueDate)}</TableCell>
                      <TableCell
                        className={`whitespace-nowrap font-medium ${
                          item.daysLeft < 0
                            ? "text-rose-600"
                            : item.daysLeft === 0
                              ? "text-amber-600"
                              : "text-muted-foreground"
                        }`}
                      >
                        {formatDaysLeft(item.daysLeft)}
                      </TableCell>
                      <TableCell className="text-right">{formatPeso(item.amountDue)}</TableCell>
                      <TableCell className="text-right font-bold">{formatPeso(item.balance)}</TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1">
                          <Badge variant={statusBadgeVariant(item.status)}>{item.status}</Badge>
                          {item.isPartiallyPaid && item.status !== "Partially Paid" && (
                            <Badge variant="outline" className="text-[10px]">
                              Partially Paid
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
