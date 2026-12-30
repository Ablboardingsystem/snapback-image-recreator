import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";

import { AuthButton, AuthField, AuthNotice, AuthShell, PasswordField, authLinkClass } from "@/components/auth/auth-shell";
import { supabase } from "@/integrations/supabase/client";
import { authErrorMessage, fieldErrors, loginSchema } from "@/lib/auth";
import { ownerExistsQuery } from "@/lib/session";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in | ABL Boarding House" },
      { name: "description", content: "Sign in to the ABL Boarding House Management System." },
      { property: "og:title", content: "Sign in | ABL Boarding House" },
      { property: "og:description", content: "Sign in to the ABL Boarding House Management System." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: LoginPage,
});

function LoginPage() {
  const navigate = useNavigate();
  const owner = useQuery(ownerExistsQuery);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [loading, setLoading] = useState(false);

  // Someone already signed in with a verified email has no business on this screen.
  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      if (data.session?.user?.email_confirmed_at) {
        void navigate({ to: "/dashboard", replace: true });
      }
    });
  }, [navigate]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setLoading(true);
    const { data, error } = await supabase.auth.signInWithPassword(parsed.data);
    if (error) {
      setLoading(false);
      if (error.code === "email_not_confirmed" || /email not confirmed/i.test(error.message)) {
        void navigate({ to: "/verify-email", search: { email: parsed.data.email } });
        return;
      }
      setFormError(authErrorMessage(error));
      return;
    }
    if (data.session?.user && !data.session.user.email_confirmed_at) {
      await supabase.auth.signOut();
      setLoading(false);
      void navigate({ to: "/verify-email", search: { email: parsed.data.email } });
      return;
    }
    void navigate({ to: "/dashboard", replace: true });
  }

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to manage your boarding house."
      footer={
        owner.data === false ? (
          <>
            First time here?{" "}
            <Link to="/register" className={authLinkClass}>
              Create the owner account
            </Link>
          </>
        ) : (
          "You stay signed in on this device until you log out."
        )
      }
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
          error={errors["email"]}
        />
        <PasswordField
          label="Password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors["password"]}
        />
        <div className="flex justify-end text-sm">
          <Link to="/forgot-password" className={authLinkClass}>
            Forgot password?
          </Link>
        </div>
        <AuthButton type="submit" loading={loading}>
          {loading ? "Signing in" : "Sign in"}
        </AuthButton>
        <p className="pt-1 text-center text-sm text-scene-muted">
          Don&apos;t have an account?{" "}
          <Link to="/register" className={authLinkClass}>
            Create here
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}
