import {z} from "zod";
import {presets,simulate,type ScenarioGoal} from "../finance/simulation";
import {analyze,analysisQuery,evidenceSchema,formatEvidence} from "../finance/simulation-analysis";
import type {FinancialSnapshot} from "../finance/snapshot";
import {goalTypes} from "../finance/goals";

const preset=z.enum(presets), year=z.number().int().min(1000).max(9999);
const single=z.strictObject({preset});
export const simulationTools={
  get_simulation_summary:{description:"가상 시나리오의 지정 연도 금융자산·구성·저축·손익",input:z.strictObject({preset,year})},
  compare_scenarios:{description:"가상 시나리오 preset에서 other를 뺀 지정 연말 차이와 근거",input:z.strictObject({preset,other:preset,year})},
  get_goal_funding:{description:"가상 시나리오의 목표일 가용액, 부족액과 조건부 지출",input:z.strictObject({preset,goalType:z.enum(["전체",...goalTypes])})},
  get_simulation_assumptions:{description:"선택한 가상 시나리오의 적용 가정",input:single},
  get_simulation_warnings:{description:"선택한 가상 시나리오의 계산 경고 및 제외 조건",input:single},
};
const names={summary:"get_simulation_summary",compare:"compare_scenarios",goals:"get_goal_funding",assumptions:"get_simulation_assumptions",warnings:"get_simulation_warnings"} as const;
export function simulationIntent(text:string,today:string){
  if(!/시나리오|시뮬레이션|목표|주택|결혼|전망|인출 제약/.test(text))return null;
  const q=analysisQuery(text,Number(today.slice(0,4))+1);
  if(!q || q.topic==="current")return null;
  const name=names[q.topic];
  const args:Record<string,string|number>={preset:q.preset};
  if(q.topic==="summary" || q.topic==="compare") args.year=q.year;
  if(q.topic==="compare")args.other=q.other;
  if(q.topic==="goals")args.goalType=q.goalType??"전체";
  const label={summary:"연도별 전망",compare:q.other+" 시나리오와 비교",goals:(q.goalType??"전체")+" 목표 자금",assumptions:"적용 가정",warnings:"계산 경고"}[q.topic];
  return {calls:[{name,args}],prompt:(args.year?args.year+"년 ":"")+q.preset+" 시나리오 "+label};
}

// This fixture has no UID, Firestore reader, user prompt, or configurable source.
export function exampleSimulations(snapshot:FinancialSnapshot){
  const y=Number(snapshot.asOf.slice(0,4));
  const goal:ScenarioGoal={id:"examplegoal000000000",type:"주택 구입 자금",name:"가상 주택 목표",treatment:"expense",priority:"보통",status:"확인",
    amount:200000,targetOn:(y+1)+"-12-31",memo:"",archived:false};
  const runs=presets.map((p,i)=>simulate({preset:p,source:"ledger",startOn:snapshot.asOf,endYear:y+5,manualAssets:null,manualDebt:null,
    cash:15000,investment:30000,locked:25000,cashRate:0,investmentRate:(i-1)*100,lockedRate:0,
    monthlyCash:1000+500*i,monthlyInvestment:800,includesBonus:false,shortagePolicy:"defer",
    items:[{kind:"goal",treatment:"expense",goalId:goal.id!,pool:"liquid"}]},snapshot,[goal]));
  return {runs,goals:[goal]};
}
export function simulationEvidence(name:keyof typeof simulationTools,raw:unknown,snapshot:FinancialSnapshot,example:ReturnType<typeof exampleSimulations>){
  const args=simulationTools[name].input.parse(raw);
  const topic=(Object.keys(names) as (keyof typeof names)[]).find(k=>names[k]===name)!;
  const value=evidenceSchema.parse(analyze(snapshot,example.runs,example.goals,{topic,preset:args.preset,
    year:"year" in args?Number(args.year):Number(snapshot.asOf.slice(0,4))+1,
    other:presets.find(p=>"other" in args && p===args.other)??"보수적",
    goalType:goalTypes.find(t=>"goalType" in args && t===args.goalType)}));
  return {name,asOf:value.asOf,value,status:value.status,basis:value.basis,text:formatEvidence(value)};
}
