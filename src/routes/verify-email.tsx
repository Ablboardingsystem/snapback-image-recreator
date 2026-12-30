import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { Loader2, MailCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { AuthButton, AuthField, AuthNotice, AuthShell, authLinkClass } from "@/components/auth/auth-shell";
import { supabase } from "@/integrations/supabase/client";
import { authErrorMessage, emailOnlySchema } from "@/lib/auth";
import { ensureOwnerOrganization } from "@/lib/licensing-service";

export const Route = createFileRoute("/verify-email")({
  validateSearch: (s: Record<string, unknown>): { email?: string } => {
    const email = s["email"];
    return typeof email === "string" && email.length <= 255 ? { email } : {};
  },
  head: () => ({
    meta: [
      { title: "Verify your email | ABL Boarding House" },
      { name: "description", content: "Confirm your email address to open the ABL Boarding House Management System." },
      { property: "og:title", content: "Verify your email | ABL Boarding House" },
      { property: "og:description", content: "Confirm your email address to continue." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: VerifyEmailPage,
});

type Status = "checking" | "pending" | "verified" | "error";
const COOLDOWN = 60;

function VerifyEmailPage() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  // Read before the sign-in client consumes the link details in the address bar.
  const hash = useRef(typeof window === "undefined" ? "" : window.location.hash);
  const [status, setStatus] = useState<Status>("checking");
  const [linkError, setLinkError] = useState("");
  const [email, setEmail] = useState(search.email ?? "");
  const [emailError, setEmailError] = useState("");
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    const params = new URLSearchParams(hash.current.replace(/^#/, ""));
    const description = params.get("error_description");
    if (params.get("error") || description) {
      setLinkError(
        params.get("error_code") === "otp_expired"
          ? "This verification link has expired or was already used."
          : (description ?? "This verification link could not be used."),
      );
      setStatus("error");
      return;
    }
    void supabase.auth.getSession().then(async ({ data }) => {
      const user = data.session?.user;
      if (user?.email) setEmail((current: string) => current || (user.email ?? ""));
      if (user?.email_confirmed_at) {
        try {
          await ensureOwnerOrganization(
            typeof user.user_metadata?.["boarding_house_name"] === "string"
              ? user.user_metadata["boarding_house_name"]
              : undefined,
          );
        } catch {
          // If organization provisioning runs on first login instead, continue safely.
        }
        await supabase.auth.signOut();
        setStatus("verified");
      } else {
        setStatus("pending");
      }
    });
  }, []);

  useEffect(() => {
    if (status !== "verified") return;
    const timer = setTimeout(() => {
      void navigate({ to: "/auth", replace: true });
    }, 1500);
    return () => clearTimeout(timer);
  }, [status, navigate]);

  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  async function resend() {
    setNotice(null);
    const parsed = emailOnlySchema.safeParse({ email });
    if (!parsed.success) {
      setEmailError(parsed.error.issues[0]?.message ?? "Enter a valid email address");
      return;
    }
    setEmailError("");
    setSending(true);
    const { error } = await supabase.auth.resend({
      type: "signup",
      email: parsed.data.email,
      options: { emailRedirectTo: `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/+$/, "")}/verify-email` },
    });
    setSending(false);
    if (error) {
      setNotice({ tone: "error", text: authErrorMessage(error) });
      return;
    }
    setWait(COOLDOWN);
    setNotice({ tone: "success", text: "A new verification email is on its way." });
  }

  if (status === "checking") {
    return (
      <AuthShell title="Verifying your email">
        <div className="flex items-center gap-2 text-sm text-scene-muted">
          <Loader2 className="size-4 animate-spin" /> One moment
        </div>
      </AuthShell>
    );
  }

  if (status === "verified") {
    return (
      <AuthShell title="Email verified" subtitle="Your account is verified. Redirecting to sign in...">
        <div className="space-y-5">
          <AuthNotice tone="success">Your email address has been confirmed. Please sign in to continue.</AuthNotice>
          <Link
            to="/auth"
            className="bg-brand flex h-11 w-full items-center justify-center rounded-xl text-sm font-semibold text-primary-foreground shadow-lift transition-[filter] hover:brightness-110"
          >
            Go to sign in
          </Link>
        </div>
      </AuthShell>
    );
  }

  const resendForm = (
    <div className="space-y-4">
      {notice ? <AuthNotice tone={notice.tone}>{notice.text}</AuthNotice> : null}
      {search.email && status === "pending" ? null : (
        <AuthField
          label="Email address"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={emailError || undefined}
        />
      )}
      <AuthButton type="button" onClick={resend} loading={sending} disabled={wait > 0}>
        {wait > 0 ? `Resend available in ${wait}s` : "Resend verification email"}
      </AuthButton>
    </div>
  );

  const footer = (
    <>
      Already verified?{" "}
      <Link to="/auth" className={authLinkClass}>
        Sign in
      </Link>
    </>
  );

  if (status === "error") {
    return (
      <AuthShell title="Verification failed" subtitle="Request a new link and try again." footer={footer}>
        <div className="space-y-4">
          <AuthNotice tone="error">{linkError}</AuthNotice>
          {resendForm}
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Check your email"
      subtitle={
        search.email ? (
          <>
            We sent a verification link to <span className="font-semibold text-scene-foreground">{search.email}</span>.
            Open it to activate your owner account.
          </>
        ) : (
          "Open the verification link we emailed you to activate your owner account."
        )
      }
      footer={footer}
    >
      <div className="space-y-5">
        <div className="flex items-center gap-3 rounded-xl border border-scene-line bg-scene-field p-4 text-sm text-scene-muted">
          <MailCheck className="size-8 shrink-0 text-royal-soft" />
          <p>You cannot open the system until your email is verified. The email can take a minute; check spam too.</p>
        </div>
        {resendForm}
      </div>
    </AuthShell>
  );
}
