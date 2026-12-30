import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Clock, Globe, Mail, MessageSquare, Phone, ShieldCheck, Sparkles } from "lucide-react";
import { useState } from "react";

import { LicenseActivationScreen } from "@/components/app/license-activation-screen";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  formatLicenseExpiryLabel,
  formatManilaDateTimeLabel,
  getTrialReminderLevel,
  type AccessStatus,
} from "@/lib/licensing";
import { fetchAccessStatus, fetchPlatformContactSettings } from "@/lib/licensing-service";
import { cn } from "@/lib/utils";

export function TrialStatusBanner() {
  const [contactOpen, setContactOpen] = useState(false);
  const [activateOpen, setActivateOpen] = useState(false);

  const accessQuery = useQuery<AccessStatus>({
    queryKey: ["access-status"],
    queryFn: fetchAccessStatus,
    staleTime: 60_000,
  });

  const contactQuery = useQuery({
    queryKey: ["platform-contact-settings"],
    queryFn: fetchPlatformContactSettings,
    staleTime: 5 * 60_000,
  });

  const access = accessQuery.data;
  if (!access) return null;

  // Don't clutter legacy owner dashboard if they are not on a trial.
  if (access.state === "legacy_owner") return null;

  const contact = contactQuery.data;
  const businessName = contact?.business_name || "ABL Solutions";

  if (access.state === "licensed_active" || access.state === "licensed_lifetime") {
    const isLifetime = access.state === "licensed_lifetime";
    return (
      <Card className="border-emerald-500/30 bg-emerald-500/5">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="size-5" />
            </div>
            <div className="space-y-0.5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">
                  {isLifetime ? "Lifetime License Active" : "One-Year License Active"}
                </span>
                <Badge variant="outline" className="border-emerald-500/40 text-emerald-700 dark:text-emerald-300">
                  {access.license?.license_key_hint || "LICENSED"}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                Expires:{" "}
                {isLifetime
                  ? "LIFETIME – NO EXPIRY"
                  : `${formatLicenseExpiryLabel("one_year", access.license?.expires_at)}${
                      access.days_remaining !== null && access.days_remaining !== undefined
                        ? ` (${access.days_remaining} day${access.days_remaining === 1 ? "" : "s"} remaining)`
                        : ""
                    }`}
              </p>
            </div>
          </div>
          {!isLifetime && (
            <Button size="sm" variant="outline" onClick={() => setActivateOpen(true)}>
              Renew License
            </Button>
          )}
        </CardContent>

        <Dialog open={activateOpen} onOpenChange={setActivateOpen}>
          <DialogContent className="max-w-2xl p-0">
            <LicenseActivationScreen access={access} embedded onActivated={() => setActivateOpen(false)} />
          </DialogContent>
        </Dialog>
      </Card>
    );
  }

  if (access.state !== "trial_active") return null;

  const days = access.days_remaining ?? 0;
  const level = getTrialReminderLevel(days, access.state);
  const urgent = level === "urgent";
  const warning = level === "warning";

  return (
    <>
      <Card
        className={cn(
          "overflow-hidden border",
          urgent
            ? "border-destructive/40 bg-destructive/5"
            : warning
              ? "border-amber-500/40 bg-amber-500/5"
              : "border-primary/30 bg-primary/5",
        )}
      >
        <CardContent className="space-y-4 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div
                className={cn(
                  "flex size-10 shrink-0 items-center justify-center rounded-xl",
                  urgent
                    ? "bg-destructive/15 text-destructive"
                    : warning
                      ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                      : "bg-primary/15 text-primary",
                )}
              >
                {urgent || warning ? <AlertTriangle className="size-5" /> : <Sparkles className="size-5" />}
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={urgent ? "destructive" : "default"}>30 DAYS FREE TRIAL</Badge>
                  <Badge variant="outline" className="gap-1">
                    <Clock className="size-3" />
                    {days} day{days === 1 ? "" : "s"} remaining
                  </Badge>
                  {level === "info" && <Badge variant="secondary">Reminder: 15 days or less</Badge>}
                  {level === "warning" && <Badge variant="secondary">Expires within 7 days</Badge>}
                  {level === "urgent" && <Badge variant="destructive">Expiring very soon</Badge>}
                </div>
                <h2 className="text-sm font-extrabold tracking-tight">
                  WELCOME TO ABL BOARDING HOUSE MANAGEMENT SYSTEM!
                </h2>
                <p className="text-xs font-semibold text-primary">ENJOY YOUR 30-DAY FREE TRIAL!</p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setContactOpen(true)}>
                Contact {businessName}
              </Button>
              <Button size="sm" onClick={() => setActivateOpen(true)}>
                Activate License
              </Button>
            </div>
          </div>

          <div className="space-y-1.5 text-xs text-muted-foreground">
            <p>
              Explore the features of ABL Boarding House Management System and experience easier management of your
              boarding house.
            </p>
            <p>
              <span className="font-semibold text-foreground">Enjoying the system?</span> If you&apos;re happy with your
              experience and wish to continue using ABL Boarding House Management System after your free trial, please
              contact <span className="font-semibold text-foreground">{businessName}</span> to obtain your license key.
            </p>
          </div>

          <div className="grid gap-2 border-t border-border/60 pt-3 text-xs sm:grid-cols-3">
            <div>
              <span className="text-muted-foreground">Trial Started</span>
              <p className="font-semibold">{formatManilaDateTimeLabel(access.trial_start_at)}</p>
            </div>
            <div>
              <span className="text-muted-foreground">Trial Expires</span>
              <p className="font-semibold">{formatManilaDateTimeLabel(access.trial_end_at)}</p>
            </div>
            <div>
              <span className="text-muted-foreground">Status</span>
              <p className="font-semibold capitalize">{access.trial_status || "Active"}</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Dialog open={contactOpen} onOpenChange={setContactOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Contact {businessName}</DialogTitle>
            <DialogDescription>
              Request your One-Year or Lifetime license key for your boarding house.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <p className="text-xs text-muted-foreground">
              {contact?.support_instructions ||
                `Contact ${businessName} with your registered email and boarding house name to obtain your license key.`}
            </p>
            {contact?.support_email && (
              <div className="flex items-center gap-2 rounded-lg border border-border p-2.5 text-xs">
                <Mail className="size-4 text-primary" />
                <span>{contact.support_email}</span>
              </div>
            )}
            {contact?.support_phone && (
              <div className="flex items-center gap-2 rounded-lg border border-border p-2.5 text-xs">
                <Phone className="size-4 text-primary" />
                <span>{contact.support_phone}</span>
              </div>
            )}
            {contact?.support_facebook && (
              <div className="flex items-center gap-2 rounded-lg border border-border p-2.5 text-xs">
                <MessageSquare className="size-4 text-primary" />
                <span>{contact.support_facebook}</span>
              </div>
            )}
            {contact?.support_website && (
              <div className="flex items-center gap-2 rounded-lg border border-border p-2.5 text-xs">
                <Globe className="size-4 text-primary" />
                <span>{contact.support_website}</span>
              </div>
            )}
            {!contact?.support_email &&
              !contact?.support_phone &&
              !contact?.support_facebook &&
              !contact?.support_website && (
                <div className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                  Administrator contact details have not been configured yet in platform settings.
                </div>
              )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={activateOpen} onOpenChange={setActivateOpen}>
        <DialogContent className="max-w-2xl p-0">
          <LicenseActivationScreen access={access} embedded onActivated={() => setActivateOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}
