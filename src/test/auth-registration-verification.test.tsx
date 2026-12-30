import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockNavigate,
  mockSignUp,
  mockSignInWithPassword,
  mockSignOut,
  mockResend,
  mockGetSession,
  mockOnAuthStateChange,
  mockRpc,
} = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockSignUp: vi.fn(),
  mockSignInWithPassword: vi.fn(),
  mockSignOut: vi.fn(),
  mockResend: vi.fn(),
  mockGetSession: vi.fn(),
  mockOnAuthStateChange: vi.fn(),
  mockRpc: vi.fn(),
}));

vi.mock("@tanstack/react-router", async () => {
  const actual = await vi.importActual<typeof import("@tanstack/react-router")>(
    "@tanstack/react-router",
  );
  return {
    ...actual,
    createFileRoute: () => (opts: Record<string, unknown>) => ({
      ...opts,
      useSearch: () => ({}),
    }),
    Link: ({
      to,
      children,
      className,
    }: {
      to: string;
      children: React.ReactNode;
      className?: string;
    }) => (
      <a href={to} className={className}>
        {children}
      </a>
    ),
    useNavigate: () => mockNavigate,
  };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      signUp: mockSignUp,
      signInWithPassword: mockSignInWithPassword,
      signOut: mockSignOut,
      resend: mockResend,
      getSession: mockGetSession,
      onAuthStateChange: mockOnAuthStateChange,
    },
    rpc: mockRpc,
  },
}));

vi.mock("@/components/app/app-shell", () => ({
  AppShell: ({ userId }: { userId: string }) => (
    <div data-testid="app-shell">Protected App ({userId})</div>
  ),
}));

import { authErrorMessage, loginSchema, registerSchema } from "@/lib/auth";
import { ThemeProvider } from "@/lib/theme";
import { Route as AuthRoute } from "@/routes/auth";
import { Route as RegisterRoute } from "@/routes/register";
import { Route as VerifyRoute } from "@/routes/verify-email";
import { Route as AppRoute } from "@/routes/_app";

const LoginPage = (AuthRoute as unknown as { component: React.ComponentType }).component;
const RegisterPage = (RegisterRoute as unknown as { component: React.ComponentType }).component;
const VerifyEmailPage = (VerifyRoute as unknown as { component: React.ComponentType }).component;
const ProtectedAppLayout = (AppRoute as unknown as { component: React.ComponentType }).component;

describe("Registration & Email Verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({ data: { session: null } });
    mockOnAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    });
    mockRpc.mockImplementation(async (fn: string) => {
      if (fn === "get_access_status") {
        return { data: { allowed: true, state: "legacy_owner" }, error: null };
      }
      return { data: true, error: null };
    });
    mockSignOut.mockResolvedValue({ error: null });
  });

  it("validates registration fields, minimum 8-char password, and password mismatch", () => {
    const empty = registerSchema.safeParse({
      full_name: "",
      email: "bad-email",
      password: "short",
      confirm: "mismatch",
    });
    expect(empty.success).toBe(false);

    const mismatch = registerSchema.safeParse({
      full_name: "Maria Santos",
      boarding_house_name: "Sunrise Boarding House",
      email: "maria@example.com",
      password: "Password1",
      confirm: "Password2",
    });
    expect(mismatch.success).toBe(false);
    if (!mismatch.success) {
      expect(mismatch.error.issues[0]?.message).toBe("The passwords do not match");
    }

    const valid = registerSchema.safeParse({
      full_name: "Maria Santos",
      boarding_house_name: "Sunrise Boarding House",
      email: "maria@example.com",
      password: "Password1",
      confirm: "Password1",
    });
    expect(valid.success).toBe(true);
  });

  it("renders 'Don't have an account? Create here' on Login and rejects unverified login", async () => {
    mockSignInWithPassword.mockResolvedValue({
      data: { session: null },
      error: { message: "Email not confirmed", code: "email_not_confirmed" },
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <ThemeProvider>
        <QueryClientProvider client={qc}>
          <LoginPage />
        </QueryClientProvider>
      </ThemeProvider>,
    );

    const createLink = screen.getByRole("link", { name: "Create here" });
    expect(createLink).toHaveAttribute("href", "/register");
    expect(screen.getByText(/Don't have an account\?/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "unverified@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "Password1" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Sign in/i }));

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({
        to: "/verify-email",
        search: { email: "unverified@example.com" },
      });
    });
  });

  it("registers user, sends verification email without owner role or auto-login, and supports resend", async () => {
    mockSignUp.mockResolvedValue({
      data: {
        user: { id: "u-new", identities: [{ id: "id-1" }] },
        session: { user: { id: "u-new", email_confirmed_at: null } },
      },
      error: null,
    });
    mockResend.mockResolvedValue({ error: null });

    render(
      <ThemeProvider>
        <RegisterPage />
      </ThemeProvider>,
    );

    fireEvent.change(screen.getByLabelText("Full Name"), {
      target: { value: "Juan Dela Cruz" },
    });
    fireEvent.change(screen.getByLabelText("Boarding House Name"), {
      target: { value: "Sunrise Boarding House" },
    });
    fireEvent.change(screen.getByLabelText("Email Address"), {
      target: { value: "juan@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "Password1" },
    });
    fireEvent.change(screen.getByLabelText("Confirm Password"), {
      target: { value: "Password1" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create account/i }));

    await waitFor(() => {
      expect(
        screen.getByText(
          "Registration successful! Please check your email and verify your account before signing in.",
        ),
      ).toBeInTheDocument();
    });

    // Must never assign owner role in signup metadata and must sign out unverified session
    expect(mockSignUp).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "juan@example.com",
        options: expect.objectContaining({
          data: { full_name: "Juan Dela Cruz", boarding_house_name: "Sunrise Boarding House" },
        }),
      }),
    );
    expect(mockSignOut).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Resend verification email/i }));
    await waitFor(() => {
      expect(mockResend).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "signup",
          email: "juan@example.com",
        }),
      );
      expect(screen.getByText("A new verification email is on its way.")).toBeInTheDocument();
    });
  });

  it("prevents duplicate email registration", async () => {
    mockSignUp.mockResolvedValue({
      data: {
        user: { id: "u-dup", identities: [] },
        session: null,
      },
      error: null,
    });

    render(
      <ThemeProvider>
        <RegisterPage />
      </ThemeProvider>,
    );

    fireEvent.change(screen.getByLabelText("Full Name"), {
      target: { value: "Existing User" },
    });
    fireEvent.change(screen.getByLabelText("Boarding House Name"), {
      target: { value: "Existing Boarding House" },
    });
    fireEvent.change(screen.getByLabelText("Email Address"), {
      target: { value: "existing@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "Password1" },
    });
    fireEvent.change(screen.getByLabelText("Confirm Password"), {
      target: { value: "Password1" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create account/i }));

    await waitFor(() => {
      expect(
        screen.getByText("This email is already registered. Sign in instead."),
      ).toBeInTheDocument();
    });
  });

  it("redirects /verify-email to Login (/auth) after email confirmation", async () => {
    mockGetSession.mockResolvedValue({
      data: {
        session: {
          user: { id: "u-1", email: "juan@example.com", email_confirmed_at: "2026-12-30T05:00:00Z" },
        },
      },
    });

    render(
      <ThemeProvider>
        <VerifyEmailPage />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Email verified")).toBeInTheDocument();
    });
    expect(mockSignOut).toHaveBeenCalled();
    expect(screen.getByRole("link", { name: /Go to sign in/i })).toHaveAttribute("href", "/auth");
  });

  it("blocks unverified users from protected routes and allows verified owner login", async () => {
    // 1. Unverified session -> redirected to /verify-email
    mockGetSession.mockResolvedValueOnce({
      data: {
        session: {
          user: { id: "u-unv", email: "unv@example.com", email_confirmed_at: null },
        },
      },
    });

    const qc1 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(
      <QueryClientProvider client={qc1}>
        <ProtectedAppLayout />
      </QueryClientProvider>,
    );
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({
        to: "/verify-email",
        search: { email: "unv@example.com" },
        replace: true,
      });
    });
    expect(screen.queryByTestId("app-shell")).not.toBeInTheDocument();
    unmount();

    // 2. Verified owner session -> renders protected app shell
    mockGetSession.mockResolvedValueOnce({
      data: {
        session: {
          user: { id: "owner-1", email: "owner@example.com", email_confirmed_at: "2026-12-01T00:00:00Z" },
        },
      },
    });
    const qc2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc2}>
        <ProtectedAppLayout />
      </QueryClientProvider>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("app-shell")).toHaveTextContent("Protected App (owner-1)");
    });

    // 3. Existing loginSchema & authErrorMessage regression
    expect(loginSchema.safeParse({ email: "owner@example.com", password: "Password1" }).success).toBe(true);
    expect(authErrorMessage({ message: "Invalid login", code: "invalid_credentials" })).toBe(
      "Incorrect email or password.",
    );
  });
});
