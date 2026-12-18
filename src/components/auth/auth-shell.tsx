import { forwardRef, useId, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { motion } from "motion/react";
import { AlertCircle, CheckCircle2, Eye, EyeOff, Info, Loader2 } from "lucide-react";

import { LogoMark } from "@/components/app/logo";
import { PullCord } from "@/components/pull-cord/pull-cord";
import { cn } from "@/lib/utils";

/** The slow-moving navy backdrop shared by the splash and every sign-in screen. */
export function NavyScene({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("bg-navy-scene relative min-h-screen overflow-hidden text-scene-foreground", className)}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="animate-drift-a absolute -top-40 -left-32 size-[34rem] rounded-full bg-royal/35 blur-3xl" />
        <div className="animate-drift-b absolute -right-40 bottom-[-12rem] size-[38rem] rounded-full bg-royal-soft/25 blur-3xl" />
        <div className="animate-drift-b absolute top-1/4 right-[12%] size-64 rotate-12 rounded-[3rem] border border-scene-line" />
        <div className="animate-drift-a absolute bottom-[14%] left-[9%] size-40 rounded-full border border-scene-line" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_120%,oklch(0_0_0/45%),transparent_60%)]" />
      </div>
      {children}
    </div>
  );
}

export function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <NavyScene>
      <PullCord onDark className="absolute top-0 right-5 z-20 sm:right-10" />
      <div className="relative z-10 flex min-h-screen flex-col items-center justify-center px-4 py-20">
        <motion.div
          initial={{ opacity: 0, y: 18, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          className="w-full max-w-md"
        >
          <div className="mb-6 flex items-center justify-center gap-3">
            <LogoMark className="size-11 shadow-lift" />
            <div className="leading-tight">
              <p className="text-lg font-extrabold tracking-[0.18em]">ABL</p>
              <p className="text-[0.68rem] font-semibold tracking-[0.22em] text-scene-muted">BOARDING HOUSE</p>
            </div>
          </div>
          <div className="glass-panel rounded-3xl p-6 sm:p-8">
            <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
            {subtitle ? <p className="mt-1.5 text-sm text-scene-muted">{subtitle}</p> : null}
            <div className="mt-6">{children}</div>
          </div>
          {footer ? <div className="mt-5 text-center text-sm text-scene-muted">{footer}</div> : null}
        </motion.div>
      </div>
    </NavyScene>
  );
}

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string | undefined;
  hint?: ReactNode;
}

const inputClass =
  "h-11 w-full rounded-xl border border-scene-line bg-scene-field px-3.5 text-sm text-scene-foreground transition-colors placeholder:text-scene-muted/60 hover:border-royal-soft/60 focus-visible:border-royal-soft aria-invalid:border-scene-danger";

export const AuthField = forwardRef<HTMLInputElement, FieldProps>(function AuthField(
  { label, error, hint, className, id, ...props },
  ref,
) {
  const auto = useId();
  const fieldId = id ?? auto;
  return (
    <div className="space-y-1.5">
      <label htmlFor={fieldId} className="block text-sm font-medium">
        {label}
      </label>
      <input
        ref={ref}
        id={fieldId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${fieldId}-error` : undefined}
        className={cn(inputClass, className)}
        {...props}
      />
      {error ? (
        <p id={`${fieldId}-error`} className="text-xs font-medium text-scene-danger">
          {error}
        </p>
      ) : hint ? (
        <div className="text-xs text-scene-muted">{hint}</div>
      ) : null}
    </div>
  );
});

export function PasswordField({ label, error, hint, id, ...props }: FieldProps) {
  const auto = useId();
  const fieldId = id ?? auto;
  const [shown, setShown] = useState(false);
  return (
    <div className="space-y-1.5">
      <label htmlFor={fieldId} className="block text-sm font-medium">
        {label}
      </label>
      <div className="relative">
        <input
          id={fieldId}
          type={shown ? "text" : "password"}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${fieldId}-error` : undefined}
          className={cn(inputClass, "pr-11")}
          {...props}
        />
        <button
          type="button"
          onClick={() => setShown((v) => !v)}
          aria-label={shown ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          aria-pressed={shown}
          className="absolute inset-y-0 right-0 flex w-11 cursor-pointer items-center justify-center rounded-r-xl text-scene-muted transition-colors hover:text-scene-foreground"
        >
          {shown ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>
      {error ? (
        <p id={`${fieldId}-error`} className="text-xs font-medium text-scene-danger">
          {error}
        </p>
      ) : hint ? (
        <div className="text-xs text-scene-muted">{hint}</div>
      ) : null}
    </div>
  );
}

export function AuthButton({
  loading,
  children,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean }) {
  return (
    <button
      {...props}
      disabled={loading || props.disabled}
      className={cn(
        "bg-brand flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl text-sm font-semibold text-primary-foreground shadow-lift transition-[transform,filter] hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60",
        className,
      )}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : null}
      {children}
    </button>
  );
}

export function AuthNotice({ tone, children }: { tone: "error" | "success" | "info"; children: ReactNode }) {
  const Icon = tone === "error" ? AlertCircle : tone === "success" ? CheckCircle2 : Info;
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2.5 rounded-xl border border-scene-line bg-scene-field px-3.5 py-3 text-sm",
        tone === "error" && "text-scene-danger",
        tone === "success" && "text-scene-success",
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export const authLinkClass =
  "font-semibold text-scene-foreground underline decoration-royal-soft underline-offset-4 hover:decoration-scene-foreground";
