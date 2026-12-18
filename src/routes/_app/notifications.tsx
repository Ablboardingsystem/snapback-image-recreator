import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Bell, CheckCheck } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_app/notifications")({
  head: () => ({ meta: [{ title: "Notifications | ABL Boarding House" }] }),
  component: NotificationsPage,
});

function NotificationsPage() {
  const queryClient = useQueryClient();

  const notificationsQuery = useQuery({
    queryKey: ["notifications-list"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("notification_logs")
        .select("id, channel, notification_type, subject, message, status, is_read, created_at, renters(full_name)")
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data ?? [];
    },
  });

  const markAllReadMutation = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("notification_logs").update({ is_read: true }).eq("is_read", false);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("All notifications marked as read");
      void queryClient.invalidateQueries({ queryKey: ["notifications-list"] });
      void queryClient.invalidateQueries({ queryKey: ["unread-notifications-count"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const markOneReadMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("notification_logs").update({ is_read: true }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["notifications-list"] });
      void queryClient.invalidateQueries({ queryKey: ["unread-notifications-count"] });
    },
  });

  const list = notificationsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Bell className="size-5 text-primary" /> Notifications
            </CardTitle>
            <CardDescription>System alerts, billing reminders, and payment notifications.</CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={() => markAllReadMutation.mutate()} disabled={list.every((n) => n.is_read)}>
            <CheckCheck className="mr-1.5 size-4" /> Mark All Read
          </Button>
        </CardHeader>
        <CardContent>
          {list.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-10 text-center">
              <p className="text-sm text-muted-foreground">No notifications yet.</p>
            </div>
          ) : (
            <ul className="space-y-3">
              {list.map((n) => (
                <li
                  key={n.id}
                  className={`flex flex-col justify-between gap-2 rounded-lg border p-4 sm:flex-row sm:items-center ${
                    n.is_read ? "border-border bg-card" : "border-primary/40 bg-primary/5"
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold">{n.subject || n.notification_type}</span>
                      <Badge variant="outline" className="text-[10px] uppercase">
                        {n.channel}
                      </Badge>
                      {!n.is_read && <Badge>New</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground">{n.message}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {new Date(n.created_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}
                    </p>
                  </div>
                  {!n.is_read && (
                    <Button size="sm" variant="ghost" onClick={() => markOneReadMutation.mutate(n.id)}>
                      Mark read
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
