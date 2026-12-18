import { z } from "zod";

export const assets = ["현금", "예금", "적금", "주식", "ETF", "펀드", "연금", "기타"] as const;
export const debts = ["대출", "기타 채무"] as const;
export const scopes = { account: "계좌 전체 평가액", holding: "개별 보유 자산", debt: "부채 잔액" } as const;
export const balanceSchema = z.object({
  scope: z.enum(["account", "holding", "debt"]),
  category: z.enum([...assets, ...debts]),
  name: z.string().trim().min(1, "이름을 입력하세요.").max(100),
  amount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  asOf: z.iso.date({ error: "올바른 평가 기준일을 입력하세요." }),
  institution: z.string().trim().max(100),
  accountName: z.string().trim().max(100),
  memo: z.string().trim().max(500),
  parentId: z.string().regex(/^(?:[a-zA-Z0-9]{20})?$/),
}).refine(v => (v.scope === "debt") === debts.some(c => c === v.category), "구분과 유형을 확인하세요.")
  .refine(v => v.scope === "holding" || !v.parentId, "개별 보유 자산만 계좌에 연결할 수 있습니다.");
export const amountInput = z.string().regex(/^\d+$/, "금액은 0 이상의 원 단위 정수로 입력하세요.")
  .transform(Number).pipe(z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER, "입력 가능한 금액 범위를 초과했습니다."));
export type BalanceInput = z.infer<typeof balanceSchema>;
export type Balance = BalanceInput & { id: string };
export const won = (amount: bigint | number | null) => amount === null ? "— 원" : amount.toLocaleString("ko-KR") + "원";

export function summarize(rows: Balance[], confirmedNoDebt = false) {
  const accounts = new Set(rows.filter(row => row.scope === "account").map(row => row.id));
  const byType = new Map<string, bigint>();
  let assetTotal: bigint | null = null;
  let debtTotal: bigint | null = null;
  for (const row of rows) {
    const amount = BigInt(row.amount);
    if (row.scope === "debt") {
      debtTotal = (debtTotal ?? BigInt(0)) + amount;
    } else if (!accounts.has(row.parentId)) {
      assetTotal = (assetTotal ?? BigInt(0)) + amount;
      byType.set(row.category, (byType.get(row.category) ?? BigInt(0)) + amount);
    }
  }
  if (debtTotal === null && confirmedNoDebt) debtTotal = BigInt(0);
  const net = assetTotal !== null && debtTotal !== null ? assetTotal - debtTotal : null;
  return { assetTotal, debtTotal, net, byType };
}

// Keep invalid edits distinct from both a blank field and an explicit zero.
export function readWonEdit(text:string,signed=false){
  if(!text)return undefined;
  const digits=text.replace(signed?/^([+-]?\d{1,3})(,\d{3})+$/:/^(\d{1,3})(,\d{3})+$/,v=>v.replaceAll(",",""));
  if(!(signed?/^[+-]?\d+$/:/^\d+$/).test(digits))return "invalid";
  const n=Number(digits);
  return Number.isSafeInteger(n)?n:"invalid";
}
