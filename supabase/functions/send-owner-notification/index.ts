import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface NotificationPayload {
  channel: "email" | "sms";
  notificationType:
    | "upcoming_due"
    | "billing_generated"
    | "payment_received"
    | "partial_payment"
    | "overdue_billing"
    | "outstanding_balance"
    | "monthly_collection_summary"
    | "scheduled_billing_failed"
    | "test";
  renterId?: string | null;
  billingRecordId?: string | null;
  invoiceNumber?: string;
  renterName?: string;
  roomNumber?: string;
  billingPeriod?: string;
  dueDate?: string;
  monthlyRent?: number;
  electricityKwh?: number;
  electricityCharge?: number;
  waterCharge?: number;
  previousBalance?: number;
  totalAmountDue?: number;
  amountPaid?: number;
  outstandingBalance?: number;
  customMessage?: string;
  recipientEmail?: string;
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function normalizePhMobile(input: string): string {
  const digits = input.replace(/[^\d+]/g, "");
  if (/^\+639\d{9}$/.test(digits)) return digits;
  if (/^639\d{9}$/.test(digits)) return `+${digits}`;
  if (/^09\d{9}$/.test(digits)) return `+63${digits.slice(1)}`;
  if (/^9\d{9}$/.test(digits)) return `+63${digits}`;
  return "";
}

async function sendWithRetry(fn: () => Promise<Response>, retries = 2): Promise<Response> {
  let lastErr: unknown;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fn();
      if (res.status < 500 || i === retries) return res;
    } catch (err) {
      lastErr = err;
      if (i === retries) throw err;
    }
    await new Promise((r) => setTimeout(r, 400 * (i + 1)));
  }
  throw lastErr;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const cronSecret = Deno.env.get("CRON_SECRET") ?? "";
  if (!supabaseUrl || !serviceKey) return json(500, { error: "Missing Supabase server credentials" });

  const authHeader = req.headers.get("authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) return json(401, { error: "Unauthorized" });

  const admin = createClient(supabaseUrl, serviceKey);
  const isCron = Boolean(cronSecret && token === cronSecret);

  if (!isCron) {
    const { data: userData, error: userErr } = await admin.auth.getUser(token);
    if (userErr || !userData.user) return json(401, { error: "Invalid token" });
    const { data: isOwner } = await admin.rpc("has_role", {
      _user_id: userData.user.id,
      _role: "owner",
    });
    if (!isOwner) return json(403, { error: "Owner access required" });
  }

  const payload = (await req.json()) as NotificationPayload;
  const { data: settings } = await admin.from("system_settings").select("*").limit(1).maybeSingle();
  const { data: ownerProfile } = await admin.from("profiles").select("mobile").limit(1).maybeSingle();

  const ownerEmail = settings?.owner_email?.trim() ?? "";
  const ownerMobile = normalizePhMobile(settings?.owner_mobile?.trim() || ownerProfile?.mobile?.trim() || "");
  const bhName = settings?.boarding_house_name ?? "ABL Boarding House";

  if (payload.notificationType !== "test" && payload.billingRecordId) {
    // Stop collection reminders for fully paid or voided bills
    if (
      payload.notificationType === "upcoming_due" ||
      payload.notificationType === "overdue_billing" ||
      payload.notificationType === "outstanding_balance"
    ) {
      const { data: billStatusRow } = await admin
        .from("billing_records")
        .select("status, balance")
        .eq("id", payload.billingRecordId)
        .maybeSingle();
      if (billStatusRow && (billStatusRow.status === "paid" || billStatusRow.status === "void" || Number(billStatusRow.balance ?? 0) <= 0)) {
        return json(200, { skipped: true, reason: "Collection reminder skipped for settled/void bill" });
      }
    }

    const todayPrefix = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
    const { data: existing } = await admin
      .from("notification_logs")
      .select("id")
      .eq("billing_record_id", payload.billingRecordId)
      .eq("notification_type", payload.notificationType)
      .eq("channel", payload.channel)
      .eq("status", "sent")
      .gte("created_at", `${todayPrefix}T00:00:00+08:00`)
      .limit(1);

    if (existing && existing.length > 0) {
      return json(200, { skipped: true, reason: "Duplicate notification prevented for today" });
    }
  }

  const subject = `[${bhName}] ${payload.notificationType.replace(/_/g, " ").toUpperCase()}`;

  if (payload.channel === "email") {
    const resendKey = (Deno.env.get("RESEND_API_KEY") ?? "").trim();
    const fromEmail = (Deno.env.get("RESEND_FROM_EMAIL") ?? "").trim() || "onboarding@resend.dev";
    const targetEmail =
      payload.notificationType === "test" && payload.recipientEmail?.trim()
        ? payload.recipientEmail.trim()
        : ownerEmail;

    if (!resendKey || !targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      const errMsg = !resendKey
        ? "RESEND_API_KEY secret is not configured in Lovable Cloud."
        : !targetEmail
          ? "Owner email / test recipient email is not configured."
          : `Invalid recipient email address: ${targetEmail}`;
      await admin.from("notification_logs").insert({
        renter_id: payload.renterId ?? null,
        billing_record_id: payload.billingRecordId ?? null,
        channel: "email",
        notification_type: payload.notificationType,
        subject,
        message: errMsg,
        status: "failed",
        error: errMsg,
      });
      return json(400, { ok: false, error: errMsg });
    }

    const emailHtml = `
      <h2>${bhName} — ${payload.notificationType.replace(/_/g, " ").toUpperCase()}</h2>
      <p>${payload.customMessage ?? ""}</p>
      <ul>
        ${payload.invoiceNumber ? `<li><strong>Invoice Number:</strong> ${payload.invoiceNumber}</li>` : ""}
        <li><strong>Renter Name:</strong> ${payload.renterName ?? "—"}</li>
        <li><strong>Room Number:</strong> ${payload.roomNumber ?? "—"}</li>
        <li><strong>Billing Period:</strong> ${payload.billingPeriod ?? "—"}</li>
        <li><strong>Due Date:</strong> ${payload.dueDate ?? "—"}</li>
        <li><strong>Total Amount Due:</strong> ₱${Number(payload.totalAmountDue ?? 0).toFixed(2)}</li>
        <li><strong>Amount Paid:</strong> ₱${Number(payload.amountPaid ?? 0).toFixed(2)}</li>
        <li><strong>Outstanding Balance:</strong> ₱${Number(payload.outstandingBalance ?? payload.totalAmountDue ?? 0).toFixed(2)}</li>
      </ul>
    `;

    const res = await sendWithRetry(() =>
      fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: fromEmail, to: [targetEmail], subject, html: emailHtml }),
      }),
    );

    const bodyText = await res.text();
    let parsedResend: { id?: unknown; message?: unknown; error?: unknown } | null = null;
    try {
      parsedResend = JSON.parse(bodyText) as { id?: unknown; message?: unknown; error?: unknown };
    } catch {
      parsedResend = null;
    }

    const resendId = typeof parsedResend?.id === "string" && parsedResend.id.length > 0 ? parsedResend.id : null;
    const accepted = res.ok && resendId !== null;
    const resendError =
      (typeof parsedResend?.message === "string" && parsedResend.message) ||
      (typeof parsedResend?.error === "string" && parsedResend.error) ||
      bodyText ||
      `Resend API returned HTTP ${res.status}`;

    await admin.from("notification_logs").insert({
      renter_id: payload.renterId ?? null,
      billing_record_id: payload.billingRecordId ?? null,
      channel: "email",
      notification_type: payload.notificationType,
      subject,
      message: accepted ? `Email accepted by Resend for ${targetEmail} (id: ${resendId})` : resendError,
      status: accepted ? "sent" : "failed",
      sent_at: accepted ? new Date().toISOString() : null,
      error: accepted ? null : resendError,
    });

    if (!accepted) {
      return json(res.status >= 400 && res.status < 600 ? res.status : 502, {
        ok: false,
        error: resendError,
        details: bodyText,
      });
    }

    return json(200, {
      ok: true,
      id: resendId,
      to: targetEmail,
      from: fromEmail,
      details: bodyText,
    });
  }

  // SMS via Semaphore Philippines API -> Always sent to OWNER'S mobile number
  const semaphoreKey = Deno.env.get("SEMAPHORE_API_KEY") ?? "";
  const senderName = Deno.env.get("SEMAPHORE_SENDER_NAME") ?? "ABL";
  const smsText =
    payload.customMessage ??
    `ABL BOARDING HOUSE ALERT\n\nTest SMS to Owner (${ownerMobile || "unconfigured"}).\nSMS rent collection alerts are active.`;

  if (!semaphoreKey || !ownerMobile) {
    const errMsg = !semaphoreKey
      ? "SEMAPHORE_API_KEY secret is not configured in Supabase Edge Function secrets."
      : "Owner Philippine mobile number (+639XXXXXXXXX) is not configured.";
    await admin.from("notification_logs").insert({
      renter_id: payload.renterId ?? null,
      billing_record_id: payload.billingRecordId ?? null,
      channel: "sms",
      notification_type: payload.notificationType,
      subject: `SMS to ${ownerMobile || "owner"}`,
      message: smsText,
      status: "failed",
      error: errMsg,
    });
    return json(400, { ok: false, error: errMsg });
  }

  const res = await sendWithRetry(() =>
    fetch("https://api.semaphore.co/api/v4/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        apikey: semaphoreKey,
        number: ownerMobile,
        message: smsText,
        sendername: senderName,
      }),
    }),
  );

  const ok = res.ok;
  const bodyText = await res.text();
  await admin.from("notification_logs").insert({
    renter_id: payload.renterId ?? null,
    billing_record_id: payload.billingRecordId ?? null,
    channel: "sms",
    notification_type: payload.notificationType,
    subject: `SMS to ${ownerMobile}`,
    message: smsText,
    status: ok ? "sent" : "failed",
    sent_at: ok ? new Date().toISOString() : null,
    error: ok ? null : bodyText,
  });

  return json(ok ? 200 : 502, { ok, recipient: ownerMobile, details: bodyText });
});
