import { simulationTools,simulationEvidence,type exampleSimulations } from "./simulation-tools";
import { z } from "zod";
import { assets, type Balance } from "../finance/balances";
import { type ManualTransaction } from "../finance/transactions";
import { forms, kinds, statuses, type Bonus } from "../finance/bonuses";

import { financialSnapshot, type FinancialSnapshot } from "../finance/snapshot";

export interface FinanceReader {
  balances(): Promise<Balance[]>;
  noDebt(): Promise<boolean>;
  transactions(): Promise<(ManualTransaction & {id: string})[]>;
  bonuses(): Promise<Bonus[]>;
}
const noArgs = z.strictObject({});
const monthArgs = z.strictObject({month:z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)});
const yearArgs = z.strictObject({year:z.number().int().min(1000).max(9999)});
export const toolSpecs = {
  ...simulationTools,
  get_financial_summary: {description:"현재 총자산·부채·순자산 요약", input:noArgs},
  get_asset_breakdown: {description:"현재 자산 유형별 원화 금액", input:noArgs},
  get_monthly_cashflow: {description:"지정한 달(YYYY-MM)의 실제 수입·지출과 순현금흐름", input:monthArgs},
  get_bonus_schedule: {description:"지정한 예정·실제 지급연도의 성과급 일정", input:yearArgs},
  calculate_net_worth: {description:"현재 순자산 계산 및 근거", input:noArgs},
};
export type ToolName = keyof typeof toolSpecs;
const krw = z.string().regex(/^-?\d+$/).nullable();
const day = z.iso.date();
const totalsSchema = z.strictObject({assets:krw, debts:krw, net:krw, earliest:day.nullable(), latest:day.nullable()});
const mixSchema = z.array(z.strictObject({category:z.enum(assets), amount:krw, registered:krw, earliest:day, latest:day}));
const flowSchema = z.strictObject({month:monthArgs.shape.month, income:krw, expense:krw, net:krw});
const scheduleSchema = z.array(z.strictObject({
  day, kind:z.enum(kinds), form:z.enum(forms), phase:z.enum(["예정","실제"]), state:z.enum(["예정","지급","취소"]),
  status:z.enum(statuses), performanceYear:yearArgs.shape.year, taxYear:yearArgs.shape.year.nullable(),
  estimated:krw, confirmed:krw, planned:krw, gross:krw, net:krw, receiptValue:krw,
}));
const stringWon = (n:bigint|null) => n === null ? null : String(n);
const display = (s:string|null) => s === null ? "미확인" : BigInt(s).toLocaleString("ko-KR")+"원";

export async function loadToolSnapshot(reader: FinanceReader, generated: Date) {
  const [balances, noDebt, transactions, bonuses] = await Promise.all([
    reader.balances(), reader.noDebt(), reader.transactions(), reader.bonuses(),
  ]);
  // These five tools do not use payslip details or the no-debt confirmation date.
  return financialSnapshot({ balances, noDebt, transactions, bonuses, payroll: [], noDebtConfirmedOn: null }, generated);
}

function projectTool(name: ToolName, args: unknown, snapshot: FinancialSnapshot) {
  const asOf = day.parse(snapshot.asOf);
  if (name === "get_monthly_cashflow") {
    const {month} = monthArgs.parse(args);
    const row = snapshot.monthly.find(m => m.month === month);
    const value = flowSchema.parse({month, income:stringWon(row?.income ?? null), expense:stringWon(row?.expense ?? null), net:stringWon(row?.net ?? null)});
    return {name,asOf,value,status:row ? "입력 거래 기준" : "거래 미확인",basis:"거래일 기준 수입 − 소비 지출. 이체 제외",text:month+" 수입 "+display(value.income)+", 지출 "+display(value.expense)+", 순현금흐름 "+display(value.net)};
  }
  if (name === "get_bonus_schedule") {
    const {year} = yearArgs.parse(args);
    const rows = snapshot.bonuses.flatMap(b => {
      const common = { kind:b.kind, status:b.status, performanceYear:b.performanceYear, taxYear:b.taxYear,
        estimated:stringWon(b.estimated), confirmed:stringWon(b.confirmed) };
      if (!b.payments.length) return b.schedule.map(e => ({...common, ...e, planned:null, gross:null, net:null, receiptValue:null}));
      return b.payments.flatMap(p => {
        const amounts = { ...common, form:p.form, state:p.state, planned:stringWon(p.planned),
          gross:stringWon(p.gross), net:stringWon(p.net), receiptValue:stringWon(p.receiptValue) };
        return [...(p.plannedOn ? [{ ...amounts, day:p.plannedOn, phase:"예정" }] : []),
          ...(p.paidOn ? [{ ...amounts, day:p.paidOn, phase:"실제" }] : [])];
      });
    }).filter(e => e.day.startsWith(year+"-")).sort((a,b) => a.day.localeCompare(b.day));
    const value = scheduleSchema.parse(rows);
    return {name,asOf,value,status:value.length ? "기록된 일정 · 미확인 금액은 별도 표시" : "기록 없음",
      basis:"예정·실제 지급연도 기준. 자산이나 현금흐름에 가산하지 않음",
      text:year+"년 · "+(value.map(p => p.day+" "+p.kind+" "+p.form+" "+p.phase+" ("+p.state+") · 예상 총액 "+display(p.estimated)+", 확정 총액 "+display(p.confirmed)+", 회차 예정 "+display(p.planned)+", 실제 세전 "+display(p.gross)+", 실수령 "+display(p.net)).join("\n") || "기록 없음")};
  }
  noArgs.parse(args);
  const {balances} = snapshot;
  const dates = balances.evaluations.filter(e => e.counted).map(e => e.day).sort();
  const status = [balances.assessment, ...snapshot.warnings.filter(w => /평가|부채|현재 자산/.test(w))].join(" · ");
  if (name === "get_asset_breakdown") {
    const value = mixSchema.parse(balances.byType.map(t => {
      const days = balances.evaluations.filter(e => e.counted && e.type === t.type).map(e => e.day).sort();
      const latest = days.at(-1)!;
      return {category:t.type, registered:stringWon(t.amount), amount:latest > asOf ? null : stringWon(t.amount), earliest:days[0], latest};
    }));
    return {name,asOf,value,status,basis:"마지막 등록 평가액. 계좌에 포함된 종목은 중복 제외",
      text:(value.map(v=>v.category+" "+display(v.amount)+" ("+v.earliest+" ~ "+v.latest+", 마지막 등록액 "+display(v.registered)+")").join(", ") || "등록 자산 없음")+" · "+status};
  }
  const value = totalsSchema.parse({assets:stringWon(balances.assets), debts:stringWon(balances.debts), net:stringWon(balances.net),
    earliest:dates[0]??null, latest:dates.at(-1)??null});
  const basis = "등록 총자산 − 확인 부채. 계좌·보유 종목 중복 제외";
  return {name,asOf,value,status,basis,text:"총자산 "+display(value.assets)+", 부채 "+display(value.debts)+", 순자산 "+display(value.net)+(value.latest ? " (평가 기준일 "+value.earliest+" ~ "+value.latest+")" : "")+" · "+status};
}
const metadataSchema = z.object({ name:z.enum(Object.keys(toolSpecs) as [ToolName,...ToolName[]]), asOf:day,
  basis:z.string().min(1), status:z.string().min(1), text:z.string().min(1) });

export function executeTool(name:ToolName,args:unknown,snapshot:FinancialSnapshot,example?:ReturnType<typeof exampleSimulations>) {
  if(Object.hasOwn(simulationTools,name)){
    if(!example) throw new Error("가상 시나리오가 필요합니다.");
    const result=simulationEvidence(name as keyof typeof simulationTools,args,snapshot,example);
    metadataSchema.parse(result);
    return result;
  }
  const evidence=projectTool(name,args,snapshot);
  metadataSchema.parse(evidence);
  return evidence;
}
export type Evidence = ReturnType<typeof executeTool>;
