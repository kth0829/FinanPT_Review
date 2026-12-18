import { isStock, isCash, kinds } from "./bonuses";
import type { FinancialSnapshot, SnapshotLedgers } from "./snapshot";
import { cashFlow } from "./transactions";

export const incomeBases = { paid: "실제 지급연도", tax: "확인된 세법상 귀속연도", performance: "성과급 실적 귀속연도" };
export type IncomeBasis = keyof typeof incomeBases;

// A subtotal describes the supplied records. It never certifies a complete calendar year.
function subtotal(values: (bigint | null)[]) {
  let sum = BigInt(0);
  let known = 0;
  for (const value of values) {
    if (value !== null) { sum += value; known++; }
  }
  return { amount: known ? sum : null, missing: values.length - known, records: values.length };
}

export function annualIncome(snapshot: FinancialSnapshot, transactions: SnapshotLedgers["transactions"], year: number, basis: IncomeBasis) {
  const { asOf } = snapshot;
  const inYear = (day: string | null) => day?.slice(0, 4) === String(year);
  const payroll = snapshot.payroll.filter(s => s.paidOn !== null && s.paidOn <= asOf &&
    (basis === "paid" ? inYear(s.paidOn) : basis === "tax" && s.taxYear === year));
  const recordedStatements = snapshot.payroll.filter(s => s.scheduledOn && inYear(s.scheduledOn) && s.scheduledOn <= asOf);
  const awards = snapshot.bonuses.filter(b => b.status !== "취소").flatMap(b => {
    const attributed = basis === "performance" ? b.performanceYear === year : basis === "tax" && b.taxYear === year;
    if (basis !== "paid" && !attributed) return [];
    const actual = b.payments.filter(p => p.state === "지급" && p.paidOn && p.paidOn <= asOf &&
      (attributed || inYear(p.paidOn)));
    const planned = b.payments.filter(p => p.state === "예정" && (attributed || inYear(p.plannedOn)))
      .map(p => ({ form: p.form, day: p.plannedOn, amount: p.planned, source: "회차 예정액" }));
    if (!b.payments.length && (attributed || inYear(b.plannedOn))) {
      planned.push({ form: b.form, day: b.plannedOn, amount: b.form==="DC" ? null : b.confirmed ?? b.estimated,
        source: b.form==="DC" ? "별도 예정 납입액 미확인" : b.confirmed !== null ? "확정 총액 기준" : "예상 총액 기준" });
    }
    if (!attributed && !actual.length && !planned.length) return [];
    return [{ kind: b.kind, performanceYear: b.performanceYear, taxYear: b.taxYear,
      estimated: b.estimated, confirmed: b.confirmed, grossThroughDate: b.grossThroughDate,
      confirmedLessReceived: b.confirmedLessReceived, actual, planned }];
  });
  const deferred = awards.flatMap(b => b.planned.filter(p => p.form === "이연 현금" || p.form === "이연 주식")
    .map(p => ({ ...p, kind: b.kind, performanceYear: b.performanceYear })))
    .sort((a,b) => (a.day ?? "9999-99").localeCompare(b.day ?? "9999-99"));
  function bonusTotals(rows: typeof awards) {
    const payments = rows.flatMap(b => b.actual);
    return {
      estimated: subtotal(basis === "paid" ? [] : rows.map(b => b.estimated)),
      confirmed: subtotal(basis === "paid" ? [] : rows.map(b => b.confirmed)),
      gross: subtotal(payments.map(p => p.gross)),
      cashNet: subtotal(payments.filter(p => isCash(p.form)).map(p => p.net)),
      dcContribution: subtotal(payments.filter(p=>p.form==="DC").map(p=>p.dcContribution??null)),
      stockValue: subtotal(payments.filter(p => isStock(p.form)).map(p => p.receiptValue)),
    };
  }
  const byKind = kinds.flatMap(kind => {
    const rows = awards.filter(b => b.kind === kind);
    return rows.length ? [{ kind, ...bonusTotals(rows) }] : [];
  });
  const incomeRows = transactions.filter(t => t.kind === "income" && inYear(t.day) && t.day <= asOf);
  const cash = cashFlow(incomeRows, String(year) + "-01-01", asOf);
  const monthly = Array.from({length: 12}, (_, i) => {
    const month = String(year) + "-" + String(i + 1).padStart(2, "0");
    return { month, amount: cash.monthly.find(m => m.month === month)?.income ?? null };
  });
  const byCategory = (category: "급여" | "성과급" | "기타") => subtotal(incomeRows
    .filter(t => category === "기타" ? !["급여","성과급"].includes(t.category) : t.category === category)
    .map(t => BigInt(t.amount)));
  // Reference only. No proration or attribution to receipts or tax years.
  const contracts=snapshot.contracts.filter(c=>c.startOn<=year+"-12-31"&&
    (!c.endOn||c.endOn>=year+"-01-01")&&(!c.nextStart||c.nextStart>year+"-01-01"));
  return { asOf, year, basis, contracts, payroll, awards, deferred, monthly,
    statementNet: subtotal(recordedStatements.map(s => s.net)),
    salary: { gross: subtotal(payroll.map(s => s.earnings)), deductions: subtotal(payroll.map(s => s.deductions)),
      separate: subtotal(payroll.map(s => s.separate)), net: subtotal(payroll.map(s => s.net)) },
    bonus: bonusTotals(awards), byKind,
    bank: { total: subtotal(incomeRows.map(t => BigInt(t.amount))), salary: byCategory("급여"),
      bonus: byCategory("성과급"), other: byCategory("기타") },
    unconfirmedPayDates:snapshot.payroll.filter(s=>s.paidOn===null).length,
    futureActuals: {
      payroll: snapshot.payroll.filter(s => s.paidOn !== null && s.paidOn > asOf).length,
      payments: snapshot.bonuses.filter(b => b.status !== "취소").flatMap(b => b.payments)
        .filter(p => p.state === "지급" && p.paidOn && p.paidOn > asOf).length,
      income: transactions.filter(t => t.kind === "income" && t.day > asOf).length,
    },
    unknownTax: { payroll: snapshot.payroll.filter(s => s.taxYear === null).length,
      bonuses: snapshot.bonuses.filter(b => b.status !== "취소" && b.taxYear === null).length },
    undatedPlans: snapshot.bonuses.filter(b => b.status !== "취소").reduce((count,b) => count +
      (b.payments.length ? b.payments.filter(p => p.state === "예정" && !p.plannedOn).length : Number(!b.plannedOn)), 0),
  };
}
export type AnnualIncome = ReturnType<typeof annualIncome>;
