import {z} from "zod";
import type {FinancialSnapshot} from "./snapshot";
import {goalTypes} from "./goals";
import {simulationPolicy,type Preset,type ScenarioGoal,type Simulation} from "./simulation";

export const analysisTopics = {current:"현재 금융 현황",summary:"연도별 전망",compare:"시나리오 비교",goals:"목표 자금",assumptions:"적용 가정",warnings:"계산 경고"};
export type Topic = keyof typeof analysisTopics;
export type AnalysisQuery = {topic:Topic; preset:Preset; other:Preset; year:number; goalType?:typeof goalTypes[number]};
export const evidenceSchema=z.strictObject({
  title:z.string(), asOf:z.iso.date(), basis:z.string(), status:z.string(),
  facts:z.array(z.strictObject({label:z.string(), unit:z.enum(["원","bp"]), value:z.string().regex(/^-?\d+$/).nullable()})),
  notes:z.array(z.string()),
});
export type AnalysisEvidence=z.infer<typeof evidenceSchema>;
const fact=(label:string,value:bigint|number|null,unit:"원"|"bp"="원")=>({label,unit,value:value===null?null:String(value)});
const poolNames={cash:"현금성",liquid:"현금성 + 일반 투자",total:"총 금융자산"};

export function formatEvidence(e:AnalysisEvidence) {
  const facts=e.facts.map(f=>f.label+" "+(f.value===null?"미확인":BigInt(f.value).toLocaleString("ko-KR")+f.unit));
  return [e.title+" · "+e.status,...facts,...e.notes].join("\n");
}

export function analysisQuery(text:string, fallbackYear:number, preset:Preset="기준"):AnalysisQuery|null {
  const matches=[...text.matchAll(/보수적|기준(?=\s*(?:시나리오|와|과|대비|대\s|$))|낙관적/g)].map(m=>m[0] as Preset);
  const selected=matches[0]??preset;
  const year=Number(/(?:^|\D)(\d{4})(?:년|(?=\s|$))/.exec(text)?.[1]??fallbackYear);
  const topic:Topic|null=/차이|비교|대비/.test(text)?"compare":/미반영|경고|한계|제외|반영되지|적용되지/.test(text)?"warnings":
    /목표|주택|결혼|부족|가용/.test(text)?"goals":/가정|수익률|인출|유동성/.test(text)?"assumptions":
    /현재|현재 금융 현황/.test(text)?"current":/시뮬레이션|시나리오|예상|전망|저축|손익/.test(text)?"summary":/순자산|총자산/.test(text)?"current":null;
  if(!topic)return null;
  return {topic,year,preset:selected,other:matches.find(p=>p!==selected)??(selected==="보수적"?"기준":"보수적"),
    goalType:/주택/.test(text)?"주택 구입 자금":/결혼/.test(text)?"결혼 자금":undefined};
}

export function analyze(snapshot:FinancialSnapshot,runs:Simulation[],goals:ScenarioGoal[],q:AnalysisQuery):AnalysisEvidence {
  const run=runs.find(r=>r.preset===q.preset),row=run?.annualResults.find(y=>y.period===String(q.year));
  const e:AnalysisEvidence={title:analysisTopics[q.topic],asOf:snapshot.asOf,status:"조건부 계산",basis:"simulate v"+simulationPolicy.version,facts:[],notes:[]};
  if(q.topic==="current"){
    const b=snapshot.balances;
    return {...e,basis:"financialSnapshot · 등록 평가액 및 확인 부채",status:b.assessment,
      facts:[fact("현재 금융자산",b.assets),fact("현재 부채",b.debts),fact("현재 순자산",b.net)],notes:snapshot.warnings};
  }
  e.title=q.preset+" · "+e.title;
  if(!run)return {...e,status:"저장된 시나리오 없음",notes:["해당 시나리오의 가정을 저장하세요."]};
  e.notes.push(...run.warnings);
  if(q.topic==="warnings"){
    e.notes.push(simulationPolicy.debt,simulationPolicy.liquidity,simulationPolicy.spending,"수익률과 세후 유입은 사용자 가정이며 시장 전망이나 재무 조언이 아닙니다.");
    return {...e,status:run.status==="blocked"?"계산 보류":"조건 및 제외 항목"};
  }
  if(q.topic==="assumptions"){
    const a=run.assumptions;
    e.notes.push("시작 "+run.inputs.startOn+" · "+(run.inputs.source==="manual"?"별도 시작액 가정":"원장 평가액")+" · 종료 "+a.endYear+"년",
      a.includesBonus?"성과급이 정기 저축에 포함되어 추가 합산하지 않습니다.":"성과급은 지정한 세후 유입액만 별도 반영합니다.",
      a.shortagePolicy==="defer"?"부족한 지출은 전액 보류합니다.":"부족하면 가용액만 조건부 차감합니다.",simulationPolicy.compounding,simulationPolicy.rounding);
    e.facts.push(fact("시작 자산",run.inputs.assets),fact("월 현금 저축",a.monthlyCash),fact("월 투자",a.monthlyInvestment),
      fact("현금 연 금리",a.rates.cash,"bp"),fact("투자 연 금리",a.rates.investment,"bp"),fact("제약 자산 연 금리",a.rates.locked,"bp"));
    return e;
  }
  if(run.status==="blocked")return {...e,status:"계산 보류"};
  if(q.topic==="goals"){
    e.basis+=" · 목표일의 지출 전 가용액과 목표액 비교";
    e.notes.push(simulationPolicy.liquidity,"자금 충족은 결혼·주택 취득이 실제로 완료되었다는 뜻이 아닙니다.");
    const choices=run.assumptions.goals.filter(c=>!q.goalType || goals[c.goalIndex??-1]?.type===q.goalType);
    if(!choices.length)return {...e,status:"선택한 목표 없음"};
    for(const c of choices){
      const prefix=c.goalIndex===null?"연결 목표 없음":"목표 "+(c.goalIndex+1)+" "+(goals[c.goalIndex]?.type??"");
      const a=run.assessments.find(g=>g.goalIndex===c.goalIndex);
      e.notes.push(prefix+" · "+(c.day??"기한 미확인")+" · "+poolNames[c.pool]+" · "+(c.reason??a?.outcome??"미평가"));
      if(a)e.facts.push(fact(prefix+" 목표액",a.amount),fact(prefix+" 가용액",a.available),fact(prefix+" 부족액",a.shortfall),
        fact(prefix+" 가정 차감액",a.spent),fact(prefix+" 제약 자산",a.beforeBalances.locked),fact(prefix+" 미분류 자산",a.beforeBalances.unknown));
    }
    return e;
  }
  e.title=q.year+"년 "+e.title;
  if(!row)return {...e,status:"해당 연도 결과 없음"};
  if(q.topic==="compare"){
    const second=runs.find(r=>r.preset===q.other), b=second?.annualResults.find(y=>y.period===row.period);
    e.title=q.year+"년 "+q.preset+" − "+q.other;
    if(!second || !b)return {...e,status:q.other+" 비교 자료 없음",notes:[...e.notes,...(second?.warnings??[])]};
    const gains=(r:typeof row)=>r.returns.cash+r.returns.investment+r.returns.locked;
    const opening=(r:typeof row)=>r.opening.cash+r.opening.investment+r.opening.locked+r.opening.unknown;
    e.basis+=" · 같은 연말 금융자산 차이. 기초 차이 + 순유입 차이 + 손익 차이 − 목표 지출 차이";
    e.facts.push(fact(q.preset+" 연말 금융자산",row.assets),fact(q.other+" 연말 금융자산",b.assets),fact("연말 차이",row.assets-b.assets),
      fact("기초 차이",opening(row)-opening(b)),fact("저축 차이",row.savings-b.savings),fact("성과급 차이",row.bonus-b.bonus),
      fact("기타 순유입 차이",row.extra-row.withdrawal-b.extra+b.withdrawal),fact("손익 차이",gains(row)-gains(b)),fact("목표 지출 차이",row.goalSpent-b.goalSpent));
    if(second.inputs.startOn!==run.inputs.startOn || second.inputs.source!==run.inputs.source)e.notes.push("시작일 또는 시작 금액의 출처가 서로 다릅니다.");
    e.notes.push(...second.warnings.filter(message=>!e.notes.includes(message)));
    return e;
  }
  e.basis+=" · 연말 금융자산 = 현금성 + 일반 투자 + 인출 제약 + 미분류";
  e.facts.push(fact("연말 금융자산",row.assets),fact("조건부 순자산",row.net),fact("연간 저축·투자금",row.savings),
    fact("현금성 손익",row.returns.cash),fact("일반 투자 손익",row.returns.investment),fact("제약 자산 손익",row.returns.locked),
    fact("연말 현금성",row.closing.cash),fact("연말 일반 투자",row.closing.investment),fact("연말 인출 제약",row.closing.locked),fact("연말 미분류",row.closing.unknown));
  return e;
}

// Only selected scenarios participate in an export. Goal references are file-local ordinals.
export function reportAnalysis(snapshot:FinancialSnapshot,runs:Simulation[],goals:ScenarioGoal[]) {
  const explain=(topic:Topic,preset:Preset,year:number,other:Preset="기준")=>analyze(snapshot,runs,goals,{topic,preset,year,other});
  const evidence=[explain("current","기준",Number(snapshot.asOf.slice(0,4)))];
  for(const [i,r] of runs.entries()){
    for(const topic of ["goals","assumptions","warnings"] as const)evidence.push(explain(topic,r.preset,r.assumptions.endYear));
    for(const y of r.annualResults){
      evidence.push(explain("summary",r.preset,Number(y.period)));
      for(const other of runs.slice(0,i)) if(other.annualResults.some(v=>v.period===y.period))
        evidence.push(explain("compare",r.preset,Number(y.period),other.preset));
    }
  }
  return {feature:"localAnalysis",version:1,source:"user-ledger-and-saved-assumptions",method:"결정론적 계산 근거 설명",generatedAt:snapshot.generatedAt,evidence};
}
