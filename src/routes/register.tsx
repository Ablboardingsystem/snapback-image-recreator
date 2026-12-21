import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { Check, Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";

import { AuthButton, AuthField, AuthNotice, AuthShell, PasswordField, authLinkClass } from "@/components/auth/auth-shell";
import { supabase } from "@/integrations/supabase/client";
import { PASSWORD_RULES, authErrorMessage, fieldErrors, registerSchema } from "@/lib/auth";
import { ownerExistsQuery } from "@/lib/session";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/register")({
  head: () => ({
    meta: [
      { title: "Create owner account | ABL Boarding House" },
      { name: "description", content: "First-time owner registration for the ABL Boarding House Management System." },
      { property: "og:title", content: "Create owner account | ABL Boarding House" },
      { property: "og:description", content: "First-time owner registration." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: RegisterPage,
});

function RegisterPage() {
  const navigate = useNavigate();
  const owner = useQuery(ownerExistsQuery);
  const [form, setForm] = useState({ full_name: "", email: "", mobile: "", password: "", confirm: "", terms: false });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [loading, setLoading] = useState(false);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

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
        emailRedirectTo: `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/+$/, "")}/verify-email`,
        data: { full_name: parsed.data.full_name, mobile: parsed.data.mobile },
      },
    });
    setLoading(false);
    if (error) {
      setFormError(authErrorMessage(error));
      void owner.refetch();
      return;
    }
    if (data.user && data.user.identities?.length === 0) {
      setFormError("This email is already registered. Sign in instead.");
      return;
    }
    if (data.session) {
      void navigate({ to: "/dashboard", replace: true });
      return;
    }
    void navigate({ to: "/verify-email", search: { email: parsed.data.email } });
  }

  if (owner.isPending) {
    return (
      <AuthShell title="Create owner account">
        <div className="flex items-center gap-2 text-sm text-scene-muted">
          <Loader2 className="size-4 animate-spin" /> Checking registration
        </div>
      </AuthShell>
    );
  }

  if (owner.data === true) {
    return (
      <AuthShell
        title="Registration is closed"
        subtitle="This system already has its owner account. Only that owner can sign in."
      >
        <Link to="/auth" className={cn(authLinkClass, "text-sm")}>
          Go to sign in
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Create owner account"
      subtitle="This is done once. The first registered account becomes the only owner."
      footer={
        <>
          Already registered?{" "}
          <Link to="/auth" className={authLinkClass}>
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError ? <AuthNotice tone="error">{formError}</AuthNotice> : null}
        <AuthField
          label="Owner full name"
          name="full_name"
          autoComplete="name"
          value={form.full_name}
          onChange={set("full_name")}
          error={errors["full_name"]}
        />
        <AuthField
          label="Email address"
          type="email"
          name="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={form.email}
          onChange={set("email")}
          error={errors["email"]}
        />
        <AuthField
          label="Mobile number"
          type="tel"
          name="mobile"
          autoComplete="tel"
          placeholder="0917 123 4567"
          value={form.mobile}
          onChange={set("mobile")}
          error={errors["mobile"]}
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
          label="Confirm password"
          name="confirm"
          autoComplete="new-password"
          value={form.confirm}
          onChange={set("confirm")}
          error={errors["confirm"]}
        />
        <div className="space-y-1.5">
          <label className="flex cursor-pointer items-start gap-2.5 text-sm text-scene-muted">
            <input
              type="checkbox"
              checked={form.terms}
              onChange={(e) => setForm((f) => ({ ...f, terms: e.target.checked }))}
              className="mt-0.5 size-4 shrink-0 cursor-pointer accent-royal"
            />
            <span>I am the owner of this boarding house and I accept the terms of use of this system.</span>
          </label>
          {errors["terms"] ? <p className="text-xs font-medium text-scene-danger">{errors["terms"]}</p> : null}
        </div>
        <AuthButton type="submit" loading={loading}>
          {loading ? "Creating account" : "Create owner account"}
        </AuthButton>
      </form>
    </AuthShell>
  );
}
