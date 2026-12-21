import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  History,
  ShieldAlert,
  Trash2,
  Upload,
} from "lucide-react";
import { useState, type ChangeEvent } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import {
  RESET_CONFIRMATION_PHRASE,
  RESET_DATA_CATEGORIES,
  createDatabaseBackup,
  deleteAllRecords,
  formatManilaTimestamp,
  isResetConfirmationValid,
  restoreDatabaseFromBackup,
  validateBackupPayload,
  type BackupPayload,
  type BackupValidationResult,
} from "@/lib/maintenance";

export const Route = createFileRoute("/_app/maintenance")({
  head: () => ({ meta: [{ title: "Maintenance | ABL Boarding House" }] }),
  component: MaintenancePage,
});

interface SavedBackupEntry {
  id: string;
  fileName: string;
  createdAtManila: string;
  totalRecords: number;
  payload: BackupPayload;
}

function MaintenancePage() {
  const queryClient = useQueryClient();

  const [backups, setBackups] = useState<SavedBackupEntry[]>([]);
  const [freshBackupTaken, setFreshBackupTaken] = useState(false);

  const [uploadedFileName, setUploadedFileName] = useState("");
  const [validation, setValidation] = useState<BackupValidationResult | null>(null);
  const [parsedPayload, setParsedPayload] = useState<BackupPayload | null>(null);
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false);

  const [resetStep, setResetStep] = useState<0 | 1 | 2>(0);
  const [resetPhrase, setResetPhrase] = useState("");

  const activityQuery = useQuery({
    queryKey: ["maintenance-activity-logs"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("audit_logs")
        .select("id, user_id, action, new_data, created_at")
        .eq("entity_type", "maintenance")
        .order("created_at", { ascending: false })
        .limit(30);
      if (error) throw error;
      return data ?? [];
    },
  });

  function downloadBackupFile(entry: SavedBackupEntry) {
    const blob = new Blob([JSON.stringify(entry.payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = entry.fileName;
    a.click();
    URL.revokeObjectURL(url);
    void supabase.from("audit_logs").insert({
      action: "maintenance_backup_downloaded",
      entity_type: "maintenance",
      new_data: {
        affected_records: entry.totalRecords,
        status: "success",
        file_name: entry.fileName,
      },
    }).then(() => {
      void queryClient.invalidateQueries({ queryKey: ["maintenance-activity-logs"] });
    });
  }

  const createBackupMutation = useMutation({
    mutationFn: createDatabaseBackup,
    onSuccess: (payload) => {
      const totalRecords = Object.values(payload.metadata.recordCounts).reduce((a, b) => a + b, 0);
      const stamp = payload.metadata.createdAtIso.replace(/[:.]/g, "-").slice(0, 19);
      const entry: SavedBackupEntry = {
        id: crypto.randomUUID(),
        fileName: `abl-backup-${stamp}.json`,
        createdAtManila: payload.metadata.createdAtManila,
        totalRecords,
        payload,
      };
      setBackups((prev) => [entry, ...prev]);
      setFreshBackupTaken(true);
      toast.success(`Backup created (${totalRecords} records)`);
      void queryClient.invalidateQueries({ queryKey: ["maintenance-activity-logs"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadedFileName(file.name);
    try {
      const text = await file.text();
      const raw = JSON.parse(text) as unknown;
      const res = validateBackupPayload(raw);
      setValidation(res.validation);
      setParsedPayload(res.payload);
      if (!res.validation.valid) {
        toast.error("Backup file failed validation.");
      } else {
        toast.success("Backup file validated and ready for preview.");
      }
    } catch {
      setValidation({
        valid: false,
        errors: ["Malformed JSON file. Please upload a valid ABL backup JSON."],
        totalRecords: 0,
        tableCounts: [],
      });
      setParsedPayload(null);
      toast.error("Invalid JSON file.");
    }
  }

  const restoreMutation = useMutation({
    mutationFn: async () => {
      if (!parsedPayload) throw new Error("No valid backup file loaded.");
      if (!freshBackupTaken) throw new Error("Create a fresh backup of the current database before restoring.");
      return restoreDatabaseFromBackup(parsedPayload);
    },
    onSuccess: ({ restoredRecords }) => {
      toast.success(`Database restored (${restoredRecords} records processed).`);
      setRestoreConfirmOpen(false);
      setParsedPayload(null);
      setValidation(null);
      setUploadedFileName("");
      void queryClient.invalidateQueries();
    },
    onError: (err: Error) => {
      toast.error(err.message);
      void queryClient.invalidateQueries({ queryKey: ["maintenance-activity-logs"] });
    },
  });

  function closeReset() {
    setResetStep(0);
    setResetPhrase("");
  }

  function goToBackup() {
    closeReset();
    document.getElementById("backup-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const resetMutation = useMutation({
    mutationFn: () => deleteAllRecords(resetPhrase),
    onSuccess: ({ deletedRecords }) => {
      toast.success(`All records deleted (${deletedRecords} records). The system is ready for a fresh start.`);
      closeReset();
      setFreshBackupTaken(false);
      void queryClient.invalidateQueries();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <div className="space-y-6">
      {/* 1. Backup Database */}
      <Card id="backup-section" className="scroll-mt-24">
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Database className="size-5 text-primary" /> 1. Backup Database
            </CardTitle>
            <CardDescription>
              Export all boarding house tables with relationships, IDs, and Asia/Manila timestamps. Secrets are never included.
            </CardDescription>
          </div>
          <Button onClick={() => createBackupMutation.mutate()} disabled={createBackupMutation.isPending}>
            <Download className="mr-1.5 size-4" />
            {createBackupMutation.isPending ? "Creating Backup..." : "Create Backup"}
          </Button>
        </CardHeader>
        <CardContent>
          {backups.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No backups created in this session yet. Click <strong>Create Backup</strong> to generate a downloadable JSON snapshot.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>File Name</TableHead>
                    <TableHead>Created (Asia/Manila)</TableHead>
                    <TableHead>Total Records</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {backups.map((b) => (
                    <TableRow key={b.id}>
                      <TableCell className="font-mono text-xs">{b.fileName}</TableCell>
                      <TableCell className="text-xs">{b.createdAtManila}</TableCell>
                      <TableCell>{b.totalRecords}</TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="outline" onClick={() => downloadBackupFile(b)}>
                          <Download className="mr-1.5 size-3.5" /> Download JSON
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. Restore Database */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Upload className="size-5 text-primary" /> 2. Restore Database
          </CardTitle>
          <CardDescription>
            Upload a previously exported ABL backup JSON file, validate its structure, and restore records in dependency order.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Input type="file" accept=".json,application/json" onChange={handleFileUpload} className="max-w-sm" />
            {uploadedFileName && (
              <span className="text-xs text-muted-foreground font-mono">{uploadedFileName}</span>
            )}
          </div>

          {validation && (
            <div className="rounded-lg border border-border bg-muted/30 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold flex items-center gap-2">
                  {validation.valid ? (
                    <>
                      <CheckCircle2 className="size-4 text-emerald-600" /> Backup Validated
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="size-4 text-destructive" /> Validation Failed
                    </>
                  )}
                </span>
                <Badge variant={validation.valid ? "default" : "destructive"}>
                  {validation.totalRecords} records
                </Badge>
              </div>

              {validation.errors.length > 0 && (
                <ul className="list-disc pl-5 text-xs text-destructive space-y-1">
                  {validation.errors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              )}

              {validation.valid && parsedPayload && (
                <>
                  <p className="text-xs text-muted-foreground">
                    Backup Date: <strong>{parsedPayload.metadata.createdAtManila}</strong> · Schema:{" "}
                    <strong>{parsedPayload.metadata.schemaVersion}</strong>
                  </p>
                  <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4 text-xs">
                    {validation.tableCounts.map((tc) => (
                      <div key={tc.table} className="flex justify-between rounded border border-border bg-card px-2.5 py-1.5">
                        <span className="font-mono">{tc.table}</span>
                        <span className="font-bold">{tc.count}</span>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    <p className="text-xs text-amber-600">
                      {freshBackupTaken
                        ? "Fresh backup verified. Ready for confirmed restore."
                        : "Required: Create a fresh backup above before restoring."}
                    </p>
                    <Button
                      disabled={!freshBackupTaken || restoreMutation.isPending}
                      onClick={() => setRestoreConfirmOpen(true)}
                    >
                      Restore Backup
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3. Delete All Records */}
      <Card className="border-destructive/40">
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Trash2 className="size-5 text-destructive" /> 3. Delete All Records
            </CardTitle>
            <CardDescription>
              Completely reset all boarding house business data and start fresh while preserving the application and owner account.
            </CardDescription>
          </div>
          <Button variant="destructive" className="shrink-0" onClick={() => setResetStep(1)}>
            <Trash2 className="mr-1.5 size-4" /> Delete All Records
          </Button>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-3 rounded-lg border border-warning/50 bg-warning/10 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warning" />
              <div className="min-w-0 text-sm">
                <p className="font-semibold">Create a fresh backup first</p>
                <p className="text-muted-foreground">
                  Deleted records cannot be recovered without a valid backup. Your backup files are never deleted or restored automatically.
                </p>
              </div>
            </div>
            <Button variant="outline" className="shrink-0" onClick={goToBackup}>
              <Database className="mr-1.5 size-4" /> Go to Backup
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* 4. Maintenance Activity Log */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="size-4 text-primary" /> Maintenance Activity Log
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Action</TableHead>
                  <TableHead>Date & Time (Asia/Manila)</TableHead>
                  <TableHead>Affected Records</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(activityQuery.data ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">
                      No maintenance activity recorded yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  (activityQuery.data ?? []).map((log) => {
                    const data = (log.new_data ?? {}) as Record<string, unknown>;
                    const status = String(data["status"] ?? "success");
                    const affected = Number(data["affected_records"] ?? 0);
                    return (
                      <TableRow key={log.id}>
                        <TableCell className="font-mono text-xs">{log.action}</TableCell>
                        <TableCell className="text-xs">{formatManilaTimestamp(log.created_at)}</TableCell>
                        <TableCell>{affected}</TableCell>
                        <TableCell>
                          <Badge variant={status === "failed" ? "destructive" : "default"}>{status}</Badge>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Restore Confirmation Dialog */}
      <Dialog open={restoreConfirmOpen} onOpenChange={setRestoreConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm Database Restore</DialogTitle>
            <DialogDescription>
              This will upsert {validation?.totalRecords ?? 0} records from {uploadedFileName} in dependency order.
              A fresh backup has been created. Continue?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRestoreConfirmOpen(false)}>Cancel</Button>
            <Button onClick={() => restoreMutation.mutate()} disabled={restoreMutation.isPending}>
              {restoreMutation.isPending ? "Restoring..." : "Confirm Restore"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete All Records: step 1 (review) and step 2 (typed confirmation) */}
      <Dialog open={resetStep !== 0} onOpenChange={(open) => { if (!open && !resetMutation.isPending) closeReset(); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <ShieldAlert className="size-5" />
              {resetStep === 2 ? "Final Confirmation" : "Delete All Records?"}
            </DialogTitle>
            <DialogDescription>
              {resetStep === 2
                ? "This cannot be undone. Deleted records cannot be recovered without a valid backup."
                : "The following business data will be permanently deleted. Your owner account, login and the application itself are kept."}
            </DialogDescription>
          </DialogHeader>

          {resetStep === 1 && (
            <div className="space-y-3">
              <ul className="grid gap-1.5 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm sm:grid-cols-2">
                {RESET_DATA_CATEGORIES.map((c) => (
                  <li key={c} className="flex items-start gap-2">
                    <Trash2 className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                    <span>{c}</span>
                  </li>
                ))}
              </ul>
              <p className="rounded-lg border border-warning/50 bg-warning/10 p-3 text-xs">
                {freshBackupTaken
                  ? "A backup was created in this session. Make sure you downloaded the file before continuing."
                  : "No backup was created in this session. We strongly recommend creating and downloading a fresh backup first."}
              </p>
            </div>
          )}

          {resetStep === 2 && (
            <div className="space-y-2">
              <Label htmlFor="reset-phrase">
                Type <span className="font-mono font-bold">{RESET_CONFIRMATION_PHRASE}</span> to confirm
              </Label>
              <Input
                id="reset-phrase"
                value={resetPhrase}
                onChange={(e) => setResetPhrase(e.target.value)}
                autoComplete="off"
                placeholder={RESET_CONFIRMATION_PHRASE}
                disabled={resetMutation.isPending}
              />
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={closeReset} disabled={resetMutation.isPending}>Cancel</Button>
            {resetStep === 1 ? (
              <>
                <Button variant="outline" onClick={goToBackup}>
                  <Database className="mr-1.5 size-4" /> Create Backup First
                </Button>
                <Button variant="destructive" onClick={() => setResetStep(2)}>Continue</Button>
              </>
            ) : (
              <Button
                variant="destructive"
                disabled={!isResetConfirmationValid(resetPhrase) || resetMutation.isPending}
                onClick={() => resetMutation.mutate()}
              >
                {resetMutation.isPending ? "Deleting..." : "PERMANENTLY DELETE ALL RECORDS"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
