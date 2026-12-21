import { Link, createFileRoute } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";

import { AuthButton, AuthField, AuthNotice, AuthShell, authLinkClass } from "@/components/auth/auth-shell";
import { supabase } from "@/integrations/supabase/client";
import { authErrorMessage, emailOnlySchema } from "@/lib/auth";

export const Route = createFileRoute("/forgot-password")({
  head: () => ({
    meta: [
      { title: "Forgot password | ABL Boarding House" },
      { name: "description", content: "Request a password reset link for your ABL Boarding House owner account." },
      { property: "og:title", content: "Forgot password | ABL Boarding House" },
      { property: "og:description", content: "Request a password reset link." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ForgotPasswordPage,
});

function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [loading, setLoading] = useState(false);
  const [sentTo, setSentTo] = useState("");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    const parsed = emailOnlySchema.safeParse({ email });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Enter a valid email address");
      return;
    }
    setError("");
    setLoading(true);
    const { error: sendError } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
      redirectTo: `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/+$/, "")}/reset-password`,
    });
    setLoading(false);
    if (sendError) {
      setFormError(authErrorMessage(sendError));
      return;
    }
    setSentTo(parsed.data.email);
  }

  const footer = (
    <>
      Remembered it?{" "}
      <Link to="/auth" className={authLinkClass}>
        Back to sign in
      </Link>
    </>
  );

  if (sentTo) {
    return (
      <AuthShell title="Check your email" footer={footer}>
        <AuthNotice tone="success">
          If an owner account exists for <span className="font-semibold">{sentTo}</span>, a link to set a new password
          is on its way.
        </AuthNotice>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Forgot your password?"
      subtitle="Enter your email and we will send a link to set a new one."
      footer={footer}
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError ? <AuthNotice tone="error">{formError}</AuthNotice> : null}
        <AuthField
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={error || undefined}
        />
        <AuthButton type="submit" loading={loading}>
          {loading ? "Sending link" : "Send reset link"}
        </AuthButton>
      </form>
    </AuthShell>
  );
}
