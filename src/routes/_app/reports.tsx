import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { formatNumber, formatPeso, monthLabel } from "@/lib/format";

export const Route = createFileRoute("/_app/reports")({
  head: () => ({ meta: [{ title: "Reports | ABL Boarding House" }] }),
  component: ReportsPage,
});

interface DashboardSeriesRow {
  month: string;
  collections: number;
  kwh: number;
  billed: number;
  water: number;
}

function ReportsPage() {
  const dashQuery = useQuery({
    queryKey: ["dashboard-rpc"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_dashboard");
      if (error) throw error;
      return data as unknown as {
        total_rooms: number;
        occupied_rooms: number;
        active_renters: number;
        monthly_collections: number;
        outstanding: number;
        series: DashboardSeriesRow[] | null;
      };
    },
  });

  const series = dashQuery.data?.series ?? [];

  function exportCsv() {
    const header = ["Month", "Billed (PHP)", "Collections (PHP)", "Water (PHP)", "Electricity (kWh)"];
    const rows = series.map((r) => [r.month, r.billed, r.collections, r.water, r.kwh].join(","));
    const blob = new Blob([[header.join(","), ...rows].join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "abl-monthly-report.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Financial & Utility Reports</CardTitle>
            <CardDescription>Six-month summary of billed charges, collections, water, and electricity usage.</CardDescription>
          </div>
          <Button variant="outline" onClick={exportCsv} disabled={series.length === 0}>
            <Download className="mr-1.5 size-4" /> Export CSV
          </Button>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-4">
            <div className="rounded-lg border border-border p-4">
              <p className="text-xs text-muted-foreground">Total Rooms</p>
              <p className="mt-1 text-xl font-bold">{dashQuery.data?.total_rooms ?? 0}</p>
            </div>
            <div className="rounded-lg border border-border p-4">
              <p className="text-xs text-muted-foreground">Occupied Rooms</p>
              <p className="mt-1 text-xl font-bold">{dashQuery.data?.occupied_rooms ?? 0}</p>
            </div>
            <div className="rounded-lg border border-border p-4">
              <p className="text-xs text-muted-foreground">Monthly Collections</p>
              <p className="mt-1 text-xl font-bold">{formatPeso(Number(dashQuery.data?.monthly_collections ?? 0))}</p>
            </div>
            <div className="rounded-lg border border-border p-4">
              <p className="text-xs text-muted-foreground">Outstanding Balance</p>
              <p className="mt-1 text-xl font-bold">{formatPeso(Number(dashQuery.data?.outstanding ?? 0))}</p>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Month</TableHead>
                  <TableHead>Billed</TableHead>
                  <TableHead>Collections</TableHead>
                  <TableHead>Water Billed</TableHead>
                  <TableHead className="text-right">Electricity (kWh)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {series.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                      No report data available yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  series.map((r) => (
                    <TableRow key={r.month}>
                      <TableCell className="font-medium">{monthLabel(r.month)} ({r.month.slice(0, 4)})</TableCell>
                      <TableCell>{formatPeso(Number(r.billed))}</TableCell>
                      <TableCell className="font-semibold">{formatPeso(Number(r.collections))}</TableCell>
                      <TableCell>{formatPeso(Number(r.water))}</TableCell>
                      <TableCell className="text-right">{formatNumber(Number(r.kwh))} kWh</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
