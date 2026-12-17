import { z } from "zod";

export const WATER_MODES = [
  { value: "fixed_per_renter", label: "Fixed per renter", rateLabel: "Water rate per renter (monthly)" },
  { value: "fixed_per_room", label: "Fixed per room", rateLabel: "Water rate per room (monthly)" },
  { value: "metered", label: "Metered", rateLabel: "Water rate per cubic meter" },
  { value: "included", label: "Included in rent", rateLabel: "Water rate" },
] as const;

export const settingsSchema = z.object({
  boarding_house_name: z.string().trim().min(1, "Enter the boarding house name").max(120),
  address: z.string().trim().max(300),
  owner_name: z.string().trim().max(120),
  owner_email: z.union([z.literal(""), z.email("Enter a valid email")]),
  owner_mobile: z
    .string()
    .trim()
    .max(20)
    .regex(/^[0-9+\-\s()]*$/, "Use digits, spaces, + or -"),
  electricity_rate: z.number({ error: "Enter a rate" }).min(0, "Rate cannot be negative").max(9999),
  water_billing_mode: z.enum(["fixed_per_renter", "fixed_per_room", "metered", "included"]),
  water_rate: z.number({ error: "Enter a rate" }).min(0, "Rate cannot be negative").max(999999),
  currency: z.literal("PHP"),
  timezone: z.literal("Asia/Manila"),
  receipt_footer: z.string().trim().max(500),
});
export type SettingsInput = z.infer<typeof settingsSchema>;
