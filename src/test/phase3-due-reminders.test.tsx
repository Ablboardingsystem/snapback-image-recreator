import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { DueDateRemindersCard } from "@/components/app/due-date-reminders-card";
import {
  buildDashboardDueReminders,
  deriveReliableMonthNumber,
  type DashboardReminderAssignmentInput,
  type DashboardReminderBillInput,
} from "@/lib/due-reminders";

const activeAssignments: DashboardReminderAssignmentInput[] = [
  {
    id: "a-1",
    renter_id: "r-1",
    room_id: "room-1",
    start_date: "2026-11-16",
    status: "active",
    renters: { full_name: "Ana Cruz", status: "active" },
    rooms: { room_number: "Pink Room" },
  },
  {
    id: "a-2",
    renter_id: "r-2",
    room_id: "room-2",
    start_date: "2026-11-30",
    status: "active",
    renters: { full_name: "Ben Reyes", status: "active" },
    rooms: { room_number: "Orange Room" },
  },
  {
    id: "a-3",
    renter_id: "r-3",
    room_id: "room-3",
    start_date: "2026-12-03",
    status: "active",
    renters: { full_name: "Cara Lim", status: "active" },
    rooms: { room_number: "Blue Room" },
  },
  {
    id: "a-4",
    renter_id: "r-4",
    room_id: "room-4",
    start_date: "2024-01-31",
    status: "active",
    renters: { full_name: "Dan Sy", status: "active" },
    rooms: { room_number: "104" },
  },
];

const sampleBills: DashboardReminderBillInput[] = [
  // Overdue oldest (-10 days)
  {
    id: "b-overdue-old",
    bill_number: "INV-001",
    renter_id: "r-1",
    room_id: "room-1",
    assignment_id: "a-1",
    billing_period: "2026-12-01",
    due_date: "2026-12-20",
    month_number: 1,
    period_start: "2026-11-20",
    period_end: "2026-12-20",
    status: "unpaid",
    total_amount: 6000,
    amount_paid: 0,
    balance: 6000,
  },
  // Due today (2026-12-30)
  {
    id: "b-due-today",
    bill_number: "INV-002",
    renter_id: "r-2",
    room_id: "room-2",
    assignment_id: "a-2",
    billing_period: "2026-12-01",
    due_date: "2026-12-30",
    month_number: 1,
    period_start: "2026-11-30",
    period_end: "2026-12-30",
    status: "unpaid",
    total_amount: 5500,
    amount_paid: 0,
    balance: 5500,
  },
  // Due within 7 days (+4 days) + partial payment (2000 paid, 3000 balance)
  {
    id: "b-due-soon",
    bill_number: "INV-003",
    renter_id: "r-3",
    room_id: "room-3",
    assignment_id: "a-3",
    billing_period: "2027-01-01",
    due_date: "2027-01-03",
    month_number: 1,
    period_start: "2026-12-03",
    period_end: "2027-01-03",
    status: "partial",
    total_amount: 5000,
    amount_paid: 2000,
    balance: 3000,
    payments: [
      { amount: 2000, notes: "" },
      { amount: 1000, notes: "[REVERSED] Mistake" },
    ],
  },
  // Future upcoming (>7 days) + partial payment
  {
    id: "b-upcoming-partial",
    bill_number: "INV-004",
    renter_id: "r-4",
    room_id: "room-4",
    assignment_id: "a-4",
    billing_period: "2027-01-01",
    due_date: "2027-01-15",
    month_number: 2,
    period_start: "2026-12-15",
    period_end: "2027-01-15",
    status: "partial",
    total_amount: 5000,
    amount_paid: 1000,
    balance: 4000,
  },
  // Fully paid (must be excluded)
  {
    id: "b-paid",
    bill_number: "INV-005",
    renter_id: "r-1",
    room_id: "room-1",
    assignment_id: "a-1",
    billing_period: "2026-11-01",
    due_date: "2026-11-20",
    status: "paid",
    total_amount: 5000,
    amount_paid: 5000,
    balance: 0,
  },
  // Void bill (must be excluded)
  {
    id: "b-void",
    bill_number: "INV-006",
    renter_id: "r-2",
    room_id: "room-2",
    assignment_id: "a-2",
    billing_period: "2026-11-01",
    due_date: "2026-11-30",
    status: "void",
    total_amount: 5000,
    amount_paid: 0,
    balance: 5000,
  },
  // Vacant room without active assignment (must be excluded)
  {
    id: "b-vacant-room",
    bill_number: "INV-007",
    renter_id: "r-vacant",
    room_id: "room-vacant",
    assignment_id: "a-ended",
    billing_period: "2026-12-01",
    due_date: "2026-12-25",
    status: "unpaid",
    total_amount: 5000,
    amount_paid: 0,
    balance: 5000,
  },
];

describe("Phase 3: Dashboard Due Date Reminders", () => {
  it("computes counts, priority sorting, exclusions, and partial balances", () => {
    const summary = buildDashboardDueReminders({
      bills: sampleBills,
      activeAssignments,
      todayIso: "2026-12-30",
    });

    expect(summary.overdueAccounts).toBe(1);
    expect(summary.dueToday).toBe(1);
    expect(summary.dueWithin7Days).toBe(1);
    expect(summary.nextUnpaidBills).toBe(4);
    expect(summary.totalOutstandingBalance).toBe(18500); // 6000 + 5500 + 3000 + 4000

    expect(summary.items.map((i) => i.billId)).toEqual([
      "b-overdue-old",
      "b-due-today",
      "b-due-soon",
      "b-upcoming-partial",
    ]);

    expect(summary.items[0]?.status).toBe("Overdue");
    expect(summary.items[0]?.daysLeft).toBe(-10);
    expect(summary.items[1]?.status).toBe("Due Today");
    expect(summary.items[1]?.daysLeft).toBe(0);
    expect(summary.items[2]?.status).toBe("Due Soon");
    expect(summary.items[2]?.isPartiallyPaid).toBe(true);
    expect(summary.items[2]?.balance).toBe(3000); // ignores [REVERSED] payment
    expect(summary.items[3]?.status).toBe("Partially Paid");
  });

  it("handles leap-year and month-end due date fallback from move-in date without duplicating bills", () => {
    const summary = buildDashboardDueReminders({
      bills: [
        {
          id: "b-leap",
          bill_number: "INV-LEAP",
          renter_id: "r-4",
          room_id: "room-4",
          assignment_id: "a-4", // move-in 2024-01-31
          billing_period: "2024-02-01",
          due_date: null,
          month_number: 1,
          status: "unpaid",
          total_amount: 5000,
          amount_paid: 0,
          balance: 5000,
        },
        // Duplicate same billId should be deduplicated
        {
          id: "b-leap",
          bill_number: "INV-LEAP",
          renter_id: "r-4",
          room_id: "room-4",
          assignment_id: "a-4",
          billing_period: "2024-02-01",
          due_date: null,
          month_number: 1,
          status: "unpaid",
          total_amount: 5000,
          amount_paid: 0,
          balance: 5000,
        },
      ],
      activeAssignments,
      todayIso: "2024-02-29",
    });

    expect(summary.items).toHaveLength(1);
    expect(summary.items[0]?.dueDate).toBe("2024-02-29");
    expect(summary.items[0]?.status).toBe("Due Today");
  });

  it("renders DueDateRemindersCard and invokes onSelectReminder when clicking a row", () => {
    const summary = buildDashboardDueReminders({
      bills: sampleBills,
      activeAssignments,
      todayIso: "2026-12-30",
    });
    const onSelect = vi.fn();

    render(
      <DueDateRemindersCard
        summary={summary}
        isLoading={false}
        error={null}
        onSelectReminder={onSelect}
      />,
    );

    expect(screen.getByText(/BOARDING HOUSE \| DUE DATE REMINDERS/i)).toBeInTheDocument();
    expect(screen.getByText("Overdue Accounts")).toBeInTheDocument();
    expect(screen.getByText("Total Outstanding Balance")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Ana Cruz"));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]?.[0]).toMatchObject({
      roomId: "room-1",
      monthNumber: 1,
    });
  });

  it("derives reliable month_number for legacy null-month bills and returns null for off-cycle bills", () => {
    expect(deriveReliableMonthNumber("2026-11-16", "2027-01-16")).toBe(2);
    expect(deriveReliableMonthNumber("2026-11-16", "2027-01-10")).toBeNull();

    const summary = buildDashboardDueReminders({
      bills: [
        {
          id: "b-legacy-match",
          bill_number: "INV-LEGACY-1",
          renter_id: "r-1",
          room_id: "room-1",
          assignment_id: "a-1", // move-in 2026-11-16
          billing_period: "2027-01-01",
          due_date: "2027-01-16",
          month_number: null,
          status: "unpaid",
          total_amount: 5000,
          amount_paid: 0,
          balance: 5000,
        },
        {
          id: "b-legacy-offcycle",
          bill_number: "INV-LEGACY-2",
          renter_id: "r-2",
          room_id: "room-2",
          assignment_id: "a-2", // move-in 2026-11-30
          billing_period: "2027-01-01",
          due_date: "2027-01-10",
          month_number: null,
          status: "unpaid",
          total_amount: 5000,
          amount_paid: 0,
          balance: 5000,
        },
      ],
      activeAssignments,
      todayIso: "2026-12-30",
    });

    const matched = summary.items.find((i) => i.billId === "b-legacy-match");
    const offcycle = summary.items.find((i) => i.billId === "b-legacy-offcycle");
    expect(matched?.monthNumber).toBe(2);
    expect(offcycle?.monthNumber).toBeNull();
  });
});
