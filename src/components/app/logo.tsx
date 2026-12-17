import { cn } from "@/lib/utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={cn("size-9", className)} aria-hidden="true">
      <defs>
        <linearGradient id="abl-mark" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--royal)" />
          <stop offset="1" stopColor="var(--royal-soft)" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="var(--navy-deep)" />
      <path d="M32 13 13 29v22h13V38h12v13h13V29z" fill="url(#abl-mark)" />
      <rect x="28" y="24" width="8" height="8" rx="2" fill="var(--navy-deep)" />
    </svg>
  );
}
