import { z } from "zod";

/** What a password must contain before the owner account accepts it. */
export const PASSWORD_RULES = [
  { id: "length", label: "At least 8 characters", test: (p: string) => p.length >= 8 },
  { id: "upper", label: "One uppercase letter", test: (p: string) => /[A-Z]/.test(p) },
  { id: "lower", label: "One lowercase letter", test: (p: string) => /[a-z]/.test(p) },
  { id: "digit", label: "One number", test: (p: string) => /\d/.test(p) },
] as const;

export const passwordSchema = z
  .string()
  .max(72, "Keep the password under 72 characters")
  .refine((p) => PASSWORD_RULES.every((r) => r.test(p)), {
    message: "Use at least 8 characters with an uppercase letter, a lowercase letter and a number",
  });

const emailSchema = z.string().trim().max(255, "That email is too long").pipe(z.email("Enter a valid email address"));

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Enter your password"),
});

export const registerSchema = z
  .object({
    full_name: z.string().trim().min(2, "Enter your full name").max(120, "Keep it under 120 characters"),
    email: emailSchema,
    mobile: z
      .string()
      .trim()
      .transform((v) => v.replace(/[\s\-()]/g, ""))
      .pipe(z.string().regex(/^(\+63|0)9\d{9}$/, "Enter a valid mobile number, like 0917 123 4567")),
    password: passwordSchema,
    confirm: z.string(),
    terms: z.boolean().refine((v) => v, { message: "Please accept the terms to continue" }),
  })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "The passwords do not match" });

export const newPasswordSchema = z
  .object({ password: passwordSchema, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "The passwords do not match" });

export const emailOnlySchema = z.object({ email: emailSchema });

/** First message per field, for showing under each input. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}

/** Turns a sign-in service failure into a sentence the owner can act on. */
export function authErrorMessage(error: { message: string; code?: string | undefined }): string {
  const { code, message } = error;
  if (code === "invalid_credentials") return "Incorrect email or password.";
  if (code === "email_not_confirmed") return "Please verify your email before signing in.";
  if (code === "over_email_send_rate_limit" || code === "over_request_rate_limit")
    return "Too many attempts. Please wait a few minutes and try again.";
  if (code === "user_already_exists" || /already registered/i.test(message))
    return "This email is already registered. Sign in instead.";
  if (/registration is closed|database error saving new user/i.test(message))
    return "Registration is closed: this system already has its owner account.";
  if (code === "weak_password") return "That password is too easy to guess. Please choose a stronger one.";
  if (code === "same_password") return "Choose a password different from your current one.";
  if (code === "otp_expired") return "That link has expired. Please request a new one.";
  if (/failed to fetch|network/i.test(message)) return "No connection. Check your internet and try again.";
  return message || "Something went wrong. Please try again.";
}
