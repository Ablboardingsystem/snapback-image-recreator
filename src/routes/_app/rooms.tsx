import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  Archive,
  BookOpen,
  Eye,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  Search,
  Trash2,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { RoomRentalAccountDialog } from "@/components/app/room-rental-account-dialog";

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
import { formatPeso } from "@/lib/format";
import { ROOM_STATUSES, ROOM_STATUS_LABEL, roomErrorMessage, roomSchema, type RoomStatus } from "@/lib/rooms";

export const Route = createFileRoute("/_app/rooms")({
  head: () => ({ meta: [{ title: "Rooms | ABL Boarding House" }] }),
  component: RoomsPage,
});

interface RoomRow {
  id: string;
  room_number: string;
  description: string;
  monthly_rent: number;
  status: RoomStatus;
  max_occupants: number;
  notes: string;
  updated_at: string;
  electricity_meters: Array<{ id: string; meter_number: string; is_active: boolean }> | { id: string; meter_number: string; is_active: boolean } | null;
  room_assignments: Array<{ id: string; status: string; renters: { full_name: string } | null }>;
}

const PAGE_SIZE = 8;

function getMeterNumber(row: RoomRow): string {
  if (!row.electricity_meters) return "";
  if (Array.isArray(row.electricity_meters)) return row.electricity_meters[0]?.meter_number ?? "";
  return row.electricity_meters.meter_number ?? "";
}

function RoomsPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | RoomStatus>("all");
  const [sortBy, setSortBy] = useState<"room_number" | "monthly_rent" | "status" | "updated_at">("room_number");
  const [viewMode, setViewMode] = useState<"table" | "grid">("table");
  const [page, setPage] = useState(1);

  const [formOpen, setFormOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<RoomRow | null>(null);
  const [viewingRoom, setViewingRoom] = useState<RoomRow | null>(null);
  const [accountRoomId, setAccountRoomId] = useState<string | null>(null);
  const [accountMonth, setAccountMonth] = useState<number | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get("room");
    const monthParam = params.get("month");
    if (roomParam) setAccountRoomId(roomParam);
    if (monthParam && Number(monthParam) >= 1) setAccountMonth(Number(monthParam));
  }, []);

  const [roomNumber, setRoomNumber] = useState("");
  const [description, setDescription] = useState("");
  const [monthlyRent, setMonthlyRent] = useState("0");
  const [status, setStatus] = useState<RoomStatus>("vacant");
  const [maxOccupants, setMaxOccupants] = useState("1");
  const [meterNumber, setMeterNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const roomsQuery = useQuery({
    queryKey: ["rooms-list"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("rooms")
        .select(
          "id, room_number, description, monthly_rent, status, max_occupants, notes, updated_at, electricity_meters(id, meter_number, is_active), room_assignments(id, status, renters(full_name))",
        )
        .order("room_number", { ascending: true });
      if (error) throw error;
      return (data ?? []) as unknown as RoomRow[];
    },
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const parsed = roomSchema.safeParse({
        room_number: roomNumber,
        description,
        monthly_rent: Number(monthlyRent),
        status,
        max_occupants: Number(maxOccupants),
        meter_number: meterNumber,
        notes,
      });
      if (!parsed.success) {
        setErrors(fieldErrors(parsed.error));
        throw new Error("Please fix the highlighted fields.");
      }
      setErrors({});
      const v = parsed.data;
      const { error } = await supabase.rpc("save_room", {
        p_id: editingRoom?.id ?? (null as unknown as string),
        p_room_number: v.room_number,
        p_description: v.description,
        p_monthly_rent: v.monthly_rent,
        p_status: v.status,
        p_max_occupants: v.max_occupants,
        p_meter_number: v.meter_number,
        p_notes: v.notes,
      });
      if (error) throw new Error(roomErrorMessage(error.message));
    },
    onSuccess: () => {
      toast.success(editingRoom ? "Room updated" : "Room added");
      setFormOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["rooms-list"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rooms"] });
    },
    onError: (err: Error) => {
      if (err.message !== "Please fix the highlighted fields.") toast.error(err.message);
    },
  });

  const archiveMutation = useMutation({
    mutationFn: async (room: RoomRow) => {
      const { error } = await supabase.from("rooms").update({ status: "maintenance" }).eq("id", room.id);
      if (error) throw new Error(roomErrorMessage(error.message));
    },
    onSuccess: () => {
      toast.success("Room moved to Maintenance");
      void queryClient.invalidateQueries({ queryKey: ["rooms-list"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteMutation = useMutation({
    mutationFn: async (room: RoomRow) => {
      const [{ count: assignCount }, { count: billCount }] = await Promise.all([
        supabase.from("room_assignments").select("id", { count: "exact", head: true }).eq("room_id", room.id),
        supabase.from("billing_records").select("id", { count: "exact", head: true }).eq("room_id", room.id),
      ]);
      if ((assignCount ?? 0) > 0 || (billCount ?? 0) > 0) {
        throw new Error("This room has renter or billing history and cannot be permanently deleted. Set it to Maintenance instead.");
      }
      const { error } = await supabase.from("rooms").delete().eq("id", room.id);
      if (error) throw new Error(roomErrorMessage(error.message));
    },
    onSuccess: () => {
      toast.success("Room deleted");
      void queryClient.invalidateQueries({ queryKey: ["rooms-list"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-rpc"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function openAdd() {
    setEditingRoom(null);
    setRoomNumber("");
    setDescription("");
    setMonthlyRent("3500");
    setStatus("vacant");
    setMaxOccupants("1");
    setMeterNumber("");
    setNotes("");
    setErrors({});
    setFormOpen(true);
  }

  function openEdit(row: RoomRow) {
    setEditingRoom(row);
    setRoomNumber(row.room_number);
    setDescription(row.description);
    setMonthlyRent(String(row.monthly_rent));
    setStatus(row.status);
    setMaxOccupants(String(row.max_occupants));
    setMeterNumber(getMeterNumber(row));
    setNotes(row.notes);
    setErrors({});
    setFormOpen(true);
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (roomsQuery.data ?? []).filter((r) => {
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (!q) return true;
      const meter = getMeterNumber(r).toLowerCase();
      return (
        r.room_number.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.notes.toLowerCase().includes(q) ||
        meter.includes(q)
      );
    });
    list.sort((a, b) => {
      if (sortBy === "monthly_rent") return Number(a.monthly_rent) - Number(b.monthly_rent);
      if (sortBy === "status") return a.status.localeCompare(b.status);
      if (sortBy === "updated_at") return b.updated_at.localeCompare(a.updated_at);
      return a.room_number.localeCompare(b.room_number, undefined, { numeric: true });
    });
    return list;
  }, [roomsQuery.data, search, statusFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paged = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    saveMutation.mutate();
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Rooms Management</CardTitle>
            <CardDescription>Manage rooms, rental rates, occupancy limits, and electricity meters.</CardDescription>
          </div>
          <Button onClick={openAdd}>
            <Plus className="mr-1.5 size-4" /> Add Room
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-1 flex-wrap items-center gap-2">
              <div className="relative min-w-52 flex-1 sm:max-w-xs">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search room, meter, amenities..."
                  className="pl-9"
                />
              </div>
              <Select
                value={statusFilter}
                onValueChange={(v) => {
                  setStatusFilter(v as "all" | RoomStatus);
                  setPage(1);
                }}
              >
                <SelectTrigger className="w-36">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  {ROOM_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {ROOM_STATUS_LABEL[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={sortBy} onValueChange={(v) => setSortBy(v as typeof sortBy)}>
                <SelectTrigger className="w-40">
                  <SelectValue placeholder="Sort by" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="room_number">Room Number</SelectItem>
                  <SelectItem value="monthly_rent">Monthly Rent</SelectItem>
                  <SelectItem value="status">Status</SelectItem>
                  <SelectItem value="updated_at">Recently Updated</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-border p-1">
              <Button
                type="button"
                variant={viewMode === "table" ? "default" : "ghost"}
                size="sm"
                onClick={() => setViewMode("table")}
                aria-label="Table view"
              >
                <List className="size-4" />
              </Button>
              <Button
                type="button"
                variant={viewMode === "grid" ? "default" : "ghost"}
                size="sm"
                onClick={() => setViewMode("grid")}
                aria-label="Grid view"
              >
                <LayoutGrid className="size-4" />
              </Button>
            </div>
          </div>

          {roomsQuery.isLoading ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Loading rooms...</p>
          ) : paged.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-10 text-center">
              <p className="text-sm font-medium text-muted-foreground">No rooms match your filter.</p>
            </div>
          ) : viewMode === "table" ? (
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Room</TableHead>
                    <TableHead>Description / Amenities</TableHead>
                    <TableHead>Meter No.</TableHead>
                    <TableHead>Monthly Rate</TableHead>
                    <TableHead>Occupants</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paged.map((r) => {
                    const activeCount = r.room_assignments.filter((a) => a.status === "active").length;
                    return (
                      <TableRow key={r.id}>
                        <TableCell className="font-semibold">Room {r.room_number}</TableCell>
                        <TableCell className="max-w-xs truncate text-muted-foreground">{r.description || "—"}</TableCell>
                        <TableCell>
                          <span className="inline-flex items-center gap-1 text-xs font-medium">
                            <Zap className="size-3.5 text-amber-500" />
                            {getMeterNumber(r) || "—"}
                          </span>
                        </TableCell>
                        <TableCell>{formatPeso(Number(r.monthly_rent))}</TableCell>
                        <TableCell>
                          {activeCount} / {r.max_occupants}
                        </TableCell>
                        <TableCell>
                          <Badge variant={r.status === "occupied" ? "default" : r.status === "vacant" ? "secondary" : "outline"}>
                            {ROOM_STATUS_LABEL[r.status]}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setAccountRoomId(r.id)}
                              title="Open Rental Account & Monthly Ledger"
                            >
                              <BookOpen className="mr-1 size-3.5" />
                              Ledger
                            </Button>
                            <Button size="icon" variant="ghost" onClick={() => setViewingRoom(r)} aria-label="View room">
                              <Eye className="size-4" />
                            </Button>
                            <Button size="icon" variant="ghost" onClick={() => openEdit(r)} aria-label="Edit room">
                              <Pencil className="size-4" />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              onClick={() => archiveMutation.mutate(r)}
                              title="Set to Maintenance"
                              aria-label="Set maintenance"
                            >
                              <Archive className="size-4" />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              className="text-destructive"
                              onClick={() => deleteMutation.mutate(r)}
                              title="Delete room (if unused)"
                              aria-label="Delete room"
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {paged.map((r) => {
                const activeCount = r.room_assignments.filter((a) => a.status === "active").length;
                return (
                  <Card key={r.id} className="flex flex-col justify-between">
                    <CardHeader className="pb-3">
                      <div className="flex items-start justify-between gap-2">
                        <CardTitle className="text-base">Room {r.room_number}</CardTitle>
                        <Badge variant={r.status === "occupied" ? "default" : r.status === "vacant" ? "secondary" : "outline"}>
                          {ROOM_STATUS_LABEL[r.status]}
                        </Badge>
                      </div>
                      <CardDescription className="line-clamp-2">{r.description || "No description"}</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div className="text-lg font-bold">{formatPeso(Number(r.monthly_rent))} / mo</div>
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>Meter: {getMeterNumber(r) || "—"}</span>
                        <span>
                          {activeCount}/{r.max_occupants} occupants
                        </span>
                      </div>
                      <div className="flex gap-1 pt-1">
                        <Button size="sm" variant="default" className="flex-1" onClick={() => setAccountRoomId(r.id)}>
                          Ledger
                        </Button>
                        <Button size="sm" variant="outline" className="flex-1" onClick={() => setViewingRoom(r)}>
                          View
                        </Button>
                        <Button size="sm" variant="outline" className="flex-1" onClick={() => openEdit(r)}>
                          Edit
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              Showing {paged.length} of {filtered.length} room(s)
            </span>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" disabled={currentPage <= 1} onClick={() => setPage((p) => p - 1)}>
                Previous
              </Button>
              <span>
                Page {currentPage} of {totalPages}
              </span>
              <Button size="sm" variant="outline" disabled={currentPage >= totalPages} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Add / Edit Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingRoom ? `Edit Room ${editingRoom.room_number}` : "Add New Room"}</DialogTitle>
            <DialogDescription>Every room requires a unique room number and dedicated electricity meter number.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="room-number">Room Number *</Label>
                <Input id="room-number" value={roomNumber} onChange={(e) => setRoomNumber(e.target.value)} placeholder="e.g. 101" />
                {errors["room_number"] && <p className="text-xs text-destructive">{errors["room_number"]}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="meter-number">Electricity Meter Number *</Label>
                <Input id="meter-number" value={meterNumber} onChange={(e) => setMeterNumber(e.target.value)} placeholder="e.g. MTR-101" />
                {errors["meter_number"] && <p className="text-xs text-destructive">{errors["meter_number"]}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="monthly-rent">Monthly Rental Rate (₱) *</Label>
                <Input id="monthly-rent" type="number" step="0.01" min="0" value={monthlyRent} onChange={(e) => setMonthlyRent(e.target.value)} />
                {errors["monthly_rent"] && <p className="text-xs text-destructive">{errors["monthly_rent"]}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="max-occupants">Max Occupants *</Label>
                <Input id="max-occupants" type="number" min="1" max="20" value={maxOccupants} onChange={(e) => setMaxOccupants(e.target.value)} />
                {errors["max_occupants"] && <p className="text-xs text-destructive">{errors["max_occupants"]}</p>}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Room Status</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as RoomStatus)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROOM_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {ROOM_STATUS_LABEL[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="room-desc">Floor / Amenities / Description</Label>
              <Input
                id="room-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. 2nd Floor · AC, Private CR, Bedframe"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="room-notes">Notes</Label>
              <Textarea id="room-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? "Saving..." : editingRoom ? "Save Changes" : "Create Room"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* View Room Dialog */}
      <Dialog open={Boolean(viewingRoom)} onOpenChange={(o) => !o && setViewingRoom(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Room {viewingRoom?.room_number}</DialogTitle>
            <DialogDescription>Room details & current occupancy</DialogDescription>
          </DialogHeader>
          {viewingRoom && (
            <div className="space-y-3 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Status</span>
                <Badge>{ROOM_STATUS_LABEL[viewingRoom.status]}</Badge>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Monthly Rent</span>
                <span className="font-semibold">{formatPeso(Number(viewingRoom.monthly_rent))}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Electricity Meter</span>
                <span className="font-medium">{getMeterNumber(viewingRoom) || "—"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Max Occupants</span>
                <span>{viewingRoom.max_occupants}</span>
              </div>
              <div>
                <p className="text-muted-foreground">Floor / Amenities / Description</p>
                <p className="mt-0.5 font-medium">{viewingRoom.description || "—"}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Active Renters</p>
                {viewingRoom.room_assignments.filter((a) => a.status === "active").length === 0 ? (
                  <p className="mt-0.5">None</p>
                ) : (
                  <ul className="mt-1 list-disc pl-5">
                    {viewingRoom.room_assignments
                      .filter((a) => a.status === "active")
                      .map((a) => (
                        <li key={a.id}>{a.renters?.full_name ?? "Renter"}</li>
                      ))}
                  </ul>
                )}
              </div>
              {viewingRoom.notes && (
                <div>
                  <p className="text-muted-foreground">Notes</p>
                  <p className="mt-0.5">{viewingRoom.notes}</p>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <RoomRentalAccountDialog
        roomId={accountRoomId}
        open={Boolean(accountRoomId)}
        initialMonthNumber={accountMonth}
        initialTab={accountMonth ? "summary" : "account"}
        onOpenChange={(o) => {
          if (!o) {
            setAccountRoomId(null);
            setAccountMonth(null);
            if (typeof window !== "undefined") {
              const url = new URL(window.location.href);
              if (url.searchParams.has("room") || url.searchParams.has("month")) {
                url.searchParams.delete("room");
                url.searchParams.delete("month");
                const nextUrl = `${url.pathname}${url.search}${url.hash}`;
                window.history.replaceState(window.history.state, "", nextUrl);
              }
            }
          }
        }}
      />
    </div>
  );
}
