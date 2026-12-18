import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { AuthButton, AuthNotice, AuthShell, PasswordField, authLinkClass } from "@/components/auth/auth-shell";
import { supabase } from "@/integrations/supabase/client";
import { authErrorMessage, fieldErrors, newPasswordSchema } from "@/lib/auth";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "Set a new password | ABL Boarding House" },
      { name: "description", content: "Set a new password for your ABL Boarding House owner account." },
      { property: "og:title", content: "Set a new password | ABL Boarding House" },
      { property: "og:description", content: "Set a new password for your owner account." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ResetPasswordPage,
});

type Status = "checking" | "ready" | "invalid" | "done";

function ResetPasswordPage() {
  const navigate = useNavigate();
  const hash = useRef(typeof window === "undefined" ? "" : window.location.hash);
  const [status, setStatus] = useState<Status>("checking");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(hash.current.replace(/^#/, ""));
    if (params.get("error") || params.get("error_description")) {
      setStatus("invalid");
      return;
    }
    // The reset link signs the owner in just long enough to choose a new password.
    void supabase.auth.getSession().then(({ data }) => setStatus(data.session ? "ready" : "invalid"));
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    const parsed = newPasswordSchema.safeParse({ password, confirm });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setLoading(true);
    const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
    setLoading(false);
    if (error) {
      setFormError(authErrorMessage(error));
      return;
    }
    setStatus("done");
  }

  if (status === "checking") {
    return (
      <AuthShell title="Set a new password">
        <div className="flex items-center gap-2 text-sm text-scene-muted">
          <Loader2 className="size-4 animate-spin" /> Checking your reset link
        </div>
      </AuthShell>
    );
  }

  if (status === "invalid") {
    return (
      <AuthShell title="Reset link not valid" subtitle="The link has expired or was already used.">
        <div className="space-y-4">
          <AuthNotice tone="error">Request a new reset link to continue.</AuthNotice>
          <Link to="/forgot-password" className={authLinkClass}>
            Request a new link
          </Link>
        </div>
      </AuthShell>
    );
  }

  if (status === "done") {
    return (
      <AuthShell title="Password updated" subtitle="Use your new password the next time you sign in.">
        <div className="space-y-5">
          <AuthNotice tone="success">Your password has been changed.</AuthNotice>
          <AuthButton type="button" onClick={() => void navigate({ to: "/dashboard", replace: true })}>
            Continue to dashboard
          </AuthButton>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Set a new password" subtitle="Choose a strong password you have not used before.">
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError ? <AuthNotice tone="error">{formError}</AuthNotice> : null}
        <PasswordField
          label="New password"
          name="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors["password"]}
          hint="At least 8 characters with an uppercase letter, a lowercase letter and a number."
        />
        <PasswordField
          label="Confirm new password"
          name="confirm"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={errors["confirm"]}
        />
        <AuthButton type="submit" loading={loading}>
          {loading ? "Saving" : "Save new password"}
        </AuthButton>
      </form>
    </AuthShell>
  );
}
