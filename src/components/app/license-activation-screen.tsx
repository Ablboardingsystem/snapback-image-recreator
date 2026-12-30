import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe, KeyRound, Lock, LogOut, Mail, MessageSquare, Phone, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { LogoMark } from "@/components/app/logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import {
  formatLicenseExpiryLabel,
  formatLicenseTypeLabel,
  formatManilaDateTimeLabel,
  isValidLicenseKeySyntax,
  normalizeLicenseKey,
  type AccessStatus,
  type LicenseSummary,
} from "@/lib/licensing";
import { activateLicenseKey, fetchPlatformContactSettings } from "@/lib/licensing-service";

interface LicenseActivationScreenProps {
  access: AccessStatus;
  embedded?: boolean;
  onActivated?: (license: LicenseSummary) => void;
}

export function LicenseActivationScreen({ access, embedded = false, onActivated }: LicenseActivationScreenProps) {
  const queryClient = useQueryClient();
  const [licenseKey, setLicenseKey] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [activatedLicense, setActivatedLicense] = useState<LicenseSummary | null>(null);

  const contactQuery = useQuery({
    queryKey: ["platform-contact-settings"],
    queryFn: fetchPlatformContactSettings,
    staleTime: 5 * 60_000,
  });

  const activateMutation = useMutation({
    mutationFn: async () => {
      const normalized = normalizeLicenseKey(licenseKey);
      if (!normalized) {
        throw new Error("Please enter your license key.");
      }
      if (!isValidLicenseKeySyntax(normalized)) {
        throw new Error("Invalid license key format. Expected format: ABL-1Y-XXXX-XXXX-XXXX-XXXX or ABL-LT-XXXX-XXXX-XXXX-XXXX.");
      }
      return activateLicenseKey(normalized);
    },
    onSuccess: (res) => {
      setErrorMsg("");
      setActivatedLicense(res.license);
      toast.success("License activated successfully!");
      void queryClient.invalidateQueries({ queryKey: ["access-status"] });
      onActivated?.(res.license);
    },
    onError: (err: Error) => {
      setErrorMsg(err.message);
      toast.error(err.message);
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMsg("");
    activateMutation.mutate();
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
    queryClient.clear();
    window.location.href = `${import.meta.env.BASE_URL.replace(/\/+$/, "")}/auth`;
  }

  const contact = contactQuery.data;
  const businessName = contact?.business_name || "ABL Solutions";

  const statusHeading =
    access.state === "license_revoked"
      ? "License Revoked"
      : access.state === "license_expired"
        ? "License Expired"
        : access.state === "trial_expired"
          ? "Your 30-Day Free Trial Has Ended"
          : "Activate Your License";

  const statusDescription =
    access.state === "license_revoked"
      ? `Your license has been revoked${access.license?.revoked_reason ? `: ${access.license.revoked_reason}` : ""}. All your records remain safely preserved.`
      : access.state === "license_expired"
        ? "Your One-Year license has expired. Enter a renewed license key to restore access. All your records remain safely preserved."
        : access.state === "trial_expired"
          ? "Thank you for trying ABL Boarding House Management System! Your data is safe and preserved. Enter your license key to unlock full access."
          : "Enter your One-Year or Lifetime license key issued by ABL Solutions.";

  const content = (
    <Card className={embedded ? "border-0 shadow-none" : "w-full max-w-xl shadow-xl"}>
      <CardHeader className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <LogoMark className="size-9" />
            <div>
              <CardTitle className="text-lg">{statusHeading}</CardTitle>
              <CardDescription className="text-xs">ABL Boarding House Management System</CardDescription>
            </div>
          </div>
          {!embedded && (
            <Badge variant={access.state === "trial_active" ? "default" : "destructive"} className="gap-1">
              <Lock className="size-3" />
              {access.state === "trial_active" ? "Trial Active" : "Access Locked"}
            </Badge>
          )}
        </div>
        <p className="text-sm text-muted-foreground">{statusDescription}</p>
      </CardHeader>

      <CardContent className="space-y-5">
        <div className="grid gap-2 rounded-lg border border-border bg-muted/40 p-3 text-xs sm:grid-cols-2">
          <div>
            <span className="text-muted-foreground">Boarding House</span>
            <p className="font-semibold">{access.organization_name || "—"}</p>
          </div>
          <div>
            <span className="text-muted-foreground">Registered Email</span>
            <p className="font-semibold">{access.owner_email || "—"}</p>
          </div>
          {access.trial_end_at && (
            <div>
              <span className="text-muted-foreground">Trial Ended</span>
              <p className="font-semibold">{formatManilaDateTimeLabel(access.trial_end_at)}</p>
            </div>
          )}
          {access.license && (
            <div>
              <span className="text-muted-foreground">Current License</span>
              <p className="font-semibold">
                {formatLicenseTypeLabel(access.license.license_type)} ·{" "}
                {formatLicenseExpiryLabel(access.license.license_type, access.license.expires_at)}
              </p>
            </div>
          )}
        </div>

        {activatedLicense ? (
          <div className="space-y-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm">
            <div className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="size-5" /> License Activated Successfully
            </div>
            <p className="text-xs text-muted-foreground">
              Type: <span className="font-semibold text-foreground">{formatLicenseTypeLabel(activatedLicense.license_type)}</span>
            </p>
            <p className="text-xs text-muted-foreground">
              Expiry:{" "}
              <span className="font-semibold text-foreground">
                {formatLicenseExpiryLabel(activatedLicense.license_type, activatedLicense.expires_at)}
              </span>
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="license-key-input">License Key</Label>
              <div className="relative">
                <KeyRound className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="license-key-input"
                  value={licenseKey}
                  onChange={(e) => setLicenseKey(e.target.value.toUpperCase())}
                  placeholder="ABL-1Y-XXXX-XXXX-XXXX-XXXX"
                  className="pl-9 font-mono tracking-wider"
                  autoComplete="off"
                />
              </div>
              {errorMsg && <p className="text-xs font-medium text-destructive">{errorMsg}</p>}
            </div>

            <Button type="submit" className="w-full" disabled={activateMutation.isPending}>
              {activateMutation.isPending ? "Validating License..." : "Activate License"}
            </Button>
          </form>
        )}

        <div className="space-y-2 rounded-lg border border-border/80 bg-background p-3.5 text-xs">
          <p className="font-semibold">Need a License Key? Contact {businessName}</p>
          <p className="text-muted-foreground">
            {contact?.support_instructions ||
              `Contact ${businessName} with your registered email and boarding house name to obtain a One-Year or Lifetime license key.`}
          </p>
          <div className="grid gap-1.5 pt-1 sm:grid-cols-2">
            {contact?.support_email && (
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <Mail className="size-3.5 text-primary" /> {contact.support_email}
              </div>
            )}
            {contact?.support_phone && (
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <Phone className="size-3.5 text-primary" /> {contact.support_phone}
              </div>
            )}
            {contact?.support_facebook && (
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <MessageSquare className="size-3.5 text-primary" /> {contact.support_facebook}
              </div>
            )}
            {contact?.support_website && (
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <Globe className="size-3.5 text-primary" /> {contact.support_website}
              </div>
            )}
          </div>
        </div>

        {!embedded && (
          <div className="flex justify-end">
            <Button variant="ghost" size="sm" onClick={handleSignOut}>
              <LogOut className="mr-1.5 size-4" /> Sign Out
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );

  if (embedded) return content;

  return (
    <div className="flex min-h-screen items-center justify-center bg-navy p-4 text-foreground">
      {content}
    </div>
  );
}
