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

function normalizePhMobile(input: string): string {
  const digits = input.replace(/[^\d+]/g, "");
  if (/^\+639\d{9}$/.test(digits)) return digits;
  if (/^639\d{9}$/.test(digits)) return `+${digits}`;
  if (/^09\d{9}$/.test(digits)) return `+63${digits.slice(1)}`;
  if (/^9\d{9}$/.test(digits)) return `+63${digits}`;
  return "";
}

function daysRelativeToDueDate(dueDateIso: string, todayIso: string): number {
  return Math.round((Date.parse(`${todayIso}T00:00:00Z`) - Date.parse(`${dueDateIso}T00:00:00Z`)) / 86_400_000);
}

function formatShortDate(isoDate: string): string {
  return new Intl.DateTimeFormat("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${isoDate}T00:00:00Z`));
}

function fmtPhp(amount: number): string {
  return new Intl.NumberFormat("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
}

async function sendSemaphoreSms(params: {
  apiKey: string;
  senderName: string;
  recipient: string;
  message: string;
}): Promise<{ ok: boolean; responseText: string }> {
  for (let attempt = 0; attempt <= 2; attempt++) {
    try {
      const res = await fetch("https://api.semaphore.co/api/v4/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apikey: params.apiKey,
          number: params.recipient,
          message: params.message,
          sendername: params.senderName,
        }),
      });
      const text = await res.text();
      if (res.ok) return { ok: true, responseText: text };
      if (res.status < 500 || attempt === 2) return { ok: false, responseText: text };
    } catch (err) {
      if (attempt === 2) return { ok: false, responseText: err instanceof Error ? err.message : String(err) };
    }
    await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
  }
  return { ok: false, responseText: "Unknown SMS error" };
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
  const semaphoreKey = Deno.env.get("SEMAPHORE_API_KEY") ?? "";
  const senderName = Deno.env.get("SEMAPHORE_SENDER_NAME") ?? "ABL";

  try {
    const { data: settings } = await admin.from("system_settings").select("*").limit(1).maybeSingle();
    const { data: ownerProfile } = await admin.from("profiles").select("mobile").limit(1).maybeSingle();
    const ownerMobile = normalizePhMobile(settings?.owner_mobile?.trim() || ownerProfile?.mobile?.trim() || "");

    const { data: smsPrefsLog } = await admin
      .from("audit_logs")
      .select("new_data")
      .eq("entity_type", "sms_preferences")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const prefs = (smsPrefsLog?.new_data ?? {}) as {
      smsEnabled?: boolean;
      upcomingDueEnabled?: boolean;
      dueTodayEnabled?: boolean;
      overdueEnabled?: boolean;
      monthlySummaryEnabled?: boolean;
    };

    const smsEnabled = Boolean(prefs.smsEnabled);
    const upcomingEnabled = prefs.upcomingDueEnabled ?? true;
    const dueTodayEnabled = prefs.dueTodayEnabled ?? true;
    const overdueEnabled = prefs.overdueEnabled ?? true;
    const monthlyEnabled = prefs.monthlySummaryEnabled ?? true;

    // 1. Mark past-due unpaid/partial bills as overdue
    const { data: newlyOverdue } = await admin
      .from("billing_records")
      .select("id")
      .in("status", ["unpaid", "partial"])
      .lt("due_date", today);

    for (const b of newlyOverdue ?? []) {
      await admin.from("billing_records").update({ status: "overdue" }).eq("id", b.id);
    }

    // 2. Evaluate all open bills for scheduled SMS reminders (-3 days, 0 days, +3n days)
    const { data: openBills } = await admin
      .from("billing_records")
      .select("id, bill_number, renter_id, due_date, rent_amount, total_amount, amount_paid, balance, status, renters(full_name), rooms(room_number)")
      .in("status", ["unpaid", "partial", "overdue"]);

    let smsSent = 0;
    let smsFailed = 0;

    for (const b of openBills ?? []) {
      const remaining = Math.max(0, Number(b.balance ?? Number(b.total_amount) - Number(b.amount_paid)));
      if (!b.due_date || remaining <= 0) continue;

      const diff = daysRelativeToDueDate(b.due_date, today);
      let kind: "sms_upcoming_3d" | "sms_due_today" | "sms_overdue_3d" | null = null;
      if (diff === -3 && upcomingEnabled) kind = "sms_upcoming_3d";
      else if (diff === 0 && dueTodayEnabled) kind = "sms_due_today";
      else if (diff > 0 && diff % 3 === 0 && overdueEnabled) kind = "sms_overdue_3d";

      if (!kind || !smsEnabled) continue;

      // Duplicate prevention for same bill + reminder schedule + Manila day
      const { data: dup } = await admin
        .from("notification_logs")
        .select("id")
        .eq("billing_record_id", b.id)
        .eq("notification_type", kind)
        .eq("channel", "sms")
        .eq("status", "sent")
        .gte("created_at", `${today}T00:00:00+08:00`)
        .limit(1);

      if (dup && dup.length > 0) continue;

      const renterName = (b.renters as { full_name?: string } | null)?.full_name ?? "Renter";
      const roomNum = (b.rooms as { room_number?: string } | null)?.room_number ?? "—";
      const msg =
        kind === "sms_overdue_3d"
          ? `ABL BOARDING HOUSE ALERT\n\nOVERDUE RENT!\n\nRenter: ${renterName}\nRoom: ${roomNum}\nDue Date: ${formatShortDate(b.due_date)}\nOutstanding Balance: PHP ${fmtPhp(remaining)}\n\nPlease follow up on this unpaid rental balance.`
          : kind === "sms_due_today"
            ? `ABL BOARDING HOUSE ALERT\n\nRent Due Today!\n\nRenter: ${renterName}\nRoom: ${roomNum}\nMonthly Rent: PHP ${fmtPhp(Number(b.rent_amount))}\nDue Date: ${formatShortDate(b.due_date)}\nOutstanding: PHP ${fmtPhp(remaining)}\n\nPlease collect the rental payment.`
            : `ABL BOARDING HOUSE ALERT\n\nRent Due in 3 Days!\n\nRenter: ${renterName}\nRoom: ${roomNum}\nMonthly Rent: PHP ${fmtPhp(Number(b.rent_amount))}\nDue Date: ${formatShortDate(b.due_date)}\nOutstanding: PHP ${fmtPhp(remaining)}\n\nPlease prepare for rental collection.`;

      if (!semaphoreKey || !ownerMobile) {
        smsFailed++;
        await admin.from("notification_logs").insert({
          renter_id: b.renter_id,
          billing_record_id: b.id,
          channel: "sms",
          notification_type: kind,
          subject: `SMS to ${ownerMobile || "owner"}`,
          message: msg,
          status: "failed",
          error: !semaphoreKey ? "SEMAPHORE_API_KEY not configured" : "Owner +63 mobile not configured",
        });
        continue;
      }

      const res = await sendSemaphoreSms({
        apiKey: semaphoreKey,
        senderName,
        recipient: ownerMobile,
        message: msg,
      });

      if (res.ok) smsSent++;
      else smsFailed++;

      await admin.from("notification_logs").insert({
        renter_id: b.renter_id,
        billing_record_id: b.id,
        channel: "sms",
        notification_type: kind,
        subject: `SMS to ${ownerMobile}`,
        message: msg,
        status: res.ok ? "sent" : "failed",
        sent_at: res.ok ? new Date().toISOString() : null,
        error: res.ok ? null : res.responseText,
      });
    }

    // 3. Monthly Collection Summary SMS on the 1st day of the month
    if (today.endsWith("-01") && smsEnabled && monthlyEnabled) {
      const { data: dupMonthly } = await admin
        .from("notification_logs")
        .select("id")
        .eq("notification_type", "sms_monthly_summary")
        .eq("channel", "sms")
        .eq("status", "sent")
        .gte("created_at", `${today}T00:00:00+08:00`)
        .limit(1);

      if (!dupMonthly || dupMonthly.length === 0) {
        const { data: allBills } = await admin
          .from("billing_records")
          .select("renter_id, total_amount, amount_paid, balance, status")
          .neq("status", "void");
        const { data: allPayments } = await admin.from("payments").select("amount, notes");

        const totalRentDue = (allBills ?? []).reduce((s, x) => s + Number(x.total_amount), 0);
        const totalCollected = (allPayments ?? [])
          .filter((p) => !String(p.notes ?? "").includes("[REVERSED]"))
          .reduce((s, p) => s + Number(p.amount), 0);
        const outstanding = (allBills ?? [])
          .filter((x) => x.status !== "paid")
          .reduce((s, x) => s + Math.max(0, Number(x.balance ?? 0)), 0);
        const rentersDue = new Set((allBills ?? []).filter((x) => x.status !== "paid").map((x) => x.renter_id)).size;
        const overdueRenters = new Set((allBills ?? []).filter((x) => x.status === "overdue").map((x) => x.renter_id)).size;
        const monthLabel = new Intl.DateTimeFormat("en-PH", {
          month: "long",
          year: "numeric",
          timeZone: "Asia/Manila",
        }).format(new Date());

        const summaryMsg = `ABL MONTHLY COLLECTION REPORT\n\nMonth: ${monthLabel}\n\nTotal Rent Due: PHP ${fmtPhp(totalRentDue)}\nTotal Collected: PHP ${fmtPhp(totalCollected)}\nOutstanding: PHP ${fmtPhp(outstanding)}\nRenters Due: ${rentersDue}\nOverdue Renters: ${overdueRenters}\n\nPlease check the system dashboard for details.`;

        if (semaphoreKey && ownerMobile) {
          const res = await sendSemaphoreSms({
            apiKey: semaphoreKey,
            senderName,
            recipient: ownerMobile,
            message: summaryMsg,
          });
          await admin.from("notification_logs").insert({
            channel: "sms",
            notification_type: "sms_monthly_summary",
            subject: `Monthly SMS Summary to ${ownerMobile}`,
            message: summaryMsg,
            status: res.ok ? "sent" : "failed",
            sent_at: res.ok ? new Date().toISOString() : null,
            error: res.ok ? null : res.responseText,
          });
        }
      }
    }

    await admin.from("audit_logs").insert({
      action: "scheduled_billing_run",
      entity_type: "billing_records",
      new_data: {
        date: today,
        billing_period: billingPeriod,
        overdue_updated: newlyOverdue?.length ?? 0,
        sms_sent: smsSent,
        sms_failed: smsFailed,
      },
    });

    return json(200, {
      ok: true,
      date: today,
      overdueUpdated: newlyOverdue?.length ?? 0,
      smsSent,
      smsFailed,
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
