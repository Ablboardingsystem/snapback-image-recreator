import { z } from "zod";

export const ROOM_STATUSES = ["vacant", "occupied", "maintenance"] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];

export const ROOM_STATUS_LABEL: Record<RoomStatus, string> = {
  vacant: "Vacant",
  occupied: "Occupied",
  maintenance: "Maintenance",
};

/** What a room must have before it is saved. Every room needs its own electricity meter. */
export const roomSchema = z.object({
  room_number: z.string().trim().min(1, "Enter a room number").max(30, "Keep it under 30 characters"),
  description: z.string().trim().max(200, "Keep it under 200 characters"),
  monthly_rent: z
    .number({ error: "Enter the monthly rent" })
    .min(0, "Rent cannot be negative")
    .max(9_999_999, "That rent is too large"),
  status: z.enum(ROOM_STATUSES),
  max_occupants: z
    .number({ error: "Enter how many renters fit" })
    .int("Use a whole number")
    .min(1, "At least 1 renter")
    .max(20, "At most 20 renters"),
  meter_number: z
    .string()
    .trim()
    .min(1, "Every room needs its own electricity meter number")
    .max(40, "Keep it under 40 characters"),
  notes: z.string().trim().max(1000, "Keep it under 1000 characters"),
});
export type RoomInput = z.infer<typeof roomSchema>;

/** Turns a failed save into a sentence the owner can act on. */
export function roomErrorMessage(message: string): string {
  if (message.includes("rooms_room_number_key")) return "That room number is already in use.";
  if (message.includes("electricity_meters_meter_number_key"))
    return "That meter number already belongs to another room.";
  if (message.includes("foreign key")) return "This room has renters or billing history, so it cannot be deleted.";
  return message;
}
