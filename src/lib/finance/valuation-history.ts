import { z } from "zod";
import { summarize, type Balance } from "./balances";

export const valuationSchema = z.object({
  balanceId: z.string().min(1),
  asOf: z.iso.date(),
  amount: z.number().int().nonnegative(),
  scope: z.enum(["account", "holding", "debt"]),
  parentId: z.string(),
});
export type Valuation = z.infer<typeof valuationSchema>;
export type HistoricalBalance = Balance & { archivedOn: string | null };

export function calendarDay(date: Date) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export function assetTrend(items: HistoricalBalance[], history: Valuation[], from: string, to: string) {
  // Legacy current balances are real observations, including before their first history write.
  const events = new Map<string, Valuation>();
  for (const item of items) events.set(item.id + item.asOf, { ...item, balanceId: item.id });
  for (const point of history) events.set(point.balanceId + point.asOf, point);
  const sorted = [...events.values()].sort((a, b) => a.asOf.localeCompare(b.asOf));
  const first = new Map<string, Valuation>();
  for (const p of sorted) if (!first.has(p.balanceId)) first.set(p.balanceId, p);
  const latest = new Map<string, Valuation>();
  const result: { day: string; total: bigint | null; missing: number }[] = [];
  for (let i = 0; i < sorted.length;) {
    const day = sorted[i].asOf;
    if (day > to) break;
    let assetEvent = false;
    while (i < sorted.length && sorted[i].asOf === day) {
      const p = sorted[i++];
      if (p.scope !== "debt" || (latest.has(p.balanceId) && latest.get(p.balanceId)?.scope !== "debt")) assetEvent = true;
      latest.set(p.balanceId, p);
    }
    if (!assetEvent || day < from) continue;
    const known: Balance[] = [];
    let missing = 0;
    for (const item of items) {
      if (item.archivedOn && day > item.archivedOn) continue;
      const point = latest.get(item.id);
      if (point) known.push({ ...item, ...point });
      else if (first.get(item.id)?.scope !== "debt") missing++;
    }
    result.push({ day, total: missing ? null : summarize(known).assetTotal, missing });
  }
  return result;
}
