import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Archive, Calendar, Eye, LogOut, Pencil, Plus, Search, UserCheck } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { z } from "zod";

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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { fieldErrors } from "@/lib/auth";
import {
  formatShortDate,
  getBillingAnniversaries,
  getBillingDueDay,
  getNextDueDate,
  isValidIsoDate,
} from "@/lib/billing-dates";
import { reconcileRenterBillingOnMoveInChange } from "@/lib/billing-reconciliation";
import type { InternetBillingType, WaterBillingMode } from "@/lib/billing-engine";
import { formatPeso } from "@/lib/format";
import {
  DEFAULT_RENTER_PREFS,
  fetchAllRenterPrefs,
  saveRenterPrefs,
  type RenterDisplayStatus,
} from "@/lib/renter-prefs";

export const Route = createFileRoute("/_app/renters")({
  head: () => ({ meta: [{ title: "Renters | ABL Boarding House" }] }),
  component: RentersPage,
});

interface AssignmentRow {
  id: string;
  room_id: string;
  start_date: string;
  end_date: string | null;
  status: string;
  monthly_rent: number;
  deposit_amount: number;
  starting_meter_kwh?: number;
  advance_payment_amount?: number;
  advance_payment_date?: string | null;
  security_deposit_date?: string | null;
  rooms: { room_number: string } | null;
}

interface RenterRow {
  id: string;
  full_name: string;
  mobile: string;
  email: string;
  home_address: string;
  id_type: string;
  id_number: string;
  emergency_contact_name: string;
  emergency_contact_mobile: string;
  status: string;
  notes: string;
  created_at: string;
  room_assignments: AssignmentRow[];
}

interface RoomOption {
  id: string;
  room_number: string;
  monthly_rent: number;
  max_occupants: number;
  status: string;
  room_assignments: Array<{ id: string; status: string }>;
}

const renterSchema = z.object({
  full_name: z.string().trim().min(2, "Enter the renter's full name").max(120),
  mobile: z.string().trim().max(30),
  email: z.union([z.literal(""), z.email("Enter a valid email")]),
  home_address: z.string().trim().max(300),
  emergency_contact_name: z.string().trim().max(120),
  emergency_contact_mobile: z.string().trim().max(30),
  notes: z.string().trim().max(1000),
});

function formatRenterCode(id: string) {
  return `RNT-${id.slice(0, 6).toUpperCase()}`;
}

function todayManila() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
}

function statusBadgeLabel(dbStatus: string, displayStatus?: RenterDisplayStatus) {
  if (dbStatus === "active") return { label: "Active", variant: "default" as const };
  if (displayStatus === "moved_out") return { label: "Moved Out", variant: "secondary" as const };
  return { label: "Archived", variant: "secondary" as const };
}

function RentersPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "active" | "moved_out" | "inactive" | "assigned" | "unassigned">("all");

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<RenterRow | null>(null);
  const [viewing, setViewing] = useState<RenterRow | null>(null);
  const [assigningRenter, setAssigningRenter] = useState<RenterRow | null>(null);

  const [fullName, setFullName] = useState("");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [homeAddress, setHomeAddress] = useState("");
  const [emergencyName, setEmergencyName] = useState("");
  const [emergencyMobile, setEmergencyMobile] = useState("");
  const [notes, setNotes] = useState("");
  const [displayStatus, setDisplayStatus] = useState<RenterDisplayStatus>("active");
  const [numberOfOccupants, setNumberOfOccupants] = useState("1");
  const [internetFee, setInternetFee] = useState("0");
  const [internetBillingType, setInternetBillingType] = useState<InternetBillingType>("included");
  const [formRoomId, setFormRoomId] = useState("");
  const [formMoveInDate, setFormMoveInDate] = useState(todayManila);
  const [initialBalance, setInitialBalance] = useState("0");
  const [editMonthlyRent, setEditMonthlyRent] = useState("0");
  const [editDeposit, setEditDeposit] = useState("0");
  const [editStartingMeter, setEditStartingMeter] = useState("0");
  const [editAdvancePayment, setEditAdvancePayment] = useState("0");
  const [editAdvanceDate, setEditAdvanceDate] = useState("");
  const [editDepositDate, setEditDepositDate] = useState("");
  const [waterModeOverride, setWaterModeOverride] = useState<"default" | WaterBillingMode>("default");
  const [waterRateOverride, setWaterRateOverride] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Move-in form state
  const [assignRoomId, setAssignRoomId] = useState("");
  const [moveInDate, setMoveInDate] = useState(todayManila);
  const [assignRent, setAssignRent] = useState("0");
  const [depositAmount, setDepositAmount] = useState("0");

  const rentersQuery = useQuery({
    queryKey: ["renters-list"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("renters")
        .select(
          "id, full_name, mobile, email, home_address, id_type, id_number, emergency_contact_name, emergency_contact_mobile, status, notes, created_at, room_assignments(id, room_id, start_date, end_date, status, monthly_rent, deposit_amount, starting_meter_kwh, advance_payment_amount, advance_payment_date, security_deposit_date, rooms(room_number))",
        )
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as RenterRow[];
    },
  });

  const prefsQuery = useQuery({
    queryKey: ["renter-billing-prefs"],
    queryFn: fetchAllRenterPrefs,
  });

  const roomsQuery = useQuery({
    queryKey: ["renter-room-options"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("rooms")
        .select("id, room_number, monthly_rent, max_occupants, status, room_assignments(id, status)")
        .order("room_number", { ascending: true });
      if (error) throw error;
      return (data ?? []) as unknown as RoomOption[];
    },
  });

  const prefsMap = prefsQuery.data ?? {};

  const saveRenterMutation = useMutation({
    mutationFn: async () => {
      const parsed = renterSchema.safeParse({
        full_name: fullName,
        mobile,
        email,
        home_address: homeAddress,
        emergency_contact_name: emergencyName,
        emergency_contact_mobile: emergencyMobile,
        notes,
      });
      if (!parsed.success) {
        setErrors(fieldErrors(parsed.error));
        throw new Error("Please fix the highlighted fields.");
      }

      const occupants = Math.max(1, Math.floor(Number(numberOfOccupants) || 1));
      const netFee = Math.max(0, Number(internetFee) || 0);
      const initBal = Math.max(0, Number(initialBalance) || 0);
      const dbStatus = displayStatus === "active" ? "active" : "inactive";

      if (formRoomId && !isValidIsoDate(formMoveInDate)) {
        throw new Error("Enter a valid move-in date.");
      }
      const agreedRent = Math.max(0, Number(editMonthlyRent) || 0);
      const agreedDeposit = Math.max(0, Number(editDeposit) || 0);
      const agreedStartMeter = Math.max(0, Number(editStartingMeter) || 0);
      const agreedAdvance = Math.max(0, Number(editAdvancePayment) || 0);
      const selectedRoomObj = (roomsQuery.data ?? []).find((rm) => rm.id === formRoomId);

      setErrors({});
      let renterId = editing?.id ?? "";

      if (editing) {
        const { error } = await supabase
          .from("renters")
          .update({ ...parsed.data, status: dbStatus })
          .eq("id", editing.id);
        if (error) throw error;

        const activeAssign = editing.room_assignments.find((a) => a.status === "active");
        if (displayStatus !== "active") {
          if (activeAssign) {
            const { error: endErr } = await supabase
              .from("room_assignments")
              .update({ status: "ended", end_date: todayManila() })
              .eq("id", activeAssign.id);
            if (endErr) throw endErr;
          }
        } else if (formRoomId) {
          if (activeAssign && activeAssign.room_id === formRoomId) {
            const oldMoveInDate = activeAssign.start_date;
            const { error: updErr } = await supabase
              .from("room_assignments")
              .update({
                start_date: formMoveInDate,
                monthly_rent: agreedRent,
                deposit_amount: agreedDeposit,
                starting_meter_kwh: agreedStartMeter,
                advance_payment_amount: agreedAdvance,
                advance_payment_date: editAdvanceDate || null,
                security_deposit_date: editDepositDate || null,
              } as Record<string, unknown> as never)
              .eq("id", activeAssign.id);
            if (updErr) throw updErr;

            if (oldMoveInDate !== formMoveInDate) {
              await reconcileRenterBillingOnMoveInChange({
                renterId: editing.id,
                oldMoveInDate,
                newMoveInDate: formMoveInDate,
                today: todayManila(),
              });
            }
          } else {
            if (activeAssign) {
              const { error: endErr } = await supabase
                .from("room_assignments")
                .update({ status: "ended", end_date: todayManila() })
                .eq("id", activeAssign.id);
              if (endErr) throw endErr;
            }
            const { error: insAssignErr } = await supabase.from("room_assignments").insert({
              renter_id: editing.id,
              room_id: formRoomId,
              start_date: formMoveInDate,
              monthly_rent: agreedRent,
              deposit_amount: agreedDeposit,
              starting_meter_kwh: agreedStartMeter,
              advance_payment_amount: agreedAdvance,
              advance_payment_date: editAdvanceDate || null,
              security_deposit_date: editDepositDate || null,
              status: "active",
            } as Record<string, unknown> as never);
            if (insAssignErr) throw insAssignErr;
          }

          if (selectedRoomObj && Number(selectedRoomObj.monthly_rent) !== agreedRent) {
            await supabase.from("audit_logs").insert({
              action: "override_renter_rent",
              entity_type: "room_assignments",
              entity_id: editing.id,
              old_data: { room_default_rent: selectedRoomObj.monthly_rent },
              new_data: { agreed_monthly_rent: agreedRent, room_id: formRoomId },
            });
          }
        }
      } else {
        const { data: inserted, error } = await supabase
          .from("renters")
          .insert({ ...parsed.data, status: dbStatus })
          .select("id")
          .single();
        if (error) throw error;
        renterId = inserted.id;

        if (displayStatus === "active" && formRoomId) {
          const { error: insAssignErr } = await supabase.from("room_assignments").insert({
            renter_id: renterId,
            room_id: formRoomId,
            start_date: formMoveInDate,
            monthly_rent: agreedRent,
            deposit_amount: agreedDeposit,
            starting_meter_kwh: agreedStartMeter,
            advance_payment_amount: agreedAdvance,
            advance_payment_date: editAdvanceDate || null,
            security_deposit_date: editDepositDate || null,
            status: "active",
          } as Record<string, unknown> as never);
          if (insAssignErr) throw insAssignErr;

          if (selectedRoomObj && Number(selectedRoomObj.monthly_rent) !== agreedRent) {
            await supabase.from("audit_logs").insert({
              action: "override_renter_rent",
              entity_type: "room_assignments",
              entity_id: renterId,
              old_data: { room_default_rent: selectedRoomObj.monthly_rent },
              new_data: { agreed_monthly_rent: agreedRent, room_id: formRoomId },
            });
          }
        }
      }

      const derivedDueDay = formRoomId && isValidIsoDate(formMoveInDate) ? getBillingDueDay(formMoveInDate) : null;
      await saveRenterPrefs(renterId, {
        internetFee: netFee,
        internetBillingType,
        numberOfOccupants: occupants,
        billingDueDay: derivedDueDay,
        initialBalance: initBal,
        displayStatus,
        waterModeOverride: waterModeOverride === "default" ? null : waterModeOverride,
        waterRateOverride: waterRateOverride.trim() ? Math.max(0, Number(waterRateOverride) || 0) : null,
      });
    },
    onSuccess: () => {
      toast.success(editing ? "Renter updated (historical bills preserved)" : "Renter added");
      setFormOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["renters-list"] });
      void queryClient.invalidateQueries({ queryKey: ["renter-billing-prefs"] });
      void queryClient.invalidateQueries({ queryKey: ["active-assignments-for-billing"] });
      void queryClient.invalidateQueries({ queryKey: ["billing-records"] });
      void queryClient.invalidateQueries({ queryKey: ["all-bills-for-payments"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-bills"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-active-assignments"] });
      void queryClient.invalidateQueries({ queryKey: ["rooms-list"] });
    },
    onError: (err: Error) => {
      if (err.message !== "Please fix the highlighted fields.") toast.error(err.message);
    },
  });

  const assignMutation = useMutation({
    mutationFn: async () => {
      if (!assigningRenter || !assignRoomId) throw new Error("Select a room.");
      if (!isValidIsoDate(moveInDate)) throw new Error("Enter a valid move-in date.");
      const rent = Number(assignRent);
      const deposit = Number(depositAmount);
      if (Number.isNaN(rent) || rent < 0) throw new Error("Monthly rent cannot be negative.");
      if (Number.isNaN(deposit) || deposit < 0) throw new Error("Security deposit cannot be negative.");

      const { error } = await supabase.from("room_assignments").insert({
        renter_id: assigningRenter.id,
        room_id: assignRoomId,
        start_date: moveInDate,
        monthly_rent: rent,
        deposit_amount: deposit,
        status: "active",
      });
      if (error) throw error;
      if (assigningRenter.status !== "active") {
        await supabase.from("renters").update({ status: "active" }).eq("id", assigningRenter.id);
      }

      const existingPrefs = prefsMap[assigningRenter.id] ?? DEFAULT_RENTER_PREFS;
      await saveRenterPrefs(assigningRenter.id, {
        ...existingPrefs,
        displayStatus: "active",
        billingDueDay: existingPrefs.billingDueDay ?? getBillingDueDay(moveInDate),
      });
    },
    onSuccess: () => {
      toast.success("Room assigned and room status updated");
      setAssigningRenter(null);
      void queryClient.invalidateQueries({ queryKey: ["renters-list"] });
      void queryClient.invalidateQueries({ queryKey: ["renter-billing-prefs"] });
      void queryClient.invalidateQueries({ queryKey: ["rooms-list"] });
      void queryClient.invalidateQueries({ queryKey: ["renter-room-options"] });
      void queryClient.invalidateQueries({ queryKey: ["active-assignments-for-billing"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const moveOutMutation = useMutation({
    mutationFn: async (renter: RenterRow) => {
      const activeAssign = renter.room_assignments.find((a) => a.status === "active");
      if (activeAssign) {
        const { error } = await supabase
          .from("room_assignments")
          .update({ status: "ended", end_date: todayManila() })
          .eq("id", activeAssign.id);
        if (error) throw error;
      }
      await supabase.from("renters").update({ status: "inactive" }).eq("id", renter.id);
      const existingPrefs = prefsMap[renter.id] ?? DEFAULT_RENTER_PREFS;
      await saveRenterPrefs(renter.id, { ...existingPrefs, displayStatus: "moved_out" });
    },
    onSuccess: () => {
      toast.success("Renter moved out and room status updated");
      void queryClient.invalidateQueries({ queryKey: ["renters-list"] });
      void queryClient.invalidateQueries({ queryKey: ["renter-billing-prefs"] });
      void queryClient.invalidateQueries({ queryKey: ["rooms-list"] });
      void queryClient.invalidateQueries({ queryKey: ["renter-room-options"] });
      void queryClient.invalidateQueries({ queryKey: ["active-assignments-for-billing"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const archiveMutation = useMutation({
    mutationFn: async (renter: RenterRow) => {
      const activeAssign = renter.room_assignments.find((a) => a.status === "active");
      if (activeAssign) {
        const { error: endErr } = await supabase
          .from("room_assignments")
          .update({ status: "ended", end_date: todayManila() })
          .eq("id", activeAssign.id);
        if (endErr) throw endErr;
      }
      const nextDbStatus = renter.status === "active" ? "inactive" : "active";
      const { error } = await supabase.from("renters").update({ status: nextDbStatus }).eq("id", renter.id);
      if (error) throw error;
      const existingPrefs = prefsMap[renter.id] ?? DEFAULT_RENTER_PREFS;
      await saveRenterPrefs(renter.id, {
        ...existingPrefs,
        displayStatus: nextDbStatus === "active" ? "active" : "archived",
      });
    },
    onSuccess: () => {
      toast.success("Renter status updated");
      void queryClient.invalidateQueries({ queryKey: ["renters-list"] });
      void queryClient.invalidateQueries({ queryKey: ["renter-billing-prefs"] });
      void queryClient.invalidateQueries({ queryKey: ["rooms-list"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function openAdd() {
    setEditing(null);
    setFullName("");
    setMobile("");
    setEmail("");
    setHomeAddress("");
    setEmergencyName("");
    setEmergencyMobile("");
    setNotes("");
    setDisplayStatus("active");
    setNumberOfOccupants("1");
    setInternetFee("0");
    setInternetBillingType("included");
    setFormRoomId("");
    setFormMoveInDate(todayManila());
    setInitialBalance("0");
    setEditMonthlyRent("0");
    setEditDeposit("0");
    setEditStartingMeter("0");
    setEditAdvancePayment("0");
    setEditAdvanceDate("");
    setEditDepositDate("");
    setWaterModeOverride("default");
    setWaterRateOverride("");
    setErrors({});
    setFormOpen(true);
  }

  function openEdit(r: RenterRow) {
    const p = prefsMap[r.id] ?? DEFAULT_RENTER_PREFS;
    const active = r.room_assignments.find((a) => a.status === "active");
    setEditing(r);
    setFullName(r.full_name);
    setMobile(r.mobile);
    setEmail(r.email);
    setHomeAddress(r.home_address);
    setEmergencyName(r.emergency_contact_name);
    setEmergencyMobile(r.emergency_contact_mobile);
    setNotes(r.notes);
    setDisplayStatus(r.status === "active" ? "active" : p.displayStatus === "moved_out" ? "moved_out" : "archived");
    setNumberOfOccupants(String(p.numberOfOccupants));
    setInternetFee(String(p.internetFee));
    setInternetBillingType(p.internetBillingType);
    setFormRoomId(active?.room_id ?? "");
    setFormMoveInDate(active?.start_date ?? todayManila());
    setInitialBalance(String(p.initialBalance));
    setEditMonthlyRent(active ? String(active.monthly_rent) : "0");
    setEditDeposit(active ? String(active.deposit_amount) : "0");
    setEditStartingMeter(active ? String(active.starting_meter_kwh ?? 0) : "0");
    setEditAdvancePayment(active ? String(active.advance_payment_amount ?? 0) : "0");
    setEditAdvanceDate(active?.advance_payment_date ?? "");
    setEditDepositDate(active?.security_deposit_date ?? "");
    setWaterModeOverride(p.waterModeOverride ?? "default");
    setWaterRateOverride(p.waterRateOverride !== null ? String(p.waterRateOverride) : "");
    setErrors({});
    setFormOpen(true);
  }

  function openAssign(r: RenterRow) {
    setAssigningRenter(r);
    setAssignRoomId("");
    setMoveInDate(todayManila());
    setAssignRent("0");
    setDepositAmount("0");
  }

  const availableRooms = useMemo(() => {
    return (roomsQuery.data ?? []).filter((room) => {
      if (room.status === "maintenance") return false;
      const activeCount = room.room_assignments.filter((a) => a.status === "active").length;
      return activeCount < room.max_occupants;
    });
  }, [roomsQuery.data]);

  const eligibleFormRooms = useMemo(() => {
    const currentRoomId = editing?.room_assignments.find((a) => a.status === "active")?.room_id;
    return (roomsQuery.data ?? []).filter((room) => {
      if (room.id === currentRoomId) return true;
      if (room.status === "maintenance") return false;
      const activeCount = room.room_assignments.filter((a) => a.status === "active").length;
      return activeCount < room.max_occupants;
    });
  }, [roomsQuery.data, editing]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rentersQuery.data ?? []).filter((r) => {
      const activeAssign = r.room_assignments.find((a) => a.status === "active");
      const p = prefsMap[r.id];
      if (filter === "active" && r.status !== "active") return false;
      if (filter === "moved_out" && (r.status === "active" || p?.displayStatus !== "moved_out")) return false;
      if (filter === "inactive" && (r.status === "active" || p?.displayStatus === "moved_out")) return false;
      if (filter === "assigned" && !activeAssign) return false;
      if (filter === "unassigned" && activeAssign) return false;
      if (!q) return true;
      return (
        r.full_name.toLowerCase().includes(q) ||
        formatRenterCode(r.id).toLowerCase().includes(q) ||
        r.mobile.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        (activeAssign?.rooms?.room_number ?? "").toLowerCase().includes(q)
      );
    });
  }, [rentersQuery.data, prefsMap, search, filter]);

  function handleSaveSubmit(e: FormEvent) {
    e.preventDefault();
    saveRenterMutation.mutate();
  }

  function handleAssignSubmit(e: FormEvent) {
    e.preventDefault();
    assignMutation.mutate();
  }

  const editingActiveAssign = editing?.room_assignments.find((a) => a.status === "active");

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Renter Management</CardTitle>
            <CardDescription>
              Manage renter profiles, room rates, internet fees, occupants, and billing anniversaries.
            </CardDescription>
          </div>
          <Button onClick={openAdd}>
            <Plus className="mr-1.5 size-4" /> Add Renter
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-56 flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search renter ID, name, room..." className="pl-9" />
            </div>
            <Select value={filter} onValueChange={(v) => setFilter(v as typeof filter)}>
              <SelectTrigger className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Renters</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="moved_out">Moved Out</SelectItem>
                <SelectItem value="inactive">Archived</SelectItem>
                <SelectItem value="assigned">With Room</SelectItem>
                <SelectItem value="unassigned">Unassigned</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {rentersQuery.isLoading ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Loading renters...</p>
          ) : filtered.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-10 text-center">
              <p className="text-sm font-medium text-muted-foreground">No renters found.</p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Renter ID</TableHead>
                    <TableHead>Full Name</TableHead>
                    <TableHead>Contact</TableHead>
                    <TableHead>Assigned Room</TableHead>
                    <TableHead>Move-in Date</TableHead>
                    <TableHead>Monthly Rent</TableHead>
                    <TableHead>Internet</TableHead>
                    <TableHead>Due Day</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((r) => {
                    const active = r.room_assignments.find((a) => a.status === "active");
                    const prefs = prefsMap[r.id] ?? DEFAULT_RENTER_PREFS;
                    const dueDay = prefs.billingDueDay ?? (active ? getBillingDueDay(active.start_date) : null);
                    const badge = statusBadgeLabel(r.status, prefs.displayStatus);
                    return (
                      <TableRow key={r.id}>
                        <TableCell className="font-mono text-xs">{formatRenterCode(r.id)}</TableCell>
                        <TableCell className="font-semibold">
                          <div>{r.full_name}</div>
                          <div className="text-[11px] font-normal text-muted-foreground">
                            {prefs.numberOfOccupants} occupant{prefs.numberOfOccupants > 1 ? "s" : ""}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{r.mobile || r.email || "—"}</TableCell>
                        <TableCell>{active?.rooms ? `Room ${active.rooms.room_number}` : "Unassigned"}</TableCell>
                        <TableCell>{active ? formatShortDate(active.start_date) : "—"}</TableCell>
                        <TableCell>{active ? formatPeso(Number(active.monthly_rent)) : "—"}</TableCell>
                        <TableCell className="text-xs">
                          {prefs.internetBillingType === "separate"
                            ? `${formatPeso(prefs.internetFee)} (Separate)`
                            : prefs.internetFee > 0
                              ? `${formatPeso(prefs.internetFee)} (Included)`
                              : "Included"}
                        </TableCell>
                        <TableCell className="text-xs">{dueDay ? `Every ${dueDay}` : "—"}</TableCell>
                        <TableCell>
                          <Badge variant={badge.variant}>{badge.label}</Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button size="icon" variant="ghost" onClick={() => setViewing(r)} title="View details">
                              <Eye className="size-4" />
                            </Button>
                            <Button size="icon" variant="ghost" onClick={() => openEdit(r)} title="Edit renter">
                              <Pencil className="size-4" />
                            </Button>
                            {active ? (
                              <Button
                                size="icon"
                                variant="ghost"
                                onClick={() => moveOutMutation.mutate(r)}
                                title="Move out"
                              >
                                <LogOut className="size-4 text-amber-600" />
                              </Button>
                            ) : (
                              <Button size="icon" variant="ghost" onClick={() => openAssign(r)} title="Move in / Assign room">
                                <UserCheck className="size-4 text-emerald-600" />
                              </Button>
                            )}
                            <Button size="icon" variant="ghost" onClick={() => archiveMutation.mutate(r)} title="Archive / Restore">
                              <Archive className="size-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add / Edit Renter Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.full_name}` : "Add New Renter"}</DialogTitle>
            <DialogDescription>Renter ID is automatically generated upon creation. Historical bills are preserved when rates change.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveSubmit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="r-name">Full Name *</Label>
                <Input id="r-name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
                {errors["full_name"] && <p className="text-xs text-destructive">{errors["full_name"]}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="r-mobile">Contact Number</Label>
                <Input id="r-mobile" value={mobile} onChange={(e) => setMobile(e.target.value)} placeholder="0917 123 4567" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="r-email">Email Address</Label>
                <Input id="r-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                {errors["email"] && <p className="text-xs text-destructive">{errors["email"]}</p>}
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="r-addr">Complete Address</Label>
                <Input id="r-addr" value={homeAddress} onChange={(e) => setHomeAddress(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="r-emg-name">Emergency Contact Name</Label>
                <Input id="r-emg-name" value={emergencyName} onChange={(e) => setEmergencyName(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="r-emg-mob">Emergency Contact Mobile</Label>
                <Input id="r-emg-mob" value={emergencyMobile} onChange={(e) => setEmergencyMobile(e.target.value)} />
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-4 space-y-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Room Assignment, Move-in Date & Billing Settings
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Room Selection</Label>
                  <Select
                    value={formRoomId || "unassigned"}
                    onValueChange={(id) => {
                      if (id === "unassigned") {
                        setFormRoomId("");
                        return;
                      }
                      setFormRoomId(id);
                      const room = eligibleFormRooms.find((r) => r.id === id);
                      if (room) setEditMonthlyRent(String(room.monthly_rent));
                    }}
                  >
                    <SelectTrigger><SelectValue placeholder="Select room from Rooms module" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="unassigned">No Room Assigned</SelectItem>
                      {eligibleFormRooms.map((rm) => {
                        const count = rm.room_assignments.filter((a) => a.status === "active").length;
                        return (
                          <SelectItem key={rm.id} value={rm.id}>
                            Room {rm.room_number} — {formatPeso(Number(rm.monthly_rent))} ({count}/{rm.max_occupants})
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="r-movein">Move-in Date *</Label>
                  <Input
                    id="r-movein"
                    type="date"
                    value={formMoveInDate}
                    onChange={(e) => setFormMoveInDate(e.target.value)}
                  />
                </div>
              </div>

              {formRoomId && isValidIsoDate(formMoveInDate) && (
                <div className="rounded-md border border-border bg-background/60 px-3 py-2 text-xs text-muted-foreground">
                  Billing Anniversary: <strong className="text-foreground">Every {getBillingDueDay(formMoveInDate)} of the month</strong>
                  {" · "}Next Due Date: <strong className="text-foreground">{formatShortDate(getNextDueDate(formMoveInDate))}</strong>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="r-edit-rent">Monthly Rent (₱)</Label>
                  <Input id="r-edit-rent" type="number" step="0.01" min="0" value={editMonthlyRent} onChange={(e) => setEditMonthlyRent(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="r-edit-start-meter">Starting Meter (kWh)</Label>
                  <Input id="r-edit-start-meter" type="number" step="0.001" min="0" value={editStartingMeter} onChange={(e) => setEditStartingMeter(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="r-edit-adv">Advance Payment (₱)</Label>
                  <Input id="r-edit-adv" type="number" step="0.01" min="0" value={editAdvancePayment} onChange={(e) => setEditAdvancePayment(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="r-edit-adv-date">Advance Payment Date</Label>
                  <Input id="r-edit-adv-date" type="date" value={editAdvanceDate} onChange={(e) => setEditAdvanceDate(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="r-edit-dep">Security Deposit (₱)</Label>
                  <Input id="r-edit-dep" type="number" step="0.01" min="0" value={editDeposit} onChange={(e) => setEditDeposit(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="r-edit-dep-date">Security Deposit Date</Label>
                  <Input id="r-edit-dep-date" type="date" value={editDepositDate} onChange={(e) => setEditDepositDate(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>Renter Status</Label>
                  <Select value={displayStatus} onValueChange={(v) => setDisplayStatus(v as RenterDisplayStatus)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active">Active</SelectItem>
                      <SelectItem value="moved_out">Moved Out</SelectItem>
                      <SelectItem value="archived">Archived</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="r-occ">Number of Occupants</Label>
                  <Input id="r-occ" type="number" min="1" value={numberOfOccupants} onChange={(e) => setNumberOfOccupants(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="r-net">Monthly Internet Fee (₱)</Label>
                  <Input id="r-net" type="number" step="0.01" min="0" value={internetFee} onChange={(e) => setInternetFee(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>Internet Billing Type</Label>
                  <Select value={internetBillingType} onValueChange={(v) => setInternetBillingType(v as InternetBillingType)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="included">Included in Rent</SelectItem>
                      <SelectItem value="separate">Separate Charge</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="r-init-bal">Initial Balance (₱)</Label>
                  <Input id="r-init-bal" type="number" step="0.01" min="0" value={initialBalance} onChange={(e) => setInitialBalance(e.target.value)} />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 border-t border-border pt-3">
                <div className="space-y-1.5">
                  <Label>Water Billing Mode Override</Label>
                  <Select value={waterModeOverride} onValueChange={(v) => setWaterModeOverride(v as typeof waterModeOverride)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="default">Use Room / Global Default</SelectItem>
                      <SelectItem value="fixed_per_renter">PER RENTER</SelectItem>
                      <SelectItem value="fixed_per_room">PER ROOM</SelectItem>
                      <SelectItem value="metered">METERED</SelectItem>
                      <SelectItem value="included">INCLUDED</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="r-water-rate">Water Rate Override (₱, optional)</Label>
                  <Input id="r-water-rate" type="number" step="0.01" min="0" placeholder="Leave blank for default" value={waterRateOverride} onChange={(e) => setWaterRateOverride(e.target.value)} />
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="r-notes">Notes</Label>
              <Textarea id="r-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saveRenterMutation.isPending}>
                {saveRenterMutation.isPending ? "Saving..." : editing ? "Save Changes" : "Add Renter"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Move-in / Assign Room Dialog */}
      <Dialog open={Boolean(assigningRenter)} onOpenChange={(o) => !o && setAssigningRenter(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Move-In: {assigningRenter?.full_name}</DialogTitle>
            <DialogDescription>Assign an available room, override monthly rent if needed, and set the billing anniversary move-in date.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAssignSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Room *</Label>
              <Select
                value={assignRoomId}
                onValueChange={(id) => {
                  setAssignRoomId(id);
                  const room = availableRooms.find((r) => r.id === id);
                  if (room) setAssignRent(String(room.monthly_rent));
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select available room" />
                </SelectTrigger>
                <SelectContent>
                  {availableRooms.map((rm) => {
                    const count = rm.room_assignments.filter((a) => a.status === "active").length;
                    return (
                      <SelectItem key={rm.id} value={rm.id}>
                        Room {rm.room_number} ({count}/{rm.max_occupants}) — {formatPeso(Number(rm.monthly_rent))}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="a-date">Move-in Date *</Label>
                <Input id="a-date" type="date" value={moveInDate} onChange={(e) => setMoveInDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="a-rent">Monthly Rent (₱)</Label>
                <Input id="a-rent" type="number" step="0.01" min="0" value={assignRent} onChange={(e) => setAssignRent(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="a-dep">Security Deposit (₱)</Label>
                <Input id="a-dep" type="number" step="0.01" min="0" value={depositAmount} onChange={(e) => setDepositAmount(e.target.value)} />
              </div>
            </div>
            {isValidIsoDate(moveInDate) && (
              <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs">
                <p className="font-semibold text-foreground">
                  Billing Due Day: Every {getBillingDueDay(moveInDate)} of the month
                </p>
                <p className="mt-1 text-muted-foreground">
                  Next anniversaries: {getBillingAnniversaries(moveInDate, 4).map(formatShortDate).join(" · ")}
                </p>
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAssigningRenter(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={assignMutation.isPending}>
                {assignMutation.isPending ? "Assigning..." : "Confirm Move-In"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* View Renter Details & History Dialog */}
      <Dialog open={Boolean(viewing)} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{viewing?.full_name}</DialogTitle>
            <DialogDescription className="font-mono">{viewing ? formatRenterCode(viewing.id) : ""}</DialogDescription>
          </DialogHeader>
          {viewing && (() => {
            const prefs = prefsMap[viewing.id] ?? DEFAULT_RENTER_PREFS;
            const active = viewing.room_assignments.find((a) => a.status === "active");
            return (
              <div className="space-y-4 text-sm">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="text-xs text-muted-foreground">Contact</span>
                    <p className="font-medium">{viewing.mobile || "—"}</p>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">Email</span>
                    <p className="font-medium">{viewing.email || "—"}</p>
                  </div>
                  <div className="col-span-2">
                    <span className="text-xs text-muted-foreground">Address</span>
                    <p className="font-medium">{viewing.home_address || "—"}</p>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">Occupants</span>
                    <p className="font-medium">{prefs.numberOfOccupants}</p>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">Internet Fee</span>
                    <p className="font-medium">
                      {formatPeso(prefs.internetFee)} ({prefs.internetBillingType === "separate" ? "Separate Charge" : "Included"})
                    </p>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">Initial Balance</span>
                    <p className="font-medium">{formatPeso(prefs.initialBalance)}</p>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">Water Mode Override</span>
                    <p className="font-medium">{prefs.waterModeOverride ?? "Global / Room Default"}</p>
                  </div>
                </div>

                {active && (
                  <div className="rounded-lg border border-border bg-muted/40 p-3">
                    <p className="flex items-center gap-1.5 text-xs font-semibold">
                      <Calendar className="size-3.5 text-primary" /> Billing Anniversary Schedule
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Move-in: {formatShortDate(active.start_date)} · Rent: {formatPeso(Number(active.monthly_rent))} · Deposit: {formatPeso(Number(active.deposit_amount))}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {getBillingAnniversaries(active.start_date, 4).map((d) => (
                        <Badge key={d} variant="outline">
                          {formatShortDate(d)}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Room Assignment History</p>
                  {viewing.room_assignments.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No room assignments recorded.</p>
                  ) : (
                    <ul className="space-y-2">
                      {viewing.room_assignments.map((a) => (
                        <li key={a.id} className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-xs">
                          <div>
                            <span className="font-semibold">Room {a.rooms?.room_number ?? "—"}</span>
                            <span className="ml-2 text-muted-foreground">
                              {formatShortDate(a.start_date)} → {a.end_date ? formatShortDate(a.end_date) : "Present"}
                            </span>
                          </div>
                          <Badge variant={a.status === "active" ? "default" : "secondary"}>{a.status}</Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>
    </div>
  );
}
