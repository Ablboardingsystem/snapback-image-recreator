import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import {
  BarChart3,
  Bell,
  ChevronRight,
  CreditCard,
  Database,
  DoorClosed,
  Droplets,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  Search,
  Settings,
  User,
  Users,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";

import { LogoMark } from "@/components/app/logo";
import { PullCord } from "@/components/pull-cord/pull-cord";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { formatManilaDate, formatManilaTime } from "@/lib/format";
import { profileQuery } from "@/lib/session";
import { cn } from "@/lib/utils";

type NavItem = {
  label: string;
  to:
    | "/dashboard"
    | "/rooms"
    | "/renters"
    | "/electricity-meters"
    | "/water"
    | "/billing"
    | "/payments"
    | "/receipts"
    | "/reports"
    | "/notifications"
    | "/maintenance"
    | "/settings";
  icon: typeof LayoutDashboard;
};

type NavGroup = {
  title: string;
  items: NavItem[];
};

const NAV_GROUPS: NavGroup[] = [
  {
    title: "OVERVIEW",
    items: [{ label: "Dashboard", to: "/dashboard", icon: LayoutDashboard }],
  },
  {
    title: "PROPERTY MANAGEMENT",
    items: [
      { label: "Rooms", to: "/rooms", icon: DoorClosed },
      { label: "Renters", to: "/renters", icon: Users },
    ],
  },
  {
    title: "UTILITIES",
    items: [
      { label: "Electricity Meters", to: "/electricity-meters", icon: Zap },
      { label: "Water Management", to: "/water", icon: Droplets },
    ],
  },
  {
    title: "FINANCIAL MANAGEMENT",
    items: [
      { label: "Billing", to: "/billing", icon: FileText },
      { label: "Payment Collection", to: "/payments", icon: CreditCard },
      { label: "Receipts", to: "/receipts", icon: Receipt },
    ],
  },
  {
    title: "ANALYTICS",
    items: [{ label: "Reports", to: "/reports", icon: BarChart3 }],
  },
  {
    title: "SYSTEM",
    items: [
      { label: "Notifications", to: "/notifications", icon: Bell },
      { label: "Maintenance", to: "/maintenance", icon: Database },
      { label: "Settings", to: "/settings", icon: Settings },
    ],
  },
];

const ROUTE_META: Record<string, { title: string; section: string }> = {
  "/dashboard": { title: "Dashboard", section: "Overview" },
  "/rooms": { title: "Rooms", section: "Property Management" },
  "/renters": { title: "Renters", section: "Property Management" },
  "/electricity-meters": { title: "Electricity Meters", section: "Utilities" },
  "/water": { title: "Water Management", section: "Utilities" },
  "/billing": { title: "Billing", section: "Financial Management" },
  "/payments": { title: "Payment Collection", section: "Financial Management" },
  "/receipts": { title: "Receipts", section: "Financial Management" },
  "/reports": { title: "Reports", section: "Analytics" },
  "/notifications": { title: "Notifications", section: "System" },
  "/maintenance": { title: "Maintenance", section: "System" },
  "/settings": { title: "Settings", section: "System" },
};

export function AppShell({ userId, children }: { userId: string; children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [now, setNow] = useState(() => new Date());

  const profile = useQuery(profileQuery(userId));

  const unreadNotifications = useQuery({
    queryKey: ["unread-notifications-count"],
    queryFn: async () => {
      const { count, error } = await supabase
        .from("notification_logs")
        .select("id", { count: "exact", head: true })
        .eq("is_read", false);
      if (error) return 0;
      return count ?? 0;
    },
    staleTime: 30_000,
  });

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const meta = useMemo(() => {
    const path = location.pathname.replace(/\/+$/, "") || "/dashboard";
    return ROUTE_META[path] ?? { title: "ABL Boarding House", section: "Workspace" };
  }, [location.pathname]);

  async function handleSignOut() {
    sessionStorage.removeItem("abl_login_alert_shown");
    await supabase.auth.signOut();
    queryClient.clear();
    void navigate({ to: "/auth", replace: true });
  }

  function handleGlobalSearch(e: FormEvent) {
    e.preventDefault();
    const q = searchTerm.trim();
    if (!q) return;
    const lower = q.toLowerCase();
    if (lower.startsWith("rcp") || lower.includes("receipt")) {
      void navigate({ to: "/receipts" });
    } else if (lower.startsWith("bill") || lower.startsWith("inv")) {
      void navigate({ to: "/billing" });
    } else if (lower.includes("meter") || lower.includes("kwh")) {
      void navigate({ to: "/electricity-meters" });
    } else if (lower.includes("room") || /^\d{2,4}[a-z]?$/i.test(lower)) {
      void navigate({ to: "/rooms", search: { q } as never });
    } else {
      void navigate({ to: "/renters", search: { q } as never });
    }
  }

  const displayName = profile.data?.full_name || "Owner";
  const displayEmail = profile.data?.email || "";
  const unreadCount = unreadNotifications.data ?? 0;

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* Mobile backdrop */}
      {mobileOpen && (
        <button
          type="button"
          aria-label="Close navigation"
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-xs lg:hidden"
        />
      )}

      {/* Navy Sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex flex-col border-r border-scene-line bg-navy text-scene-foreground transition-all duration-200 lg:sticky lg:top-0 lg:h-screen",
          collapsed ? "lg:w-[76px]" : "lg:w-64",
          mobileOpen ? "w-64 translate-x-0" : "-translate-x-full lg:translate-x-0",
        )}
      >
        <div className="flex h-16 items-center justify-between border-b border-scene-line px-4">
          <Link to="/dashboard" className="flex items-center gap-3 overflow-hidden">
            <LogoMark className="size-9 shrink-0" />
            {!collapsed && (
              <div className="min-w-0">
                <p className="truncate text-sm font-bold tracking-wide text-scene-foreground">ABL</p>
                <p className="truncate text-[11px] text-scene-muted">Boarding House</p>
              </div>
            )}
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="rounded-md p-1.5 text-scene-muted hover:bg-scene-field hover:text-scene-foreground lg:hidden"
            aria-label="Close menu"
          >
            <X className="size-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {NAV_GROUPS.map((group) => (
            <div key={group.title}>
              {!collapsed && (
                <p className="mb-1.5 px-2.5 text-[10px] font-semibold tracking-wider text-scene-muted/80 uppercase">
                  {group.title}
                </p>
              )}
              <ul className="space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = location.pathname === item.to;
                  return (
                    <li key={item.to}>
                      <Link
                        to={item.to}
                        title={collapsed ? item.label : undefined}
                        className={cn(
                          "flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors",
                          active
                            ? "bg-royal text-white shadow-sm"
                            : "text-scene-muted hover:bg-scene-field hover:text-scene-foreground",
                          collapsed && "lg:justify-center lg:px-2",
                        )}
                      >
                        <Icon className="size-4 shrink-0" />
                        {!collapsed && <span className="truncate">{item.label}</span>}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="hidden border-t border-scene-line p-3 lg:block">
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="flex w-full items-center justify-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-scene-muted transition-colors hover:bg-scene-field hover:text-scene-foreground"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? (
              <PanelLeftOpen className="size-4" />
            ) : (
              <>
                <PanelLeftClose className="size-4" />
                <span>Collapse sidebar</span>
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-border bg-card/90 px-4 backdrop-blur-md sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
            >
              <Menu className="size-5" />
            </Button>
            <div className="min-w-0">
              <div className="hidden items-center gap-1 text-xs text-muted-foreground sm:flex">
                <span>ABL</span>
                <ChevronRight className="size-3" />
                <span>{meta.section}</span>
                <ChevronRight className="size-3" />
                <span className="font-medium text-foreground">{meta.title}</span>
              </div>
              <h1 className="truncate text-base font-bold tracking-tight sm:text-lg">{meta.title}</h1>
            </div>
          </div>

          <form onSubmit={handleGlobalSearch} className="hidden max-w-xs flex-1 md:block lg:max-w-sm">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search rooms, renters, bills..."
                className="h-9 bg-background pl-9 text-sm"
              />
            </div>
          </form>

          <div className="flex items-center gap-2 sm:gap-3">
            <div className="hidden text-right xl:block">
              <p className="text-xs font-medium text-foreground">{formatManilaDate(now)}</p>
              <p className="text-[11px] text-muted-foreground">{formatManilaTime(now)} PHT</p>
            </div>

            <Link
              to="/notifications"
              className="relative inline-flex size-9 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              aria-label="Notifications"
            >
              <Bell className="size-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </Link>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-9 gap-2 px-2.5">
                  <span className="flex size-6 items-center justify-center rounded-full bg-primary/15 text-primary">
                    <User className="size-3.5" />
                  </span>
                  <span className="hidden max-w-28 truncate text-xs font-semibold sm:inline">{displayName}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel>
                  <p className="truncate text-sm font-semibold">{displayName}</p>
                  {displayEmail && <p className="truncate text-xs font-normal text-muted-foreground">{displayEmail}</p>}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link to="/settings" className="flex items-center gap-2">
                    <Settings className="size-4" />
                    <span>Settings</span>
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => void handleSignOut()} className="text-destructive focus:text-destructive">
                  <LogOut className="mr-2 size-4" />
                  <span>Sign out</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <div className="relative h-12 w-11 shrink-0">
              <PullCord className="top-0 right-0" />
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
