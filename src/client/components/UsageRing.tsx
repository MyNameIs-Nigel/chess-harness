import type { Account } from "../account";

/** How much of the week's premium allowance is used, in words rather than numbers. */
export function usageWords(premium: Account["premium"]) {
  switch (premium.status) {
    case "blocked":
      return "Model play is turned off for this account";
    case "off":
      return "Premium models are not enabled for this account";
    case "paused":
      return "Premium models are paused for the rest of the month";
    case "used_up":
      return "This week’s premium allowance is used up";
    case "available":
      return premium.used > 0.8
        ? "Most of this week’s premium allowance is used"
        : premium.used > 0.5
          ? "Over half of this week’s premium allowance is used"
          : premium.used > 0
            ? "Plenty of this week’s premium allowance left"
            : "This week’s premium allowance is untouched";
  }
}

export function usageTone(used: number) {
  return used > 0.8 ? "high" : used > 0.5 ? "mid" : "low";
}

/** A small ring that fills as the week's premium allowance is spent. */
export function UsageRing({ premium, size = 20 }: { premium: Account["premium"]; size?: number }) {
  const used = premium.status === "used_up" ? 1 : premium.used;
  const r = 8;
  const length = 2 * Math.PI * r;
  const words = usageWords(premium);
  return (
    <span
      className={`usage-ring tone-${usageTone(used)}`}
      title={words}
      role="img"
      aria-label={words}
    >
      <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
        <circle className="usage-track" cx="10" cy="10" r={r} />
        <circle
          className="usage-fill"
          cx="10"
          cy="10"
          r={r}
          strokeDasharray={`${Math.max(used, 0.02) * length} ${length}`}
          transform="rotate(-90 10 10)"
        />
      </svg>
    </span>
  );
}
