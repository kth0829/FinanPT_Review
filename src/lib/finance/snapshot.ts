import {salaryTimeline,type Contract} from "./contract-salary";
import { summarize, scopes, type Balance } from "./balances";
import { awardSchedule, futureCash, receivedGross, type Bonus } from "./bonuses";
import { payrollTotals, reconcilePayroll, type Payroll } from "./payroll";
import { cashFlow, type ManualTransaction } from "./transactions";
import { calendarDay } from "./valuation-history";

type Transaction = ManualTransaction & { id: string };
export type SnapshotLedgers = {
  balances: Balance[];
  noDebt: boolean;
  noDebtConfirmedOn: string | null;
  transactions: Transaction[];
  contracts?: Contract[];
  payroll: Payroll[];
  bonuses: Bonus[];
};

const money = (value: number | null) => value === null ? null : BigInt(value);

function compareDeposit(link: string, row: Transaction | undefined, expected: bigint | null, day: string | null) {
  const amount = row ? BigInt(row.amount) : null;
  const difference = amount !== null && expected !== null ? amount - expected : null;
  let status = "미연결";
  if (link) {
    if (!row) status = "연결 거래 없음";
    else if (row.kind !== "income") status = "수입 거래 아님";
    else if ((day !== null && row.day !== day) || (difference !== null && difference !== BigInt(0))) status = "불일치";
    else if (day === null) status = "지급일 미확인";
    else status = difference === null ? "금액 미확인" : "일치";
  }
  return { status, day: row?.day ?? null, amount, difference };
}

export function financialSnapshot(ledger: SnapshotLedgers, generated: Date) {
  const asOf = calendarDay(generated);
  const latest = summarize(ledger.balances, ledger.noDebt);
  const accounts = new Set(ledger.balances.filter(b => b.scope === "account").map(b => b.id));
  const evaluations = ledger.balances.map(b => ({
    type: b.category, scope: scopes[b.scope], day: b.asOf, amount: BigInt(b.amount),
    counted: !accounts.has(b.parentId),
  }));
  const warnings: string[] = [];
  const futureAssets = ledger.balances.some(b => b.scope !== "debt" && !accounts.has(b.parentId) && b.asOf > asOf);
  const futureDebts = ledger.balances.some(b => b.scope === "debt" && b.asOf > asOf);
  const assets = futureAssets ? null : latest.assetTotal;
  const conflictingDebt = ledger.noDebt && ledger.balances.some(b => b.scope === "debt" && b.amount > 0);
  const debts = futureDebts || conflictingDebt ? null : latest.debtTotal;
  if (conflictingDebt) warnings.push("무부채 확인과 등록된 부채 잔액이 일치하지 않습니다.");
  if (futureAssets || futureDebts) warnings.push("미래 기준일 평가가 있어 해당 현재 합계와 순자산을 확정할 수 없습니다.");
  if (assets === null) warnings.push("현재 자산 금액 미확인");
  if (debts === null) warnings.push("현재 부채 금액 미확인");
  if (new Set(evaluations.filter(e => e.counted).map(e => e.day)).size > 1) warnings.push("항목별 마지막 평가 기준일이 서로 다릅니다.");
  const cash = cashFlow(ledger.transactions, "0000-01-01", asOf);
  if (!cash.monthly.length) warnings.push("계산 기준일까지 집계할 수입·지출 내역이 없습니다.");
  if (ledger.transactions.some(t => t.day > asOf)) warnings.push("기준일 이후 거래는 월별 실적에서 제외했습니다.");
  const dates = cash.filtered.filter(t => t.kind !== "transfer").map(t => t.day).sort();
  const bank = new Map(ledger.transactions.map(t => [t.id, t]));
  const payroll = ledger.payroll.map(slip => {
    const totals = payrollTotals(slip.lines);
    const row = bank.get(slip.incomeId);
    const reconciliation = reconcilePayroll(slip, row);
    return { period: slip.period, ...(slip.cumulativePay!==undefined && {cumulativePay:money(slip.cumulativePay)}), paidOn: slip.paidOn, scheduledOn: slip.scheduledOn, taxReferences: slip.taxReferences && {hiwell:money(slip.taxReferences.hiwell??null),farm:money(slip.taxReferences.farm??null)}, taxYear: slip.taxYear, ...totals,
      deposit: money(slip.deposit), depositDifference: reconciliation.depositDelta,
      linked: compareDeposit(slip.incomeId, row, totals.net, slip.paidOn) };
  });
  const bonuses = ledger.bonuses.map(b => {
    const grossReceived = receivedGross(b);
    const grossThroughDate = receivedGross({...b,payments:b.payments.filter(p=>p.paidOn && p.paidOn<=asOf)});
    return {
      kind: b.kind, status: b.status, performanceYear: b.performanceYear, taxYear: b.taxYear,
      form: b.form, plannedOn: b.plannedOn, estimated: money(b.estimated), confirmed: money(b.confirmed),
      grossReceived, grossThroughDate,
      confirmedLessReceived: b.confirmed!==null && grossThroughDate!==null ? BigInt(b.confirmed)-grossThroughDate : null,
      settlementDifference: b.status === "지급 완료" && b.confirmed !== null && grossReceived !== null
        ? grossReceived - BigInt(b.confirmed) : null,
      schedule: awardSchedule(b, "performance", ""),
      payments: b.payments.map(p => ({
        state: p.state, form: p.form, plannedOn: p.plannedOn, paidOn: p.paidOn, planned: money(p.planned),
        gross: money(p.gross), withholding: money(p.withholding), deductions: money(p.deductions),
        net: money(p.net), dcContribution: money(p.dcContribution??null), receiptValue: money(p.receiptValue), quantity: p.quantity || null,
        linked: compareDeposit(p.incomeId, bank.get(p.incomeId), money(p.net), p.paidOn),
      })),
      futureCash: futureCash(b, asOf).map(p => ({ ...p, amount: money(p.amount) })),
    };
  });
  if (payroll.some(s=>s.paidOn===null)) warnings.push("실제 지급일이 확인되지 않은 급여는 지급 실적에서 제외합니다.");
  if (bonuses.some(b => b.settlementDifference !== null && b.settlementDifference !== BigInt(0))) warnings.push("지급 완료된 성과급의 실제 세전 합계와 확정 총액에 차이가 있습니다.");
  if (payroll.some(p => p.depositDifference !== null && p.depositDifference !== BigInt(0))) warnings.push("급여 계산 실수령액과 입력한 입금액의 차이가 있습니다.");
  const linkedIncomeIds = [...ledger.payroll.map(s=>s.incomeId), ...ledger.bonuses.flatMap(b=>b.payments.map(p=>p.incomeId))].filter(Boolean);
  if(new Set(linkedIncomeIds).size < linkedIncomeIds.length) warnings.push("같은 수입 거래를 참조하는 급여 또는 성과급이 있습니다. 같은 지급인지 확인하세요. 현금흐름은 거래별로 한 번 집계합니다.");
  const links = [...payroll.map(p => p.linked), ...bonuses.flatMap(b => b.payments.filter(p => p.state === "지급" && (p.form.includes("현금") || p.linked.status!=="미연결")).map(p => p.linked))];
  if (links.some(l => l.status !== "일치")) warnings.push("급여 또는 지급 회차의 입금 거래 대조 상태를 확인하세요.");
  if (bonuses.some(b => b.payments.some(p => p.paidOn && p.paidOn > asOf))) warnings.push("지급 처리한 회차에 계산 기준일 이후 지급일이 있습니다.");
  if (bonuses.some(b => b.taxYear === null)) warnings.push("세법상 소득 귀속연도가 미확인인 성과급이 있습니다.");
  return {
    version: 1, source: "manual", currency: "KRW", generatedAt: generated.toISOString(), asOf,
    contracts: salaryTimeline(ledger.contracts??[],asOf),
    empty: !ledger.contracts?.length && !ledger.balances.length && !ledger.noDebt && !ledger.transactions.length && !payroll.length && !bonuses.length,
    balances: { assets, debts, noDebtConfirmedOn: ledger.noDebtConfirmedOn, net: assets === null || debts === null ? null : latest.net,
      assessment: assets === null || debts === null ? "미확인 금액 있음" : "등록된 평가액 기준",
      debtStatus: ledger.balances.some(b => b.scope === "debt") ? "부채 기록 있음" : ledger.noDebt ? "무부채 확인" : "미확인",
      byType: [...latest.byType].map(([type, amount]) => ({ type, amount })), evaluations },
    transactionDates: { first: dates.at(0) ?? null, last: dates.at(-1) ?? null },
    monthly: cash.monthly, payroll, bonuses, warnings,
  };
}
export type FinancialSnapshot = ReturnType<typeof financialSnapshot>;
