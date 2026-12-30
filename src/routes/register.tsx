import { Link, createFileRoute } from "@tanstack/react-router";
import { Check, MailCheck } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import { AuthButton, AuthField, AuthNotice, AuthShell, PasswordField, authLinkClass } from "@/components/auth/auth-shell";
import { supabase } from "@/integrations/supabase/client";
import { PASSWORD_RULES, authErrorMessage, fieldErrors, registerSchema } from "@/lib/auth";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/register")({
  head: () => ({
    meta: [
      { title: "Create account | ABL Boarding House" },
      { name: "description", content: "Register a new user account for the ABL Boarding House Management System." },
      { property: "og:title", content: "Create account | ABL Boarding House" },
      { property: "og:description", content: "Create a new account and verify your email." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: RegisterPage,
});

const RESEND_COOLDOWN = 60;

function getVerifyRedirectUrl() {
  return `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/+$/, "")}/verify-email`;
}

function RegisterPage() {
  const [form, setForm] = useState({
    full_name: "",
    boarding_house_name: "",
    email: "",
    password: "",
    confirm: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [loading, setLoading] = useState(false);
  const [registeredEmail, setRegisteredEmail] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [resendNotice, setResendNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [wait, setWait] = useState(0);

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    const parsed = registerSchema.safeParse(form);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setLoading(true);

    const { data, error } = await supabase.auth.signUp({
      email: parsed.data.email,
      password: parsed.data.password,
      options: {
        emailRedirectTo: getVerifyRedirectUrl(),
        data: {
          full_name: parsed.data.full_name,
          boarding_house_name: parsed.data.boarding_house_name,
        },
      },
    });

    if (error) {
      setLoading(false);
      setFormError(authErrorMessage(error));
      return;
    }

    if (data.user && data.user.identities?.length === 0) {
      setLoading(false);
      setFormError("This email is already registered. Sign in instead.");
      return;
    }

    // Never automatically log in an unverified account.
    if (data.session && !data.session.user.email_confirmed_at) {
      await supabase.auth.signOut();
    }

    setLoading(false);
    setRegisteredEmail(parsed.data.email);
  }

  async function handleResend() {
    if (!registeredEmail) return;
    setResendNotice(null);
    setResending(true);
    const { error } = await supabase.auth.resend({
      type: "signup",
      email: registeredEmail,
      options: { emailRedirectTo: getVerifyRedirectUrl() },
    });
    setResending(false);
    if (error) {
      setResendNotice({ tone: "error", text: authErrorMessage(error) });
      return;
    }
    setWait(RESEND_COOLDOWN);
    setResendNotice({ tone: "success", text: "A new verification email is on its way." });
  }

  if (registeredEmail) {
    return (
      <AuthShell
        title="Verify your email"
        subtitle={
          <>
            Verification link sent to <span className="font-semibold text-scene-foreground">{registeredEmail}</span>.
          </>
        }
        footer={
          <>
            Already verified?{" "}
            <Link to="/auth" className={authLinkClass}>
              Sign in
            </Link>
          </>
        }
      >
        <div className="space-y-4">
          <AuthNotice tone="success">
            Registration successful! Please check your email and verify your account before signing in.
          </AuthNotice>
          <div className="flex items-center gap-3 rounded-xl border border-scene-line bg-scene-field p-4 text-sm text-scene-muted">
            <MailCheck className="size-7 shrink-0 text-royal-soft" />
            <p>You must verify your email address before you can sign in to ABL Boarding House.</p>
          </div>
          {resendNotice ? <AuthNotice tone={resendNotice.tone}>{resendNotice.text}</AuthNotice> : null}
          <AuthButton type="button" onClick={handleResend} loading={resending} disabled={wait > 0}>
            {wait > 0 ? `Resend available in ${wait}s` : "Resend verification email"}
          </AuthButton>
          <Link
            to="/auth"
            className="flex h-11 w-full items-center justify-center rounded-xl border border-scene-line bg-scene-field text-sm font-semibold text-scene-foreground transition hover:brightness-110"
          >
            Back to Sign in
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Create an account"
      subtitle="Register your boarding house and start your 30-day free trial after verifying your email."
      footer={
        <>
          Already have an account?{" "}
          <Link to="/auth" className={authLinkClass}>
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError ? <AuthNotice tone="error">{formError}</AuthNotice> : null}
        <AuthField
          label="Full Name"
          name="full_name"
          autoComplete="name"
          placeholder="Juan Dela Cruz"
          value={form.full_name}
          onChange={set("full_name")}
          error={errors["full_name"]}
        />
        <AuthField
          label="Boarding House Name"
          name="boarding_house_name"
          autoComplete="organization"
          placeholder="Sunrise Boarding House"
          value={form.boarding_house_name}
          onChange={set("boarding_house_name")}
          error={errors["boarding_house_name"]}
        />
        <AuthField
          label="Email Address"
          type="email"
          name="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={form.email}
          onChange={set("email")}
          error={errors["email"]}
        />
        <PasswordField
          label="Password"
          name="password"
          autoComplete="new-password"
          value={form.password}
          onChange={set("password")}
          error={errors["password"]}
        />
        <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
          {PASSWORD_RULES.map((rule) => {
            const ok = rule.test(form.password);
            return (
              <li key={rule.id} className={cn("flex items-center gap-1.5", ok ? "text-scene-success" : "text-scene-muted")}>
                <Check className={cn("size-3.5 shrink-0", ok ? "opacity-100" : "opacity-30")} />
                {rule.label}
              </li>
            );
          })}
        </ul>
        <PasswordField
          label="Confirm Password"
          name="confirm"
          autoComplete="new-password"
          value={form.confirm}
          onChange={set("confirm")}
          error={errors["confirm"]}
        />
        <AuthButton type="submit" loading={loading}>
          {loading ? "Creating account" : "Create account"}
        </AuthButton>
      </form>
    </AuthShell>
  );
}
