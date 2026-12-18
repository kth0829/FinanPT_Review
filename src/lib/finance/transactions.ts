import { z } from "zod";

export const kinds = { income: "수입", expense: "지출", transfer: "이체" } as const;
export const categories = {
  income: ["급여", "성과급", "이자", "배당", "기타 수입"],
  expense: ["생활비", "주거비", "식비", "교통비", "여가비", "기타 지출"],
  transfer: ["계좌 간 이체", "저축", "투자계좌 이체", "자산 매수", "자산 매도"],
};
const link = z.string().regex(/^(?:[A-Za-z0-9]{20})?$/, "연결 계좌를 확인하세요.");
export const transactionSchema = z.object({
  kind: z.enum(["income", "expense", "transfer"]),
  day: z.iso.date({ error: "거래일을 확인하세요." }),
  amount: z.number().int().positive(),
  category: z.string(),
  title: z.string().trim().min(1, "거래명을 입력하세요.").max(100),
  memo: z.string().trim().max(500),
  accountId: link,
  destinationId: link,
}).refine(v => categories[v.kind].includes(v.category), "거래 유형에 맞는 카테고리를 선택하세요.")
  .refine(v => !v.destinationId || (v.kind === "transfer" && v.accountId !== v.destinationId),
    "도착 계좌는 이체에만 지정할 수 있으며 출발 계좌와 달라야 합니다.");
export type ManualTransaction = z.infer<typeof transactionSchema>;

export function cashFlow<T extends ManualTransaction>(rows: T[], from: string, to: string) {
  const filtered = rows.filter(row => row.day >= from && row.day <= to);
  const spending = new Map<string, bigint>();
  const monthly = new Map<string, { month: string; income: bigint; expense: bigint; net: bigint }>();
  let income = BigInt(0);
  let expense = BigInt(0);
  for (const row of filtered) {
    if (row.kind === "transfer") continue;
    const month = row.day.slice(0, 7);
    const bucket = monthly.get(month) ?? { month, income: BigInt(0), expense: BigInt(0), net: BigInt(0) };
    const amount = BigInt(row.amount);
    bucket[row.kind] += amount;
    bucket.net = bucket.income - bucket.expense;
    monthly.set(month, bucket);
    if (row.kind === "income") income += amount;
    else {
      expense += amount;
      spending.set(row.category, (spending.get(row.category) ?? BigInt(0)) + amount);
    }
  }
  return { filtered, income, expense, net: income - expense, spending,
    monthly: [...monthly.values()].sort((a,b) => a.month.localeCompare(b.month)) };
}
export type CashFlow = ReturnType<typeof cashFlow>;
