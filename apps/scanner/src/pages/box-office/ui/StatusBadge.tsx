import type { Tone } from "../../../features/box-office";

export function StatusBadge({ label, tone }: { label: string; tone: Tone }) {
  return <span className={tone === "neutral" ? "badge" : `badge badge-${tone}`}>{label}</span>;
}
