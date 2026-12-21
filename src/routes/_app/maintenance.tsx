import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  History,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { useState, type ChangeEvent } from "react";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import {
  createDatabaseBackup,
  deleteSelectedEmptyRecords,
  formatManilaTimestamp,
  restoreDatabaseFromBackup,
  scanEmptyRecords,
  validateBackupPayload,
  type BackupPayload,
  type BackupValidationResult,
  type EmptyRecordCandidate,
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

  const [scanResults, setScanResults] = useState<EmptyRecordCandidate[] | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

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

  const scanMutation = useMutation({
    mutationFn: scanEmptyRecords,
    onSuccess: (results) => {
      setScanResults(results);
      setSelectedIds(new Set(results.filter((r) => r.eligible).map((r) => `${r.table}::${r.id}`)));
      void queryClient.invalidateQueries({ queryKey: ["maintenance-activity-logs"] });
      if (results.length === 0) {
        toast.success("No empty records found. Your database is clean.");
      } else {
        toast.info(`Found ${results.length} empty record candidate(s).`);
      }
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const selected = (scanResults ?? []).filter((r) => selectedIds.has(`${r.table}::${r.id}`));
      return deleteSelectedEmptyRecords(selected);
    },
    onSuccess: ({ deletedCount }) => {
      toast.success(`Deleted ${deletedCount} empty record(s).`);
      setDeleteConfirmOpen(false);
      setScanResults(null);
      setSelectedIds(new Set());
      void queryClient.invalidateQueries();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function toggleCandidate(key: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <div className="space-y-6">
      {/* 1. Backup Database */}
      <Card>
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

      {/* 3. Delete Empty Records */}
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Trash2 className="size-5 text-destructive" /> 3. Delete Empty Records
            </CardTitle>
            <CardDescription>
              Safely scan for blank draft or unused records with zero related history. Active renters, invoices, payments, and receipts are never eligible.
            </CardDescription>
          </div>
          <Button variant="outline" onClick={() => scanMutation.mutate()} disabled={scanMutation.isPending}>
            <Search className="mr-1.5 size-4" />
            {scanMutation.isPending ? "Scanning..." : "Scan Empty Records"}
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {scanResults !== null && scanResults.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-8 text-center text-sm font-medium text-emerald-600">
              No empty records found. Your database is clean.
            </div>
          ) : scanResults && scanResults.length > 0 ? (
            <>
              <div className="overflow-x-auto rounded-lg border border-border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10"></TableHead>
                      <TableHead>Table</TableHead>
                      <TableHead>Record ID / Label</TableHead>
                      <TableHead>Reason</TableHead>
                      <TableHead>Related</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {scanResults.map((c) => {
                      const key = `${c.table}::${c.id}`;
                      return (
                        <TableRow key={key}>
                          <TableCell>
                            <Checkbox
                              checked={selectedIds.has(key)}
                              disabled={!c.eligible}
                              onCheckedChange={() => toggleCandidate(key)}
                            />
                          </TableCell>
                          <TableCell className="font-mono text-xs">{c.table}</TableCell>
                          <TableCell className="text-xs font-medium">{c.label}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{c.reason}</TableCell>
                          <TableCell>{c.relatedCount}</TableCell>
                          <TableCell>
                            <Badge variant={c.eligible ? "default" : "secondary"}>
                              {c.eligible ? "Eligible" : "Protected"}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
              <div className="flex items-center justify-between">
                <p className="text-xs text-muted-foreground">
                  Selected: <strong>{selectedIds.size}</strong> eligible record(s)
                </p>
                <Button
                  variant="destructive"
                  disabled={selectedIds.size === 0 || deleteMutation.isPending}
                  onClick={() => setDeleteConfirmOpen(true)}
                >
                  Delete Selected ({selectedIds.size})
                </Button>
              </div>
            </>
          ) : null}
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

      {/* Delete Empty Records Confirmation Dialog */}
      <Dialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm Empty Record Deletion</DialogTitle>
            <DialogDescription>
              You are about to permanently delete {selectedIds.size} empty record(s) with zero related business history.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteConfirmOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={() => deleteMutation.mutate()} disabled={deleteMutation.isPending}>
              {deleteMutation.isPending ? "Deleting..." : "Confirm Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
