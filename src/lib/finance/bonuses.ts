import { z } from "zod";

export const kinds = ["PS", "PI", "기타"] as const;
export const forms = ["현금", "주식", "이연 현금", "이연 주식", "DC", "기타", "미확인"] as const;
export const statuses = ["예상", "확정", "부분 지급", "지급 완료", "취소"] as const;
export const paymentStates = ["예정", "지급", "취소"] as const;
const year = z.number().int().min(1000).max(9999);
const amount = z.number().int().nonnegative().nullable();
const day = z.iso.date().nullable();
export const isStock = (form: string) => form === "주식" || form === "이연 주식";
export const isCash = (form: string) => form === "현금" || form === "이연 현금";

export const paymentSchema = z.object({
  id: z.uuid(), form: z.enum(forms), state: z.enum(paymentStates), plannedOn: day, paidOn: day,
  planned: amount, gross: amount, net: amount, withholding: amount, deductions: amount,
  deductionNote: z.string().trim().max(300), ratioBps: z.number().int().min(0).max(10000).nullable(),
  security: z.string().trim().max(100), quantity: z.string().regex(/^(?:\d{1,16}(?:\.\d{1,8})?)?$/),
  dcContribution: amount.optional(), receiptValue: amount, incomeId: z.string().regex(/^(?:[A-Za-z0-9]{20})?$/),
}).superRefine((p,ctx) => {
  const issue = (message: string) => ctx.addIssue({code:"custom",message});
  if ((p.state === "지급") !== (p.paidOn !== null)) issue("지급 처리한 회차에는 실제 지급일을 입력하세요.");
  if (p.state !== "지급" && ([p.gross,p.net,p.withholding,p.deductions,p.receiptValue].some(v => v !== null) || p.incomeId || p.deductionNote)) {
    issue("실제 지급액·공제·거래 연결은 지급 처리한 회차에 입력하세요.");
  }
  if (p.dcContribution != null && (p.form !== "DC" || p.state !== "지급")) issue("실제 DC 납입액은 납입이 완료된 DC 회차에 입력하세요.");
  if (p.form === "DC" && (p.net !== null || p.incomeId)) issue("DC 납입은 일반 현금 입금과 분리하세요.");
  if (!isStock(p.form) && (p.security || p.quantity || p.receiptValue !== null)) issue("종목, 수량, 교부 시점 평가액은 주식 지급 항목에 입력하세요.");
});
export type Payment = z.infer<typeof paymentSchema>;
export const bonusSchema = z.object({
  kind:z.enum(kinds), performanceYear:year, taxYear:year.nullable(), form:z.enum(forms), status:z.enum(statuses),
  plannedOn:day, estimated:amount, confirmed:amount, memo:z.string().trim().max(500),
  payments:z.array(paymentSchema).max(100,"성과급 한 건에는 최대 100회차를 등록할 수 있습니다."),
}).superRefine((b,ctx) => {
  const issue = (message: string) => ctx.addIssue({code:"custom",message});
  const paid = b.payments.filter(p => p.state === "지급");
  if ((b.status === "지급 완료" || b.status === "부분 지급") !== (paid.length > 0)) issue("실제 지급 회차와 성과급의 부분 지급·지급 완료 상태를 함께 확인하세요.");
  if (b.status === "지급 완료" && b.payments.some(p => p.state === "예정")) issue("미지급 회차가 남아 있습니다. 부분 지급 상태를 선택하세요.");
  const active = b.payments.filter(p => p.state !== "취소");
  if (active.reduce((sum,p) => sum + (p.ratioBps ?? 0),0) > 10000) issue("지급 비율의 합계는 100% 이하여야 합니다.");
  if (new Set(b.payments.map(p => p.id)).size !== b.payments.length) issue("중복된 지급 회차입니다.");
  const links = paid.map(p => p.incomeId).filter(Boolean);
  if (new Set(links).size !== links.length) issue("같은 거래를 여러 회차에 연결할 수 없습니다.");
});
export type Bonus = z.infer<typeof bonusSchema>;

export type YearBasis = "performance" | "planned" | "paid";
export function receivedGross(b: Bonus) {
  const paid = b.payments.filter(p => p.state === "지급");
  if (!paid.length || paid.some(p => p.gross === null)) return null;
  return paid.reduce((sum,p) => sum + BigInt(p.gross!),BigInt(0));
}

export function awardSchedule(b: Bonus, basis: YearBasis, year: string) {
  const rows = b.payments.map(p => ({form:p.form, state:b.status === "취소" ? "취소" as const : p.state, plannedOn:p.plannedOn, paidOn:p.paidOn}));
  if (!rows.length && b.plannedOn) rows.push({form:b.form,state:b.status === "취소" ? "취소" : "예정",plannedOn:b.plannedOn,paidOn:null});
  return rows.flatMap(p => {
    const events = [];
    if (p.plannedOn && basis !== "paid") events.push({day:p.plannedOn,phase:"예정",form:p.form,state:p.state});
    if (p.paidOn && basis !== "planned") events.push({day:p.paidOn,phase:"실제",form:p.form,state:p.state});
    return events.filter(e => !year || basis === "performance" || e.day.slice(0,4) === year);
  });
}

export function matchesYear(b: Bonus, basis: YearBasis, year: string) {
  if (!year) return true;
  if (basis === "performance") return String(b.performanceYear) === year;
  return awardSchedule(b, basis, year).length > 0;
}

export function futureCash(b: Bonus, today: string) {
  if (b.status === "취소" || b.status === "지급 완료") return [];
  if (!b.payments.length) {
    return b.plannedOn && b.plannedOn >= today && isCash(b.form)
      ? [{ day:b.plannedOn, amount:b.confirmed ?? b.estimated, basis:b.confirmed !== null ? "확정 총액" : "예상 총액" }] : [];
  }
  return b.payments.filter(p => p.state === "예정" && isCash(p.form) && p.plannedOn && p.plannedOn >= today)
    .map(p => ({day:p.plannedOn!,amount:p.planned,basis:"회차 예정액"})).sort((a,c) => a.day.localeCompare(c.day));
}
