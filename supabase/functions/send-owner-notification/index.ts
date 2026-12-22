import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface SummaryRow {
  renterName: string;
  roomNumber: string;
  dueDate: string;
  monthlyRent: number;
  electricityCharge: number;
  waterCharge: number;
  otherCharges: number;
  totalDue: number;
  amountPaid: number;
  outstandingBalance: number;
  invoiceStatus: string;
}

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
    | "owner_monthly_summary"
    | "owner_due_collection_alert"
    | "renter_due_reminder"
    | "owner_test_email"
    | "renter_test_email"
    | "scheduled_billing_failed"
    | "test";
  renterId?: string | null;
  billingRecordId?: string | null;
  invoiceNumber?: string;
  renterName?: string;
  roomNumber?: string;
  moveInDate?: string;
  billingPeriod?: string;
  billingMonth?: string;
  dueDate?: string;
  dueDateKey?: string;
  monthlyRent?: number;
  electricityKwh?: number;
  electricityCharge?: number;
  waterCharge?: number;
  internetCharge?: number;
  otherCharge?: number;
  previousBalance?: number;
  totalAmountDue?: number;
  amountPaid?: number;
  outstandingBalance?: number;
  customSubject?: string;
  customMessage?: string;
  recipientEmail?: string;
  summaryRows?: SummaryRow[];
  unpaidInvoiceCount?: number;
  partialInvoiceCount?: number;
}

const DEFAULT_OWNER_SUBJECT = "[ABL Boarding House] Monthly Billing Summary — {{billing_month}}";
const DEFAULT_OWNER_MESSAGE =
  "Good day, Owner!\n\nThis is to inform you that some of your renters are due for their monthly billing this month. Below is your current billing summary.";

const DEFAULT_RENTER_SUBJECT = "ABL Boarding House — Payment Due Today ({{billing_period}})";
const DEFAULT_RENTER_MESSAGE =
  "Dear {{renter_name}},\n\nGood day!\n\nThis is a friendly reminder that your monthly boarding house payment is due today.\n\nKindly settle your payment at your earliest convenience.\n\nThank you for choosing ABL Boarding House. We appreciate having you as our valued renter!";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function fmtPhp(amount: number): string {
  return `₱${new Intl.NumberFormat("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0)}`;
}

function renderTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{([a-z0-9_]+)\}\}/g, (full, key: string) => {
    const token = `{{${key}}}`;
    return token in values ? (values[token] ?? "") : full;
  });
}

function extractFirstName(fullName: string | null | undefined, fallback = "Valued Renter"): string {
  const cleaned = (fullName ?? "").trim().replace(/\s+/g, " ");
  if (!cleaned) return fallback;
  const firstToken = cleaned.split(" ")[0] ?? "";
  if (!firstToken) return fallback;
  return firstToken.charAt(0).toUpperCase() + firstToken.slice(1).toLowerCase();
}

function textToHtmlParagraphs(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((block) => `<p style="margin:0 0 12px 0;color:#1e293b;font-size:14px;line-height:1.6;">${escapeHtml(block).replaceAll("\n", "<br/>")}</p>`)
    .join("");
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

function wrapEmailLayout(params: {
  bhName: string;
  badge: string;
  title: string;
  bodyHtml: string;
  footerNote: string;
}): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f1f5f9;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background-color:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e2e8f0;">
          <tr>
            <td style="background:linear-gradient(135deg,#0f172a 0%,#1e3a8a 100%);padding:24px 28px;color:#ffffff;">
              <div style="font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#93c5fd;margin-bottom:6px;">${escapeHtml(params.bhName)}</div>
              <div style="font-size:20px;font-weight:700;line-height:1.3;margin-bottom:6px;">${escapeHtml(params.title)}</div>
              <span style="display:inline-block;background-color:rgba(255,255,255,0.14);color:#e0f2fe;font-size:11px;font-weight:600;padding:3px 10px;border-radius:999px;">${escapeHtml(params.badge)}</span>
            </td>
          </tr>
          <tr>
            <td style="padding:24px 28px;">
              ${params.bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8fafc;padding:16px 28px;border-top:1px solid #e2e8f0;color:#64748b;font-size:12px;line-height:1.5;">
              ${escapeHtml(params.footerNote)}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildOwnerSummaryHtml(params: {
  bhName: string;
  billingMonth: string;
  greetingText: string;
  rows: SummaryRow[];
  unpaidCount: number;
  partialCount: number;
  isTest: boolean;
}): string {
  const rows = params.rows;
  const totalRent = rows.reduce((s, r) => s + r.monthlyRent, 0);
  const totalElec = rows.reduce((s, r) => s + r.electricityCharge, 0);
  const totalWater = rows.reduce((s, r) => s + r.waterCharge, 0);
  const totalOther = rows.reduce((s, r) => s + r.otherCharges, 0);
  const totalPayable = rows.reduce((s, r) => s + r.totalDue, 0);
  const totalOutstanding = rows.reduce((s, r) => s + r.outstandingBalance, 0);

  const tableRowsHtml =
    rows.length === 0
      ? `<tr><td colspan="7" style="padding:14px;text-align:center;color:#64748b;font-size:13px;">No renters due for this billing month.</td></tr>`
      : rows
          .map(
            (r) => `<tr>
              <td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#0f172a;font-weight:600;">${escapeHtml(r.renterName)}<div style="font-size:11px;color:#64748b;font-weight:400;">Room ${escapeHtml(r.roomNumber)} • Due ${escapeHtml(r.dueDate)}</div></td>
              <td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#334155;text-align:right;">${fmtPhp(r.monthlyRent)}</td>
              <td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#334155;text-align:right;">${fmtPhp(r.electricityCharge)}</td>
              <td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#334155;text-align:right;">${fmtPhp(r.waterCharge)}</td>
              <td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#334155;text-align:right;">${fmtPhp(r.otherCharges)}</td>
              <td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#0f172a;font-weight:600;text-align:right;">${fmtPhp(r.totalDue)}</td>
              <td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;font-size:12px;color:${r.outstandingBalance > 0 ? "#b91c1c" : "#047857"};font-weight:600;text-align:right;">${fmtPhp(r.outstandingBalance)}</td>
            </tr>`,
          )
          .join("");

  const bodyHtml = `
    ${textToHtmlParagraphs(params.greetingText)}
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:16px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;">
      <tr>
        <td style="padding:14px 16px;font-size:13px;color:#334155;">
          <div><strong>Billing Month:</strong> ${escapeHtml(params.billingMonth)}</div>
          <div style="margin-top:4px;"><strong>Renters Due:</strong> ${rows.length} &nbsp;|&nbsp; <strong>Unpaid Invoices:</strong> ${params.unpaidCount} &nbsp;|&nbsp; <strong>Partially Paid:</strong> ${params.partialCount}</div>
        </td>
      </tr>
    </table>
    <div style="overflow-x:auto;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin-top:10px;">
        <thead>
          <tr style="background-color:#0f172a;color:#ffffff;">
            <th style="padding:10px 8px;text-align:left;font-size:11px;text-transform:uppercase;">Renter / Room</th>
            <th style="padding:10px 8px;text-align:right;font-size:11px;text-transform:uppercase;">Rent</th>
            <th style="padding:10px 8px;text-align:right;font-size:11px;text-transform:uppercase;">Elec</th>
            <th style="padding:10px 8px;text-align:right;font-size:11px;text-transform:uppercase;">Water</th>
            <th style="padding:10px 8px;text-align:right;font-size:11px;text-transform:uppercase;">Other</th>
            <th style="padding:10px 8px;text-align:right;font-size:11px;text-transform:uppercase;">Total</th>
            <th style="padding:10px 8px;text-align:right;font-size:11px;text-transform:uppercase;">Balance</th>
          </tr>
        </thead>
        <tbody>
          ${tableRowsHtml}
        </tbody>
        <tfoot>
          <tr style="background-color:#eff6ff;font-weight:700;color:#0f172a;">
            <td style="padding:11px 8px;font-size:12px;">Totals</td>
            <td style="padding:11px 8px;font-size:12px;text-align:right;">${fmtPhp(totalRent)}</td>
            <td style="padding:11px 8px;font-size:12px;text-align:right;">${fmtPhp(totalElec)}</td>
            <td style="padding:11px 8px;font-size:12px;text-align:right;">${fmtPhp(totalWater)}</td>
            <td style="padding:11px 8px;font-size:12px;text-align:right;">${fmtPhp(totalOther)}</td>
            <td style="padding:11px 8px;font-size:12px;text-align:right;">${fmtPhp(totalPayable)}</td>
            <td style="padding:11px 8px;font-size:12px;text-align:right;color:#1e3a8a;">${fmtPhp(totalOutstanding)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  `;

  return wrapEmailLayout({
    bhName: params.bhName,
    badge: params.isTest ? "Test Owner Summary" : "Owner Monthly Billing Summary",
    title: `Monthly Billing Summary — ${params.billingMonth}`,
    bodyHtml,
    footerNote: `Sent automatically by ${params.bhName} Management System (Asia/Manila).`,
  });
}

function buildRenterReminderHtml(params: {
  bhName: string;
  renterName: string;
  roomNumber: string;
  billingPeriod: string;
  dueDate: string;
  monthlyRent: number;
  electricityCharge: number;
  waterCharge: number;
  internetCharge: number;
  otherCharge: number;
  totalDue: number;
  amountPaid: number;
  outstandingBalance: number;
  greetingText: string;
  isTest: boolean;
}): string {
  const chargeRows: Array<[string, string, boolean?]> = [
    ["Monthly Room Rent", fmtPhp(params.monthlyRent)],
    ["Electricity Charge", fmtPhp(params.electricityCharge)],
    ...(params.waterCharge > 0 ? [["Water Charge", fmtPhp(params.waterCharge)] as [string, string]] : []),
    ...(params.internetCharge > 0 ? [["Internet Fee", fmtPhp(params.internetCharge)] as [string, string]] : []),
    ...(params.otherCharge > 0 ? [["Other Charges", fmtPhp(params.otherCharge)] as [string, string]] : []),
    ["Total Amount Due", fmtPhp(params.totalDue), true],
    ["Amount Paid", fmtPhp(params.amountPaid)],
    ["Outstanding Balance", fmtPhp(params.outstandingBalance), true],
  ];

  const rowsHtml = chargeRows
    .map(
      ([label, val, bold]) => `<tr>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:${bold ? "#0f172a" : "#475569"};font-weight:${bold ? "700" : "500"};">${escapeHtml(label)}</td>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:${bold ? "#1e3a8a" : "#0f172a"};font-weight:${bold ? "700" : "600"};text-align:right;">${escapeHtml(val)}</td>
      </tr>`,
    )
    .join("");

  const bodyHtml = `
    ${textToHtmlParagraphs(params.greetingText)}
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:16px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;">
      <tr>
        <td style="padding:14px 16px;font-size:13px;color:#334155;line-height:1.6;">
          <div><strong>Renter:</strong> ${escapeHtml(params.renterName)}</div>
          <div><strong>Room Number:</strong> ${escapeHtml(params.roomNumber)}</div>
          <div><strong>Billing Period:</strong> ${escapeHtml(params.billingPeriod)}</div>
          <div><strong>Due Date:</strong> ${escapeHtml(params.dueDate)}</div>
        </td>
      </tr>
    </table>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
      <thead>
        <tr style="background-color:#0f172a;color:#ffffff;">
          <th style="padding:10px 12px;text-align:left;font-size:11px;text-transform:uppercase;">Description</th>
          <th style="padding:10px 12px;text-align:right;font-size:11px;text-transform:uppercase;">Amount</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>
  `;

  return wrapEmailLayout({
    bhName: params.bhName,
    badge: params.isTest ? "Test Renter Reminder" : "Monthly Payment Due Reminder",
    title: `Payment Reminder — Room ${params.roomNumber}`,
    bodyHtml,
    footerNote: `If you have already settled this balance, please disregard this reminder. Thank you from ${params.bhName}.`,
  });
}

function buildOwnerDueAlertHtml(params: {
  bhName: string;
  renterName: string;
  roomNumber: string;
  moveInDate: string;
  billingPeriod: string;
  dueDate: string;
  monthlyRent: number;
  electricityCharge: number;
  waterCharge: number;
  otherCharge: number;
  totalDue: number;
  amountPaid: number;
  outstandingBalance: number;
}): string {
  const chargeRows: Array<[string, string, boolean?]> = [
    ["Monthly Room Rent", fmtPhp(params.monthlyRent)],
    ["Electricity Charge", fmtPhp(params.electricityCharge)],
    ["Water Charge", fmtPhp(params.waterCharge)],
    ["Other Charges", fmtPhp(params.otherCharge)],
    ["Total Amount Due", fmtPhp(params.totalDue), true],
    ["Amount Paid", fmtPhp(params.amountPaid)],
    ["Outstanding Balance", fmtPhp(params.outstandingBalance), true],
  ];

  const rowsHtml = chargeRows
    .map(
      ([label, val, bold]) => `<tr>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:${bold ? "#0f172a" : "#475569"};font-weight:${bold ? "700" : "500"};">${escapeHtml(label)}</td>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:${bold ? "#b91c1c" : "#0f172a"};font-weight:${bold ? "700" : "600"};text-align:right;">${escapeHtml(val)}</td>
      </tr>`,
    )
    .join("");

  const bodyHtml = `
    <p style="margin:0 0 12px 0;color:#1e293b;font-size:14px;line-height:1.6;">
      Good day, Owner!
    </p>
    <p style="margin:0 0 12px 0;color:#1e293b;font-size:14px;line-height:1.6;">
      This is your due-date collection alert: <strong>${escapeHtml(params.renterName)}</strong> (Room ${escapeHtml(params.roomNumber)}) has reached their monthly billing due date today (<strong>${escapeHtml(params.dueDate)}</strong>) with an outstanding balance of <strong>${fmtPhp(params.outstandingBalance)}</strong>.
    </p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:16px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;">
      <tr>
        <td style="padding:14px 16px;font-size:13px;color:#334155;line-height:1.6;">
          <div><strong>Renter:</strong> ${escapeHtml(params.renterName)}</div>
          <div><strong>Room Number:</strong> ${escapeHtml(params.roomNumber)}</div>
          <div><strong>Move-in Date:</strong> ${escapeHtml(params.moveInDate)}</div>
          <div><strong>Due Date:</strong> ${escapeHtml(params.dueDate)}</div>
          <div><strong>Billing Period:</strong> ${escapeHtml(params.billingPeriod)}</div>
        </td>
      </tr>
    </table>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
      <thead>
        <tr style="background-color:#0f172a;color:#ffffff;">
          <th style="padding:10px 12px;text-align:left;font-size:11px;text-transform:uppercase;">Description</th>
          <th style="padding:10px 12px;text-align:right;font-size:11px;text-transform:uppercase;">Amount</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>
  `;

  return wrapEmailLayout({
    bhName: params.bhName,
    badge: "Owner Due-Date Collection Alert",
    title: `Collection Due Today — ${params.renterName}`,
    bodyHtml,
    footerNote: `Sent automatically to the owner by ${params.bhName} Management System (Asia/Manila).`,
  });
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
  const { data: prefsLog } = await admin
    .from("audit_logs")
    .select("new_data")
    .eq("entity_type", "notification_preferences")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const savedPrefs = (prefsLog?.new_data ?? {}) as {
    ownerEmailSubject?: string;
    ownerEmailMessage?: string;
    renterEmailSubject?: string;
    renterEmailMessage?: string;
  };

  const ownerEmail = settings?.owner_email?.trim() ?? "";
  const ownerMobile = normalizePhMobile(settings?.owner_mobile?.trim() || ownerProfile?.mobile?.trim() || "");
  const bhName = settings?.boarding_house_name ?? "ABL Boarding House";
  const isTestType =
    payload.notificationType === "test" ||
    payload.notificationType === "owner_test_email" ||
    payload.notificationType === "renter_test_email";

  if (!isTestType && payload.billingRecordId) {
    if (
      payload.notificationType === "upcoming_due" ||
      payload.notificationType === "overdue_billing" ||
      payload.notificationType === "outstanding_balance" ||
      payload.notificationType === "owner_due_collection_alert" ||
      payload.notificationType === "renter_due_reminder"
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

  // Additional period + due-event deduplication for renter_due_reminder, owner_due_collection_alert & owner_monthly_summary
  const dueEventKey = (payload.dueDateKey ?? payload.dueDate ?? "").trim();
  if (payload.channel === "email" && !isTestType && payload.billingPeriod) {
    if (payload.notificationType === "renter_due_reminder" && payload.renterId) {
      let query = admin
        .from("notification_logs")
        .select("id")
        .eq("renter_id", payload.renterId)
        .eq("notification_type", "renter_due_reminder")
        .eq("channel", "email")
        .eq("status", "sent")
        .ilike("message", `%[Period: ${payload.billingPeriod}]%`);
      if (dueEventKey) {
        query = query.ilike("message", `%[Due: ${dueEventKey}]%`);
      }
      const { data: dupRenter } = await query.limit(1);
      if (dupRenter && dupRenter.length > 0) {
        return json(200, { skipped: true, reason: `Duplicate renter reminder prevented for period ${payload.billingPeriod} (${dueEventKey || "same period"})` });
      }
    }
    if (payload.notificationType === "owner_due_collection_alert" && payload.renterId) {
      let query = admin
        .from("notification_logs")
        .select("id")
        .eq("renter_id", payload.renterId)
        .eq("notification_type", "owner_due_collection_alert")
        .eq("channel", "email")
        .eq("status", "sent")
        .ilike("message", `%[Period: ${payload.billingPeriod}]%`);
      if (dueEventKey) {
        query = query.ilike("message", `%[Due: ${dueEventKey}]%`);
      }
      const { data: dupOwnerAlert } = await query.limit(1);
      if (dupOwnerAlert && dupOwnerAlert.length > 0) {
        return json(200, { skipped: true, reason: `Duplicate owner due alert prevented for period ${payload.billingPeriod} (${dueEventKey || "same period"})` });
      }
    }
    if (payload.notificationType === "owner_monthly_summary") {
      const { data: dupOwner } = await admin
        .from("notification_logs")
        .select("id")
        .eq("notification_type", "owner_monthly_summary")
        .eq("channel", "email")
        .eq("status", "sent")
        .ilike("message", `%[Period: ${payload.billingPeriod}]%`)
        .limit(1);
      if (dupOwner && dupOwner.length > 0) {
        return json(200, { skipped: true, reason: `Duplicate owner monthly summary prevented for ${payload.billingPeriod}` });
      }
    }
  }

  if (payload.channel === "email") {
    const resendKey = (Deno.env.get("RESEND_API_KEY") ?? "").trim();
    const fromEmail = (Deno.env.get("RESEND_FROM_EMAIL") ?? "").trim() || "onboarding@resend.dev";

    const isRenterReminder =
      payload.notificationType === "renter_due_reminder" || payload.notificationType === "renter_test_email";
    const isOwnerSummary =
      payload.notificationType === "owner_monthly_summary" || payload.notificationType === "owner_test_email";
    const isOwnerDueAlert = payload.notificationType === "owner_due_collection_alert";

    let targetEmail = "";
    let authoritativeRenterName = payload.renterName ?? "Valued Renter";

    if (payload.notificationType === "renter_due_reminder") {
      // Renters Module is the single source of truth for renter identity and email.
      if (!payload.renterId) {
        const errMsg = "Skipped: missing renterId for renter reminder.";
        await admin.from("notification_logs").insert({
          renter_id: null,
          billing_record_id: payload.billingRecordId ?? null,
          channel: "email",
          notification_type: "renter_email_skipped",
          subject: `[${bhName}] Renter Email Skipped`,
          message: `${errMsg}${payload.billingPeriod ? ` [Period: ${payload.billingPeriod}]` : ""}`,
          status: "failed",
          error: errMsg,
        });
        return json(200, { ok: false, skipped: true, error: errMsg });
      }
      const { data: renterRow, error: renterErr } = await admin
        .from("renters")
        .select("email, full_name")
        .eq("id", payload.renterId)
        .maybeSingle();
      if (renterErr || !renterRow) {
        const errMsg = `Skipped: renter record not found for ID ${payload.renterId}.`;
        await admin.from("notification_logs").insert({
          renter_id: payload.renterId,
          billing_record_id: payload.billingRecordId ?? null,
          channel: "email",
          notification_type: "renter_email_skipped",
          subject: `[${bhName}] Renter Email Skipped`,
          message: `${errMsg}${payload.billingPeriod ? ` [Period: ${payload.billingPeriod}]` : ""}`,
          status: "failed",
          error: errMsg,
        });
        return json(200, { ok: false, skipped: true, error: errMsg });
      }
      targetEmail = renterRow.email?.trim() ?? "";
      authoritativeRenterName = renterRow.full_name?.trim() || authoritativeRenterName;
    } else if (payload.notificationType === "renter_test_email" && payload.renterId) {
      const { data: renterRow } = await admin
        .from("renters")
        .select("email, full_name")
        .eq("id", payload.renterId)
        .maybeSingle();
      targetEmail = renterRow?.email?.trim() || payload.recipientEmail?.trim() || "";
      authoritativeRenterName = renterRow?.full_name?.trim() || authoritativeRenterName;
    } else if (payload.recipientEmail?.trim()) {
      targetEmail = payload.recipientEmail.trim();
    } else {
      targetEmail = ownerEmail;
    }

    const periodTag = payload.billingPeriod ? `[Period: ${payload.billingPeriod}]` : "";
    let subject = `[${bhName}] ${payload.notificationType.replace(/_/g, " ").toUpperCase()}`;
    let emailHtml = "";

    if (isOwnerSummary) {
      const billingMonth =
        payload.billingMonth ??
        new Intl.DateTimeFormat("en-PH", { month: "long", year: "numeric", timeZone: "Asia/Manila" }).format(new Date());
      const rows = payload.summaryRows ?? [];
      const totalPayable = rows.reduce((s, r) => s + r.totalDue, 0);
      const totalOutstanding = rows.reduce((s, r) => s + r.outstandingBalance, 0);
      const ownerVars: Record<string, string> = {
        "{{billing_month}}": billingMonth,
        "{{renters_due_count}}": String(rows.length),
        "{{total_payable}}": fmtPhp(totalPayable),
        "{{total_outstanding}}": fmtPhp(totalOutstanding),
      };
      const rawSubject = payload.customSubject?.trim() || savedPrefs.ownerEmailSubject?.trim() || DEFAULT_OWNER_SUBJECT;
      const rawMsg = payload.customMessage?.trim() || savedPrefs.ownerEmailMessage?.trim() || DEFAULT_OWNER_MESSAGE;
      subject = renderTemplate(rawSubject, ownerVars);
      const renderedMsg = renderTemplate(rawMsg, ownerVars);
      emailHtml = buildOwnerSummaryHtml({
        bhName,
        billingMonth,
        greetingText: renderedMsg,
        rows,
        unpaidCount: payload.unpaidInvoiceCount ?? 0,
        partialCount: payload.partialInvoiceCount ?? 0,
        isTest: payload.notificationType === "owner_test_email",
      });
    } else if (isOwnerDueAlert) {
      const renterName = payload.renterName ?? "Renter";
      const roomNumber = payload.roomNumber ?? "—";
      const moveInDate = payload.moveInDate ?? "—";
      const billingPeriod = payload.billingPeriod ?? "Current Cycle";
      const dueDate = payload.dueDate ?? "Today";
      const monthlyRent = Number(payload.monthlyRent ?? 0);
      const electricityCharge = Number(payload.electricityCharge ?? 0);
      const waterCharge = Number(payload.waterCharge ?? 0);
      const otherCharge = Number(payload.otherCharge ?? 0);
      const totalDue = Number(payload.totalAmountDue ?? monthlyRent + electricityCharge + waterCharge + otherCharge);
      const amountPaid = Number(payload.amountPaid ?? 0);
      const outstandingBalance = Number(payload.outstandingBalance ?? Math.max(0, totalDue - amountPaid));

      subject = `[${bhName}] Collection Due Today — ${renterName} (Room ${roomNumber})`;
      emailHtml = buildOwnerDueAlertHtml({
        bhName,
        renterName,
        roomNumber,
        moveInDate,
        billingPeriod,
        dueDate,
        monthlyRent,
        electricityCharge,
        waterCharge,
        otherCharge,
        totalDue,
        amountPaid,
        outstandingBalance,
      });
    } else if (isRenterReminder) {
      const renterName = authoritativeRenterName;
      const renterFirstName = extractFirstName(renterName);
      const roomNumber = payload.roomNumber ?? "—";
      const billingPeriod = payload.billingPeriod ?? "Current Cycle";
      const dueDate = payload.dueDate ?? "Today";
      const monthlyRent = Number(payload.monthlyRent ?? 0);
      const electricityCharge = Number(payload.electricityCharge ?? 0);
      const waterCharge = Number(payload.waterCharge ?? 0);
      const internetCharge = Number(payload.internetCharge ?? 0);
      const otherCharge = Number(payload.otherCharge ?? 0);
      const totalDue = Number(payload.totalAmountDue ?? monthlyRent + electricityCharge + waterCharge + internetCharge + otherCharge);
      const amountPaid = Number(payload.amountPaid ?? 0);
      const outstandingBalance = Number(payload.outstandingBalance ?? Math.max(0, totalDue - amountPaid));

      const renterVars: Record<string, string> = {
        "{{renter_name}}": renterFirstName,
        "{{room_number}}": roomNumber,
        "{{billing_period}}": billingPeriod,
        "{{due_date}}": dueDate,
        "{{monthly_rent}}": fmtPhp(monthlyRent),
        "{{electricity}}": fmtPhp(electricityCharge),
        "{{water}}": fmtPhp(waterCharge),
        "{{internet}}": fmtPhp(internetCharge),
        "{{other_charges}}": fmtPhp(otherCharge),
        "{{total_due}}": fmtPhp(totalDue),
        "{{amount_paid}}": fmtPhp(amountPaid),
        "{{outstanding_balance}}": fmtPhp(outstandingBalance),
      };
      const rawSubject = payload.customSubject?.trim() || savedPrefs.renterEmailSubject?.trim() || DEFAULT_RENTER_SUBJECT;
      const rawMsg = payload.customMessage?.trim() || savedPrefs.renterEmailMessage?.trim() || DEFAULT_RENTER_MESSAGE;
      subject = renderTemplate(rawSubject, renterVars);
      const renderedMsg = renderTemplate(rawMsg, renterVars);
      emailHtml = buildRenterReminderHtml({
        bhName,
        renterName,
        roomNumber,
        billingPeriod,
        dueDate,
        monthlyRent,
        electricityCharge,
        waterCharge,
        internetCharge,
        otherCharge,
        totalDue,
        amountPaid,
        outstandingBalance,
        greetingText: renderedMsg,
        isTest: payload.notificationType === "renter_test_email",
      });
    } else {
      emailHtml = `
        <h2>${escapeHtml(bhName)} — ${escapeHtml(payload.notificationType.replace(/_/g, " ").toUpperCase())}</h2>
        <p>${escapeHtml(payload.customMessage ?? "")}</p>
        <ul>
          ${payload.invoiceNumber ? `<li><strong>Invoice Number:</strong> ${escapeHtml(payload.invoiceNumber)}</li>` : ""}
          <li><strong>Renter Name:</strong> ${escapeHtml(payload.renterName ?? "—")}</li>
          <li><strong>Room Number:</strong> ${escapeHtml(payload.roomNumber ?? "—")}</li>
          <li><strong>Billing Period:</strong> ${escapeHtml(payload.billingPeriod ?? "—")}</li>
          <li><strong>Due Date:</strong> ${escapeHtml(payload.dueDate ?? "—")}</li>
          <li><strong>Total Amount Due:</strong> ${fmtPhp(Number(payload.totalAmountDue ?? 0))}</li>
          <li><strong>Amount Paid:</strong> ${fmtPhp(Number(payload.amountPaid ?? 0))}</li>
          <li><strong>Outstanding Balance:</strong> ${fmtPhp(Number(payload.outstandingBalance ?? payload.totalAmountDue ?? 0))}</li>
        </ul>
      `;
    }

    if (!resendKey || !targetEmail || !EMAIL_RE.test(targetEmail)) {
      const missingRenterEmail = payload.notificationType === "renter_due_reminder" && (!targetEmail || !EMAIL_RE.test(targetEmail));
      const errMsg = !resendKey
        ? "RESEND_API_KEY secret is not configured in Lovable Cloud."
        : missingRenterEmail
          ? `Skipped: missing or invalid email address for ${payload.renterName ?? "renter"}.`
          : !targetEmail
            ? "Recipient email address is not configured."
            : `Invalid recipient email address: ${targetEmail}`;

      await admin.from("notification_logs").insert({
        renter_id: payload.renterId ?? null,
        billing_record_id: payload.billingRecordId ?? null,
        channel: "email",
        notification_type: missingRenterEmail ? "renter_email_skipped" : payload.notificationType,
        subject,
        message: `${errMsg}${periodTag ? ` ${periodTag}` : ""}`,
        status: "failed",
        error: errMsg,
      });
      return json(missingRenterEmail ? 200 : 400, { ok: false, skipped: missingRenterEmail, error: errMsg });
    }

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

    const dueTag = dueEventKey ? `[Due: ${dueEventKey}]` : "";
    const roleLabel = isRenterReminder ? "Renter" : "Owner";
    const metaParts = [
      `[${roleLabel}]`,
      `To: ${targetEmail}`,
      periodTag,
      dueTag,
      resendId ? `Resend ID: ${resendId}` : "",
    ]
      .filter(Boolean)
      .join(" | ");

    await admin.from("notification_logs").insert({
      renter_id: payload.renterId ?? null,
      billing_record_id: payload.billingRecordId ?? null,
      channel: "email",
      notification_type: payload.notificationType,
      subject,
      message: accepted ? `${metaParts} — Accepted by Resend` : `${metaParts} — ${resendError}`,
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
  const subject = `[${bhName}] ${payload.notificationType.replace(/_/g, " ").toUpperCase()}`;

  if (!semaphoreKey || !ownerMobile) {
    const errMsg = !semaphoreKey
      ? "SEMAPHORE_API_KEY secret is not configured."
      : "Owner Philippine mobile number (+639XXXXXXXXX) is not configured.";
    await admin.from("notification_logs").insert({
      renter_id: payload.renterId ?? null,
      billing_record_id: payload.billingRecordId ?? null,
      channel: "sms",
      notification_type: payload.notificationType,
      subject,
      message: errMsg,
      status: "failed",
      error: errMsg,
    });
    return json(400, { ok: false, error: errMsg });
  }

  const smsRes = await sendWithRetry(() =>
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

  const ok = smsRes.ok;
  const bodyText = await smsRes.text();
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

  return json(ok ? 200 : 502, { ok, details: bodyText });
});
