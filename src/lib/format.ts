/** Money and dates as the boarding house sees them: Philippine pesos, Manila time. */
export const TIMEZONE = "Asia/Manila";

const peso = new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const pesoCompact = new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
  notation: "compact",
  maximumFractionDigits: 1,
});
const number = new Intl.NumberFormat("en-PH", { maximumFractionDigits: 2 });

export const formatPeso = (value: number) => peso.format(Number.isFinite(value) ? value : 0);
export const formatPesoCompact = (value: number) => pesoCompact.format(Number.isFinite(value) ? value : 0);
export const formatNumber = (value: number) => number.format(Number.isFinite(value) ? value : 0);

export const formatManilaDate = (date: Date) =>
  new Intl.DateTimeFormat("en-PH", {
    timeZone: TIMEZONE,
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(date);

export const formatManilaTime = (date: Date) =>
  new Intl.DateTimeFormat("en-PH", { timeZone: TIMEZONE, hour: "numeric", minute: "2-digit" }).format(date);

export const manilaHour = (date: Date) =>
  Number(new Intl.DateTimeFormat("en-GB", { timeZone: TIMEZONE, hour: "2-digit", hour12: false }).format(date)) % 24;

export const greetingFor = (date: Date) => {
  const h = manilaHour(date);
  if (h >= 5 && h < 12) return "Good Morning";
  if (h >= 12 && h < 18) return "Good Afternoon";
  return "Good Evening";
};

export const manilaTodayIso = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(new Date());

/** "2026-12-01" -> "Dec" */
export const monthLabel = (isoDate: string) =>
  new Intl.DateTimeFormat("en-PH", { month: "short", timeZone: "UTC" }).format(new Date(`${isoDate}T00:00:00Z`));
