import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function manilaToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const cronSecret = Deno.env.get("CRON_SECRET") ?? "";
  if (!supabaseUrl || !serviceKey || !cronSecret) {
    return json(500, { error: "Missing server configuration" });
  }

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (token !== cronSecret) return json(401, { error: "Unauthorized" });

  const admin = createClient(supabaseUrl, serviceKey);
  const today = manilaToday();
  const billingPeriod = `${today.slice(0, 7)}-01`;

  try {
    // 1. Mark past-due unpaid/partial bills as overdue
    const { data: overdueBills } = await admin
      .from("billing_records")
      .select("id, bill_number, renter_id, due_date, total_amount, balance, renters(full_name), rooms(room_number)")
      .in("status", ["unpaid", "partial"])
      .lt("due_date", today);

    for (const b of overdueBills ?? []) {
      await admin.from("billing_records").update({ status: "overdue" }).eq("id", b.id);
      await admin.from("notification_logs").insert({
        renter_id: b.renter_id,
        billing_record_id: b.id,
        channel: "in_app",
        notification_type: "overdue_billing",
        subject: `Overdue Bill ${b.bill_number}`,
        message: `${(b.renters as { full_name?: string } | null)?.full_name ?? "Renter"} (Room ${(b.rooms as { room_number?: string } | null)?.room_number ?? "—"}) is overdue (Due ${b.due_date}).`,
        status: "sent",
        sent_at: new Date().toISOString(),
      });
    }

    // 2. Check bills due today
    const { data: dueTodayBills } = await admin
      .from("billing_records")
      .select("id, bill_number, renter_id, due_date, total_amount, renters(full_name), rooms(room_number)")
      .in("status", ["unpaid", "partial"])
      .eq("due_date", today);

    for (const b of dueTodayBills ?? []) {
      await admin.from("notification_logs").insert({
        renter_id: b.renter_id,
        billing_record_id: b.id,
        channel: "in_app",
        notification_type: "upcoming_due",
        subject: `Bill Due Today: ${b.bill_number}`,
        message: `${(b.renters as { full_name?: string } | null)?.full_name ?? "Renter"} (Room ${(b.rooms as { room_number?: string } | null)?.room_number ?? "—"}) has a bill due today.`,
        status: "sent",
        sent_at: new Date().toISOString(),
      });
    }

    await admin.from("audit_logs").insert({
      action: "scheduled_billing_run",
      entity_type: "billing_records",
      new_data: {
        date: today,
        billing_period: billingPeriod,
        overdue_updated: overdueBills?.length ?? 0,
        due_today_count: dueTodayBills?.length ?? 0,
      },
    });

    return json(200, {
      ok: true,
      date: today,
      overdueUpdated: overdueBills?.length ?? 0,
      dueTodayCount: dueTodayBills?.length ?? 0,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await admin.from("notification_logs").insert({
      channel: "in_app",
      notification_type: "scheduled_billing_failed",
      subject: "Scheduled Billing Failed",
      message: msg,
      status: "failed",
      error: msg,
    });
    return json(500, { ok: false, error: msg });
  }
});
