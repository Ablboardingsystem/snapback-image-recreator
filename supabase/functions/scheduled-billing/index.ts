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

function addMonthsClamped(anchorIsoDate: string, monthsToAdd: number): string {
  const [year = 0, month = 1, day = 1] = anchorIsoDate.split("-").map(Number);
  const zeroBasedMonth = month - 1 + monthsToAdd;
  const targetYear = year + Math.floor(zeroBasedMonth / 12);
  const targetMonth = ((zeroBasedMonth % 12) + 12) % 12 + 1;
  const maxDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const clampedDay = Math.min(day, maxDay);
  return `${String(targetYear).padStart(4, "0")}-${String(targetMonth).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
}

function isDueOnDate(moveInIsoDate: string, targetIsoDate: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(moveInIsoDate) || targetIsoDate < moveInIsoDate) return false;
  for (let m = 1; m <= 240; m++) {
    const candidate = addMonthsClamped(moveInIsoDate, m);
    if (candidate === targetIsoDate) return true;
    if (candidate > targetIsoDate) return false;
  }
  return false;
}

function anniversaryInMonth(moveInIsoDate: string, yyyyMm: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(moveInIsoDate)) return null;
  for (let m = 1; m <= 240; m++) {
    const candidate = addMonthsClamped(moveInIsoDate, m);
    if (candidate.startsWith(yyyyMm)) return candidate;
    if (candidate.slice(0, 7) > yyyyMm) return null;
  }
  return null;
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

    // 4. Automated Resend Emails (Owner Monthly Summary + Individual Renter Due Reminders)
    const { data: emailPrefsLog } = await admin
      .from("audit_logs")
      .select("new_data")
      .eq("entity_type", "notification_preferences")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const emailPrefs = (emailPrefsLog?.new_data ?? {}) as {
      ownerSummaryEnabled?: boolean;
      ownerDueAlertEnabled?: boolean;
      renterReminderEnabled?: boolean;
    };
    const ownerSummaryEnabled = Boolean(emailPrefs.ownerSummaryEnabled);
    const ownerDueAlertEnabled = Boolean(emailPrefs.ownerDueAlertEnabled);
    const renterReminderEnabled = Boolean(emailPrefs.renterReminderEnabled);

    let ownerEmailSent = 0;
    let ownerDueAlertsSent = 0;
    let ownerDueAlertsFailed = 0;
    let renterEmailsSent = 0;
    let renterEmailsSkipped = 0;
    let renterEmailsFailed = 0;

    if (ownerSummaryEnabled || ownerDueAlertEnabled || renterReminderEnabled) {
      const currentYm = today.slice(0, 7);
      const currentPeriodKey = `${currentYm}-01`;
      const monthLabel = new Intl.DateTimeFormat("en-PH", {
        month: "long",
        year: "numeric",
        timeZone: "Asia/Manila",
      }).format(new Date());

      const [{ data: activeAssignments }, { data: periodBills }, { data: dismissalLogs }] = await Promise.all([
        admin
          .from("room_assignments")
          .select("id, renter_id, room_id, monthly_rent, start_date, renters(id, full_name, email, status), rooms(id, room_number, monthly_rate)")
          .eq("status", "active"),
        admin
          .from("billing_records")
          .select("id, renter_id, billing_period, due_date, rent_amount, electricity_amount, water_amount, other_amount, total_amount, amount_paid, balance, status")
          .neq("status", "void"),
        admin
          .from("audit_logs")
          .select("entity_id, action, new_data, created_at")
          .eq("entity_type", "billing_dismissal")
          .order("created_at", { ascending: false }),
      ]);

      const dismissedKeys = new Set<string>();
      const seenDismissal = new Set<string>();
      for (const row of dismissalLogs ?? []) {
        const raw = (row.new_data ?? {}) as { renterId?: string; billingPeriod?: string; active?: boolean };
        const rId = raw.renterId || row.entity_id || "";
        const period = raw.billingPeriod || "";
        if (!rId || !period) continue;
        const k = `${rId}::${period}`;
        if (seenDismissal.has(k)) continue;
        seenDismissal.add(k);
        if (row.action === "dismiss_pending_billing" && raw.active !== false) {
          dismissedKeys.add(k);
        }
      }

      const billByRenterPeriod = new Map<string, (typeof periodBills extends (infer T)[] | null ? T : never)>();
      for (const b of periodBills ?? []) {
        billByRenterPeriod.set(`${b.renter_id}::${b.billing_period}`, b);
      }

      const invokeEmail = async (body: Record<string, unknown>) => {
        const res = await fetch(`${supabaseUrl}/functions/v1/send-owner-notification`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${cronSecret}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        });
        return (await res.json().catch(() => ({}))) as { ok?: boolean; skipped?: boolean };
      };

      if (ownerSummaryEnabled) {
        const summaryRows: Array<Record<string, unknown>> = [];
        let unpaidCount = 0;
        let partialCount = 0;

        for (const a of activeAssignments ?? []) {
          const renter = a.renters as { id?: string; full_name?: string; status?: string } | null;
          const room = a.rooms as { room_number?: string; monthly_rate?: number } | null;
          if (!renter || renter.status !== "active") continue;
          const dueInMonth = anniversaryInMonth(a.start_date, currentYm);
          if (!dueInMonth) continue;

          const existingBill = billByRenterPeriod.get(`${a.renter_id}::${currentPeriodKey}`);
          if (existingBill?.status === "unpaid" || existingBill?.status === "overdue") unpaidCount++;
          if (existingBill?.status === "partial") partialCount++;

          const monthlyRent = existingBill ? Number(existingBill.rent_amount) : Number(a.monthly_rent || room?.monthly_rate || 0);
          const elec = existingBill ? Number(existingBill.electricity_amount) : 0;
          const water = existingBill ? Number(existingBill.water_amount) : 0;
          const other = existingBill ? Number(existingBill.other_amount) : 0;
          const totalDue = existingBill ? Number(existingBill.total_amount) : monthlyRent + elec + water + other;
          const amountPaid = existingBill ? Number(existingBill.amount_paid) : 0;
          const outstanding = existingBill ? Math.max(0, Number(existingBill.balance ?? totalDue - amountPaid)) : totalDue;

          summaryRows.push({
            renterName: renter.full_name ?? "Renter",
            roomNumber: room?.room_number ?? "—",
            dueDate: formatShortDate(dueInMonth),
            monthlyRent,
            electricityCharge: elec,
            waterCharge: water,
            otherCharges: other,
            totalDue,
            amountPaid,
            outstandingBalance: outstanding,
            invoiceStatus: existingBill ? existingBill.status : "pending_bill",
          });
        }

        if (summaryRows.length > 0) {
          const res = await invokeEmail({
            channel: "email",
            notificationType: "owner_monthly_summary",
            billingPeriod: currentPeriodKey,
            billingMonth: monthLabel,
            summaryRows,
            unpaidInvoiceCount: unpaidCount,
            partialInvoiceCount: partialCount,
          });
          if (res.ok) ownerEmailSent++;
        }
      }

      if (ownerDueAlertEnabled) {
        for (const a of activeAssignments ?? []) {
          const renter = a.renters as { id?: string; full_name?: string; status?: string } | null;
          const room = a.rooms as { room_number?: string; monthly_rate?: number } | null;
          if (!renter || renter.status !== "active") continue;
          if (!isDueOnDate(a.start_date, today)) continue;
          if (dismissedKeys.has(`${a.renter_id}::${currentPeriodKey}`)) continue;

          const existingBill = billByRenterPeriod.get(`${a.renter_id}::${currentPeriodKey}`);
          if (existingBill && (existingBill.status === "paid" || existingBill.status === "void")) {
            continue;
          }

          const monthlyRent = existingBill ? Number(existingBill.rent_amount) : Number(a.monthly_rent || room?.monthly_rate || 0);
          const elec = existingBill ? Number(existingBill.electricity_amount) : 0;
          const water = existingBill ? Number(existingBill.water_amount) : 0;
          const other = existingBill ? Number(existingBill.other_amount) : 0;
          const totalDue = existingBill ? Number(existingBill.total_amount) : monthlyRent + elec + water + other;
          const amountPaid = existingBill ? Number(existingBill.amount_paid) : 0;
          const outstanding = existingBill ? Math.max(0, Number(existingBill.balance ?? totalDue - amountPaid)) : Math.max(0, totalDue);
          if (outstanding <= 0) continue;

          const res = await invokeEmail({
            channel: "email",
            notificationType: "owner_due_collection_alert",
            renterId: a.renter_id,
            billingRecordId: existingBill?.id ?? null,
            renterName: renter.full_name ?? "Renter",
            roomNumber: room?.room_number ?? "—",
            moveInDate: formatShortDate(a.start_date),
            billingPeriod: currentPeriodKey,
            dueDate: formatShortDate(today),
            dueDateKey: today,
            monthlyRent,
            electricityCharge: elec,
            waterCharge: water,
            otherCharge: other,
            totalAmountDue: totalDue,
            amountPaid,
            outstandingBalance: outstanding,
          });
          if (res.ok) ownerDueAlertsSent++;
          else if (!res.skipped) ownerDueAlertsFailed++;
        }
      }

      if (renterReminderEnabled) {
        for (const a of activeAssignments ?? []) {
          const renter = a.renters as { id?: string; full_name?: string; email?: string; status?: string } | null;
          const room = a.rooms as { room_number?: string; monthly_rate?: number } | null;
          if (!renter || renter.status !== "active") continue;
          const dueInMonth = anniversaryInMonth(a.start_date, currentYm);
          if (!dueInMonth || dueInMonth > today) continue;
          if (dismissedKeys.has(`${a.renter_id}::${currentPeriodKey}`)) continue;

          const existingBill = billByRenterPeriod.get(`${a.renter_id}::${currentPeriodKey}`);
          if (existingBill && (existingBill.status === "paid" || existingBill.status === "void" || Number(existingBill.balance ?? 0) <= 0)) {
            continue;
          }

          const monthlyRent = existingBill ? Number(existingBill.rent_amount) : Number(a.monthly_rent || room?.monthly_rate || 0);
          const elec = existingBill ? Number(existingBill.electricity_amount) : 0;
          const water = existingBill ? Number(existingBill.water_amount) : 0;
          const other = existingBill ? Number(existingBill.other_amount) : 0;
          const totalDue = existingBill ? Number(existingBill.total_amount) : monthlyRent + elec + water + other;
          const amountPaid = existingBill ? Number(existingBill.amount_paid) : 0;
          const outstanding = existingBill ? Math.max(0, Number(existingBill.balance ?? totalDue - amountPaid)) : totalDue;

          const res = await invokeEmail({
            channel: "email",
            notificationType: "renter_due_reminder",
            renterId: a.renter_id,
            billingRecordId: existingBill?.id ?? null,
            renterName: renter.full_name ?? "Renter",
            roomNumber: room?.room_number ?? "—",
            billingPeriod: currentPeriodKey,
            dueDate: formatShortDate(dueInMonth),
            dueDateKey: dueInMonth,
            monthlyRent,
            electricityCharge: elec,
            waterCharge: water,
            internetCharge: 0,
            otherCharge: other,
            totalAmountDue: totalDue,
            amountPaid,
            outstandingBalance: outstanding,
          });
          if (res.ok) renterEmailsSent++;
          else if (res.skipped) renterEmailsSkipped++;
          else renterEmailsFailed++;
        }
      }
    }

    return json(200, {
      ok: true,
      date: today,
      overdueUpdated: newlyOverdue?.length ?? 0,
      smsSent,
      smsFailed,
      ownerEmailSent,
      ownerDueAlertsSent,
      ownerDueAlertsFailed,
      renterEmailsSent,
      renterEmailsSkipped,
      renterEmailsFailed,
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
