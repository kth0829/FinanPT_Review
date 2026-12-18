import { z } from "zod";
import type { FinancialSnapshot } from "./snapshot";
import type { Goal } from "./goals";

export const presets = ["보수적", "기준", "낙관적"] as const;
export type Preset = typeof presets[number];
const amount = z.number().int().nonnegative();
const rate = z.number().int().min(-10000).max(10000);
export const scenarioItem = z.discriminatedUnion("kind", [
  z.strictObject({ kind:z.enum(["saving","bonus","extra","withdraw"]), day:z.iso.date(), amount, pool:z.enum(["cash","investment"]) }),
  z.strictObject({ kind:z.literal("goal"), treatment:z.enum(["expense","assetTarget"]), goalId:z.string().regex(/^[A-Za-z0-9]{20}$/), pool:z.enum(["cash","liquid","total"]) }),
]);
export type ScenarioItem = z.infer<typeof scenarioItem>;
export const scenarioSchema = z.object({
  preset:z.enum(presets), startOn:z.iso.date(), endYear:z.number().int().min(1000).max(9999),
  source:z.enum(["ledger","manual"]), manualAssets:amount.nullable(), manualDebt:amount.nullable(),
  cash:amount, investment:amount, locked:amount, cashRate:rate, investmentRate:rate, lockedRate:rate,
  shortagePolicy:z.enum(["partial","defer"]).default("partial"),
  monthlyCash:amount, monthlyInvestment:amount, includesBonus:z.boolean(), items:z.array(scenarioItem).max(100),
}).superRefine((s,ctx) => {
  const issue = (message:string) => ctx.addIssue({code:"custom",message});
  const year = Number(s.startOn.slice(0,4));
  if (year < 1000 || s.endYear < year || s.endYear > year + 60 || s.startOn >= s.endYear+"-12-31") issue("종료일은 시작일 이후 60년 범위로 입력하세요.");
  if (s.source === "manual" && s.manualAssets === null) issue("가정한 시작 자산을 입력하세요.");
  if (s.source === "ledger" && (s.manualAssets !== null || s.manualDebt !== null)) issue("원장 시작 방식에는 별도 시작액을 입력하지 않습니다.");
  if (s.manualAssets !== null && BigInt(s.cash)+BigInt(s.investment)+BigInt(s.locked)>BigInt(s.manualAssets)) issue("유동성 배분이 시작 자산을 초과합니다.");
  const goals = new Set<string>();
  for (const item of s.items) {
    if (item.kind === "goal") {
      if (item.treatment==="expense" && item.pool==="total") issue("지출에 제약·미분류 자산을 사용할 수 없습니다.");
      if (goals.has(item.goalId)) issue("같은 목표를 두 번 선택할 수 없습니다.");
      goals.add(item.goalId);
    } else if (item.day <= s.startOn || item.day > s.endYear+"-12-31") issue("추가 자금 날짜는 시작일 다음 날부터 종료일까지 입력하세요.");
  }
});
export type Scenario = z.infer<typeof scenarioSchema>;
export type ScenarioGoal = Goal & {id?:string; archived:boolean};
const zero = BigInt(0);
const min = (a:bigint,b:bigint) => a < b ? a : b;
const buckets = ["cash","investment","locked"] as const;
const sums = () => ({cash:zero,investment:zero,locked:zero});
const total = (p:ReturnType<typeof sums> & {unknown:bigint}) => p.cash+p.investment+p.locked+p.unknown;
const utc = (day:string) => Date.parse(day+"T00:00:00Z");
const dayMs = 86400000;

export const simulationPolicy = {
  version:2, rateUnit:"연 명목 금리 bp (1bp = 0.01%)", compounding:"일복리, 해당 연도 실제 일수",
  rounding:"자산별 매일 1원 단위 반올림, 정확한 절반은 0에서 먼 쪽",
  sequence:"시작일 종가 다음 날부터 일초 잔액에 수익 적용 → 월말 저축 → 지정일 유입 → 지정일 유출 → 목표 지출 → 목표 보유액 평가",
  savings:"시작 월 저축은 시작일 다음 날부터 남은 일수 / 달력 일수. 매월 말 자산별 반올림",
  liquidity:"지출은 선택한 현금 또는 현금 후 일반투자 순서. 제약·미분류 자산은 지출 불가. 미분류 수익 0 가정",
  spending:"지출 자금 부족 시 시나리오 설정에 따라 전액 보류 또는 가용액만 조건부 차감. 두 경우 모두 목표 미충족이며 실제 구매 완료를 뜻하지 않음. 같은 날 지출 목표는 저장 순서, 보유 목표는 지출 후 평가. 주택 취득가치는 금융자산에 포함하지 않음",
  debt:"시작 부채 고정 가정. 이자·상환·추가 차입 미계산. 세금·수수료·물가 변동 미반영",
};
function rounded(n:bigint,d:bigint):bigint {
  return n < zero ? -rounded(-n,d) : (n+d/BigInt(2))/d;
}
type Position = ReturnType<typeof sums> & {unknown:bigint};
type Period = {
  period:string; opening:Position; closing:Position; returns:ReturnType<typeof sums>;
  savings:bigint; bonus:bigint; extra:bigint; withdrawal:bigint; goalSpent:bigint; shortfall:bigint;
  assets:bigint; debt:bigint|null; net:bigint|null;
};
function period(key:string, p:Position, debt:bigint|null):Period {
  return {period:key,opening:{...p},closing:{...p},returns:sums(),savings:zero,bonus:zero,extra:zero,withdrawal:zero,
    goalSpent:zero,shortfall:zero,assets:total(p),debt,net:debt === null ? null : total(p)-debt};
}
export function simulate(raw:Scenario,snapshot:FinancialSnapshot,goals:ScenarioGoal[]) {
  const s=scenarioSchema.parse(raw);
  const manual=s.source==="manual";
  const money=(v:number|null) => v===null ? null : BigInt(v);
  const assets=manual ? money(s.manualAssets) : snapshot.balances.assets;
  const debt=manual ? money(s.manualDebt) : snapshot.balances.debts;
  const warnings:string[]=[];
  const blockers:string[]=[];
  if (!manual && s.startOn!==snapshot.asOf) blockers.push("원장 기준일이 달라졌습니다. 시작일과 배분을 다시 확인하세요.");
  if (assets===null) blockers.push("시작 자산 미확인. 평가액을 확인하거나 시나리오 시작액을 직접 입력하세요.");
  const allocated=BigInt(s.cash)+BigInt(s.investment)+BigInt(s.locked);
  if (assets!==null && allocated>assets) blockers.push("유동성 배분이 현재 시작 자산을 초과합니다.");
  if (!manual && new Set(snapshot.balances.evaluations.filter(e=>e.counted).map(e=>e.day)).size>1) warnings.push("원장 평가 기준일이 서로 다릅니다.");
  if (debt===null) warnings.push("부채 미확인으로 순자산을 산출할 수 없습니다.");
  else if (debt>zero) warnings.push("부채를 고정한 조건부 순자산입니다. 상환과 이자 비용을 반영하지 않았습니다.");
  const choices = s.items.flatMap(i => i.kind==="goal" ? [{index:goals.findIndex(g=>g.id===i.goalId),pool:i.pool, intendedTreatment:i.treatment}] : []);
  const selected=choices.map(c=>{
    const g=goals[c.index];
    let reason:string|null=null;
    if (!g || g.archived || g.status!=="확인" || g.amount===null || !g.targetOn) reason="목표 미확인 또는 보관";
    else if(g.treatment!==c.intendedTreatment) reason="목표 용도가 변경되었습니다. 지출 적용 여부를 다시 확인하세요.";
    else if(g.targetOn<=s.startOn || g.targetOn>s.endYear+"-12-31") reason="계산 기간 밖";
    else if(g.treatment==="expense" && c.pool==="total") reason="지출 목표의 가용 자산 범위를 다시 선택하세요.";
    if(reason) warnings.push(reason);
    return {goalIndex:c.index<0?null:c.index, selectedTreatment:c.intendedTreatment, treatment:g?.treatment??null, day:g?.targetOn??null,
      amount:money(g?.amount??null),pool:c.pool,reason};
  });
  const flows=s.items.flatMap(i=>i.kind==="goal"?[]:[{kind:i.kind,day:i.day,pool:i.pool,amount:BigInt(i.amount)}]);
  const inputs={startOn:s.startOn,snapshotAsOf:snapshot.asOf,source:s.source,assets,debt,
    evaluations:manual?[]:snapshot.balances.evaluations.map(e=>({day:e.day,counted:e.counted})),
    allocation:{cash:BigInt(s.cash),investment:BigInt(s.investment),locked:BigInt(s.locked),unknown:assets===null || assets<allocated?null:assets-allocated}};
  const assumptions={preset:s.preset,shortagePolicy:s.shortagePolicy,endYear:s.endYear,rates:{cash:s.cashRate,investment:s.investmentRate,locked:s.lockedRate},
    monthlyCash:BigInt(s.monthlyCash),monthlyInvestment:BigInt(s.monthlyInvestment),includesBonus:s.includesBonus,flows,goals:selected};
  const months:Period[]=[], years:Period[]=[];
  type Event = {day:string;kind:string;requested:bigint;applied:bigint;shortfall:bigint;pool:string;before:bigint;after:bigint};
  const events:Event[]=[];
  type Assessment = {day:string;goalIndex:number|null;met:boolean;outcome:string;beforeBalances:Position;available:bigint;amount:bigint;shortfall:bigint;surplus:bigint;spent:bigint;before:bigint;after:bigint};
  const assessments:Assessment[]=[];
  if(!blockers.length && inputs.allocation.unknown!==null){
    const p:Position={...inputs.allocation,unknown:inputs.allocation.unknown};
    const end=utc(s.endYear+"-12-31");
    let month:Period | undefined,year:Period | undefined;
    for(let stamp=utc(s.startOn)+dayMs;stamp<=end;stamp+=dayMs){
      const date=new Date(stamp),day=date.toISOString().slice(0,10),y=date.getUTCFullYear(),m=date.getUTCMonth();
      if (!year || year.period!==String(y)) {year=period(String(y),p,debt);years.push(year);}
      if (!month || month.period!==day.slice(0,7)) {month=period(day.slice(0,7),p,debt);months.push(month);}
      const periods=[month,year];
      const daysInYear=(Date.UTC(y+1,0,1)-Date.UTC(y,0,1))/dayMs;
      for(const k of buckets){
        const gain=rounded(p[k]*BigInt(assumptions.rates[k]),BigInt(daysInYear*10000));
        p[k]+=gain;
        for(const row of periods) row.returns[k]+=gain;
      }
      const daysInMonth=new Date(Date.UTC(y,m+1,0)).getUTCDate();
      if(date.getUTCDate()===daysInMonth){
        const days=daysInMonth-(day.slice(0,7)===s.startOn.slice(0,7)?Number(s.startOn.slice(8)):0);
        for(const [k,value] of [["cash",s.monthlyCash],["investment",s.monthlyInvestment]] as const){
          const add=rounded(BigInt(value)*BigInt(days),BigInt(daysInMonth));
          p[k]+=add;
          for(const row of periods) row.savings+=add;
        }
      }
      const dated=flows.filter(f=>f.day===day);
      for(const f of [...dated.filter(f=>f.kind!=="withdraw"),...dated.filter(f=>f.kind==="withdraw")]){
        const before=total(p);
        const applied=f.kind==="withdraw"?min(p[f.pool],f.amount):f.kind==="bonus" && s.includesBonus?zero:f.amount;
        const shortfall=f.kind==="withdraw"?f.amount-applied:zero;
        p[f.pool]+=f.kind==="withdraw"?-applied:applied;
        for(const row of periods){row[f.kind==="withdraw"?"withdrawal":f.kind==="saving"?"savings":f.kind]+=applied;row.shortfall+=shortfall;}
        events.push({...f,requested:f.amount,applied,shortfall,before,after:total(p)});
      }
      const due=selected.filter(g=>!g.reason && g.day===day);
      for(const g of [...due.filter(g=>g.treatment==="expense"),...due.filter(g=>g.treatment==="assetTarget")]){
        const before=total(p),amount=g.amount!;
        const available=g.pool==="total"?before:g.pool==="liquid"?p.cash+p.investment:p.cash;
        const availableUsed=min(available,amount);
        const shortfall=amount-availableUsed;
        const defer=g.treatment==="expense" && shortfall>zero && s.shortagePolicy==="defer";
        const spent=g.treatment==="expense" && !defer ? availableUsed : zero;
        const beforeBalances={...p};
        const outcome=g.treatment==="assetTarget" ? (shortfall===zero?"보유액 충족":"보유액 부족") :
          shortfall===zero ? "전액 지출 가정" : defer ? "자금 부족 · 지출 보류" : "목표 미충족 · 가용액만 조건부 차감";
        const cashUsed=min(p.cash,spent);
        p.cash-=cashUsed; p.investment-=spent-cashUsed;
        assessments.push({day,goalIndex:g.goalIndex,met:shortfall===zero,outcome,beforeBalances,amount,available,shortfall,surplus:available-availableUsed,spent,before,after:total(p)});
        for(const row of periods){row.goalSpent+=spent;if(g.treatment==="expense") row.shortfall+=shortfall;}
      }
      if(date.getUTCDate()===daysInMonth){
        for(const row of periods){row.closing={...p};row.assets=total(p);row.net=debt===null?null:row.assets-debt;}
      }
    }
  }
  return {preset:s.preset,status:blockers.length?"blocked":"calculated",inputs,assumptions,intermediateValues:{months,events},
    annualResults:years,finalResult:years.at(-1)??null,assessments,warnings:[...new Set([...blockers,...warnings])]};
}
export type Simulation = ReturnType<typeof simulate>;
