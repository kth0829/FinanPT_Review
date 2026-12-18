import { z } from "zod";

export const groups = ["earnings", "deductions", "separate"] as const;
export type Group = typeof groups[number];
export const groupLabels = { earnings: "지급", deductions: "법정·기타 공제", separate: "별도 저축·급여공제" };
export const suggestions: Record<Group, string[]> = {
  earnings: ["기본급", "고정시간외수당", "기타 수당"],
  deductions: ["소득세", "지방소득세", "국민연금", "건강보험", "장기요양보험", "고용보험", "기타 공제"],
  separate: ["저축", "별도 급여공제"],
};
export const maxLines = 120;
const amount = z.number().int().nonnegative();
const lineSchema = z.object({
  group: z.enum(groups),
  label: z.string().trim().min(1, "항목명을 입력하세요.").max(80, "항목명은 80자까지 입력하세요."),
  amount,
});
export type PayrollLine = z.infer<typeof lineSchema>;

export function payrollTotals(lines: PayrollLine[]) {
  const totals = { earnings: BigInt(0), deductions: BigInt(0), separate: BigInt(0) };
  for (const line of lines) totals[line.group] += BigInt(line.amount);
  const afterDeductions = totals.earnings - totals.deductions;
  return { ...totals, afterDeductions, net: afterDeductions - totals.separate };
}

export const payrollSchema = z.object({
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "급여 대상 연월을 확인하세요."),
  paidOn: z.iso.date({ error: "실제 지급일을 확인하세요." }).nullable(),
  scheduledOn: z.iso.date().optional(),
  statement: z.strictObject({ source:z.literal("payroll_statement"), asOf:z.iso.date().nullable() }).optional(),
  cumulativePay: amount.optional(),
  taxReferences: z.strictObject({hiwell:amount.optional(),farm:amount.optional()}).optional(),
  taxYear: z.number().int().min(1000).max(9999).nullable(),
  lines: z.array(lineSchema).min(1,"지급 항목을 추가하세요.").max(maxLines, "명세 한 건에는 120개 항목까지 입력할 수 있습니다."),
  deposit: amount.nullable(),
  incomeId: z.string().regex(/^(?:[A-Za-z0-9]{20})?$/, "연결할 수입 거래를 확인하세요."),
  memo: z.string().trim().max(500),
}).refine(p => p.paidOn !== null || !!p.scheduledOn, "급여 지급일을 확인하세요.")
  .refine(p => p.lines.some(line => line.group === "earnings"), "지급 항목을 한 개 이상 입력하세요.")
  .refine(p => payrollTotals(p.lines).net >= BigInt(0), "공제와 별도 저축 합계가 총지급액을 초과합니다.");
export type Payroll = z.infer<typeof payrollSchema>;

type Income = { kind: string; day: string; amount: number };
export function reconcilePayroll(slip: Payroll, linked?: Income) {
  const { net } = payrollTotals(slip.lines);
  const depositDelta = slip.deposit === null ? null : BigInt(slip.deposit) - net;
  const incomeDelta = linked ? BigInt(linked.amount) - net : null;
  return { depositDelta, incomeDelta, missing: !!slip.incomeId && !linked,
    wrongKind: !!linked && linked.kind !== "income", wrongDay: !!linked && slip.paidOn !== null && linked.day !== slip.paidOn };
}
