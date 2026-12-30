import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Archive, History, Pencil, Plus, TrendingUp } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatShortDate } from "@/lib/billing-dates";
import { formatPeso, manilaTodayIso } from "@/lib/format";
import {
  buildPricingHistory,
  DEFAULT_PRICING_UNITS,
  detectPricingConflict,
  formatCoverageMonth,
  isEffectivityRetroactiveToFinalizedBills,
  type PricingAdjustmentRecord,
  type StandardPricingType,
} from "@/lib/pricing-adjustments";
import {
  archivePricingAdjustment,
  fetchFinalizedBillEffectiveDates,
  fetchPricingAdjustments,
  savePricingAdjustment,
} from "@/lib/pricing-service";

const STANDARD_TYPES: StandardPricingType[] = [
  "Rental",
  "Electric",
  "Water",
  "Garbage Disposal",
];

export function PricingAdjustmentsCard() {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<PricingAdjustmentRecord | null>(null);
  const [typeChoice, setTypeChoice] = useState<string>("Rental");
  const [customType, setCustomType] = useState("");
  const [unit, setUnit] = useState("Per Month");
  const [amount, setAmount] = useState("0");
  const [effectivityDate, setEffectivityDate] = useState(manilaTodayIso);
  const [notes, setNotes] = useState("");
  const [retroConfirmed, setRetroConfirmed] = useState(false);

  const adjustmentsQuery = useQuery({
    queryKey: ["pricing-adjustments"],
    queryFn: fetchPricingAdjustments,
  });

  const finalizedDatesQuery = useQuery({
    queryKey: ["finalized-bill-effective-dates"],
    queryFn: fetchFinalizedBillEffectiveDates,
  });

  const adjustments = adjustmentsQuery.data ?? [];
  const finalizedDates = finalizedDatesQuery.data ?? [];
  const history = useMemo(() => buildPricingHistory(adjustments), [adjustments]);

  const effectiveType = typeChoice === "__custom__" ? customType.trim() : typeChoice;
  const conflict = useMemo(
    () =>
      effectiveType && effectivityDate
        ? detectPricingConflict(adjustments, {
            ...(editing ? { id: editing.id } : {}),
            pricing_type: effectiveType,
            effectivity_date: effectivityDate,
          })
        : null,
    [adjustments, editing, effectiveType, effectivityDate],
  );

  const isRetroactive = useMemo(
    () =>
      effectivityDate
        ? isEffectivityRetroactiveToFinalizedBills(effectivityDate, finalizedDates)
        : false,
    [effectivityDate, finalizedDates],
  );

  const saveMutation = useMutation({
    mutationFn: () =>
      savePricingAdjustment({
        ...(editing ? { id: editing.id } : {}),
        pricing_type: effectiveType,
        unit,
        amount: Number(amount),
        effectivity_date: effectivityDate,
        notes,
        allowRetroactiveConfirmation: retroConfirmed,
      }),
    onSuccess: () => {
      toast.success(editing ? "Pricing adjustment updated" : "Pricing adjustment saved");
      setDialogOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["pricing-adjustments"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => archivePricingAdjustment(id),
    onSuccess: () => {
      toast.success("Pricing adjustment archived");
      void queryClient.invalidateQueries({ queryKey: ["pricing-adjustments"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function openAdd() {
    setEditing(null);
    setTypeChoice("Rental");
    setCustomType("");
    setUnit(DEFAULT_PRICING_UNITS.Rental);
    setAmount("0");
    setEffectivityDate(manilaTodayIso());
    setNotes("");
    setRetroConfirmed(false);
    setDialogOpen(true);
  }

  function openEdit(adj: PricingAdjustmentRecord) {
    setEditing(adj);
    const isStd = STANDARD_TYPES.includes(adj.pricing_type as StandardPricingType);
    setTypeChoice(isStd ? adj.pricing_type : "__custom__");
    setCustomType(isStd ? "" : adj.pricing_type);
    setUnit(adj.unit);
    setAmount(String(adj.amount));
    setEffectivityDate(adj.effectivity_date);
    setNotes(adj.notes ?? "");
    setRetroConfirmed(false);
    setDialogOpen(true);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    saveMutation.mutate();
  }

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2">
            <TrendingUp className="size-5 text-primary" /> Dynamic Pricing Adjustments
          </CardTitle>
          <CardDescription>
            Schedule effective-date rate updates. Future adjustments apply only to eligible future billing periods; finalized bills never change.
          </CardDescription>
        </div>
        <Button type="button" size="sm" onClick={openAdd}>
          <Plus className="mr-1.5 size-4" /> Add Pricing Adjustment
        </Button>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue="adjustments" className="space-y-4">
          <TabsList>
            <TabsTrigger value="adjustments">
              Adjustments ({adjustments.length})
            </TabsTrigger>
            <TabsTrigger value="history">
              <History className="mr-1.5 size-3.5" /> Pricing History ({history.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="adjustments">
            {adjustmentsQuery.isLoading ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Loading pricing adjustments...</p>
            ) : adjustments.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border py-8 text-center text-sm text-muted-foreground">
                No pricing adjustments recorded yet. Add your base effective rates (Rental, Electric, Water, Garbage Disposal).
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border">
                <Table className="text-xs sm:text-sm">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Effectivity Date</TableHead>
                      <TableHead>Pricing Type</TableHead>
                      <TableHead>Unit</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead>Coverage Month</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {adjustments.map((adj) => (
                      <TableRow key={adj.id}>
                        <TableCell className="whitespace-nowrap">{formatShortDate(adj.effectivity_date)}</TableCell>
                        <TableCell className="font-semibold">{adj.pricing_type}</TableCell>
                        <TableCell>{adj.unit}</TableCell>
                        <TableCell className="text-right font-semibold">{formatPeso(Number(adj.amount))}</TableCell>
                        <TableCell>{adj.coverage_month || formatCoverageMonth(adj.effectivity_date)}</TableCell>
                        <TableCell>
                          <Badge variant={adj.status === "active" ? "default" : "secondary"}>
                            {adj.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex gap-1">
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              onClick={() => openEdit(adj)}
                              title="Edit adjustment"
                            >
                              <Pencil className="size-4" />
                            </Button>
                            {adj.status === "active" && (
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                onClick={() => archiveMutation.mutate(adj.id)}
                                title="Archive adjustment"
                              >
                                <Archive className="size-4 text-muted-foreground" />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>

          <TabsContent value="history">
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table className="text-xs sm:text-sm">
                <TableHeader>
                  <TableRow>
                    <TableHead>Pricing Type</TableHead>
                    <TableHead className="text-right">Previous Rate</TableHead>
                    <TableHead className="text-right">New Rate</TableHead>
                    <TableHead>Effectivity Date</TableHead>
                    <TableHead>Coverage Month</TableHead>
                    <TableHead>Unit</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {history.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="py-6 text-center text-muted-foreground">
                        No pricing history yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    history.map((h) => (
                      <TableRow key={h.id}>
                        <TableCell className="font-semibold">{h.pricingType}</TableCell>
                        <TableCell className="text-right text-muted-foreground">
                          {h.previousRate !== null ? formatPeso(h.previousRate) : "—"}
                        </TableCell>
                        <TableCell className="text-right font-semibold">{formatPeso(h.newRate)}</TableCell>
                        <TableCell>{formatShortDate(h.effectivityDate)}</TableCell>
                        <TableCell>{h.coverageMonth}</TableCell>
                        <TableCell>{h.unit}</TableCell>
                        <TableCell>
                          <Badge variant={h.status === "active" ? "default" : "secondary"}>{h.status}</Badge>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </TabsContent>
        </Tabs>

        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>
                {editing ? "Edit Pricing Adjustment" : "Add Pricing Adjustment"}
              </DialogTitle>
              <DialogDescription>
                Rates apply automatically to billing periods whose coverage starts on or after the Effectivity Date.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <Label>Pricing Type *</Label>
                <Select
                  value={typeChoice}
                  onValueChange={(v) => {
                    setTypeChoice(v);
                    if (v !== "__custom__") {
                      setUnit(DEFAULT_PRICING_UNITS[v as StandardPricingType] ?? "Per Month");
                    }
                  }}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {STANDARD_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>{t}</SelectItem>
                    ))}
                    <SelectItem value="__custom__">Custom Pricing Type...</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {typeChoice === "__custom__" && (
                <div className="space-y-1.5">
                  <Label htmlFor="pa-custom-type">Custom Pricing Type Name *</Label>
                  <Input
                    id="pa-custom-type"
                    value={customType}
                    onChange={(e) => setCustomType(e.target.value)}
                    placeholder="e.g. Parking, Wi-Fi"
                    required
                  />
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="pa-unit">Unit *</Label>
                  <Input
                    id="pa-unit"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    placeholder="Per Month / Per kWh / Per Head"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pa-amount">Amount (₱) *</Label>
                  <Input
                    id="pa-amount"
                    type="number"
                    step="0.01"
                    min="0"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="pa-eff">Effectivity Date *</Label>
                  <Input
                    id="pa-eff"
                    type="date"
                    value={effectivityDate}
                    onChange={(e) => {
                      setEffectivityDate(e.target.value);
                      setRetroConfirmed(false);
                    }}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Coverage Month</Label>
                  <Input value={formatCoverageMonth(effectivityDate)} disabled />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pa-notes">Notes (optional)</Label>
                <Input id="pa-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
              </div>

              {conflict && (
                <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
                  Conflict: an active <strong>{conflict.pricing_type}</strong> adjustment already exists for{" "}
                  {formatShortDate(conflict.effectivity_date)}. Edit that entry instead.
                </div>
              )}

              {isRetroactive && !conflict && (
                <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                    <p>
                      <strong>Retroactive Effectivity Warning:</strong> This date is on or before existing finalized billing periods. Previously finalized, paid, or partially paid bills will <strong>not</strong> be altered.
                    </p>
                  </div>
                  <label className="flex items-center gap-2 font-medium cursor-pointer">
                    <Checkbox
                      checked={retroConfirmed}
                      onCheckedChange={(v) => setRetroConfirmed(Boolean(v))}
                    />
                    I understand finalized bills remain unchanged.
                  </label>
                </div>
              )}

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={
                    saveMutation.isPending ||
                    Boolean(conflict) ||
                    (isRetroactive && !retroConfirmed)
                  }
                >
                  {saveMutation.isPending ? "Saving..." : "Save Adjustment"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
