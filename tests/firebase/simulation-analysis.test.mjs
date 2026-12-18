import {it,expect} from "vitest";
import {financialSnapshot} from "../../src/lib/finance/snapshot";
import {simulate} from "../../src/lib/finance/simulation";
import {analyze,analysisQuery,formatEvidence} from "../../src/lib/finance/simulation-analysis";
import {makeReview,reviewMarkdown} from "../../src/lib/finance/review-report";
import {mockProvider} from "../../src/lib/agent/mock";
import {answerQuestion} from "../../src/lib/agent/orchestrator";

const date=new Date("2029-12-30T02:00:00Z");
const ledger={balances:[],payroll:[],bonuses:[],transactions:[],noDebt:false,noDebtConfirmedOn:null};
const snapshot=financialSnapshot(ledger,date);
const goal={id:"g".repeat(20),name:"private-home",type:"주택 구입 자금",treatment:"expense",status:"확인",amount:500,targetOn:"2029-12-31",archived:false,priority:"보통",memo:""};
const base={preset:"기준",source:"manual",startOn:"2029-12-30",endYear:2030,cash:100,investment:50,locked:500,manualAssets:900,
  manualDebt:null,cashRate:0,lockedRate:0,investmentRate:0,monthlyCash:0,monthlyInvestment:0,includesBonus:false,items:[{kind:"goal",goalId:goal.id,treatment:"expense",pool:"liquid"}]};
const query=(topic,extra={})=>({topic,preset:"기준",other:"보수적",year:2030,...extra});
it("distinguishes deferred, partial legacy and fully funded expenses without implying purchase completion",()=>{
  const legacy=simulate(base,snapshot,[goal]),defer=simulate({...base,shortagePolicy:"defer"},snapshot,[goal]);
  expect(legacy.assessments[0]).toMatchObject({met:false,spent:150n,shortfall:350n,after:750n,outcome:"목표 미충족 · 가용액만 조건부 차감"});
  expect(defer.assessments[0]).toMatchObject({met:false,spent:0n,shortfall:350n,after:900n,outcome:"자금 부족 · 지출 보류"});
  expect(simulate({...base,shortagePolicy:"defer"},snapshot,[{...goal,amount:100}]).assessments[0]).toMatchObject({met:true,spent:100n});
  expect(analyze(snapshot,[defer],[goal],query("goals")).notes.join(" ")).toMatch(/실제로 완료.*아닙니다/);
});
it("explains matching years exactly and preserves unknown, unselected, and blocked cases",()=>{
  const a=simulate({...base,shortagePolicy:"defer"},snapshot,[goal]),b=simulate({...base,preset:"보수적"},snapshot,[goal]);
  const diff=analyze(snapshot,[a,b],[goal],query("compare"));
  expect(diff.facts.find(f=>f.label==="연말 차이").value).toBe("150");
  expect(analyze(snapshot,[],[],query("current")).facts.every(f=>f.value===null)).toBe(true);
  expect(analyze(snapshot,[a],[],query("compare")).status).toContain("자료 없음");
  expect(analyze(snapshot,[a],[],query("summary",{year:2040})).status).toContain("결과 없음");
  expect(analyze(snapshot,[{...a,status:"blocked",warnings:["평가 미확인"]}],[],query("summary"))).toMatchObject({status:"계산 보류",facts:[],notes:["평가 미확인"]});
  expect(analysisQuery("2030년 낙관적 시나리오와 기준 시나리오 비교",2029)).toMatchObject({topic:"compare",preset:"낙관적",other:"기준",year:2030});
  expect(analysisQuery("어떤 자산은 주택 구입에 사용할 수 없나요?",2030)).toMatchObject({topic:"goals",goalType:"주택 구입 자금"});
  const report=makeReview(ledger,date,[goal],[],[{...base,shortagePolicy:"defer"}]);
  expect(report.localAnalysis.evidence.find(e=>e.title===analyze(snapshot,[a],[goal],query("goals")).title)).toEqual(analyze(snapshot,[a],[goal],query("goals")));
  expect(reviewMarkdown(report)).not.toContain(goal.name);
  expect(makeReview(ledger,date,[goal],[],[],false).localAnalysis).toBeNull();
});
it.each([
  ["2030년 기준 시나리오 전망","get_simulation_summary"],["2030년 기준 시나리오와 보수적 시나리오 비교","compare_scenarios"],
  ["기준 시나리오 주택 목표 자금","get_goal_funding"],["기준 시나리오 적용 가정","get_simulation_assumptions"],["기준 시나리오 계산 경고","get_simulation_warnings"],
])("sends canonical synthetic evidence only for %s",async(question,name)=>{
  let sent;
  const provider={model:"test",async start(prompt,today){
    expect(prompt).not.toMatch(/private-home|real-uid|987654321/);
    const session=await mockProvider.start(prompt,today);
    return {...session,async finish(results){sent=results;return "허위 수익 987654321원";}};
  }};
  const r=await answerQuestion(provider,{provider:"mock",source:"example",question:question+" private-home real-uid 987654321",consent:false},date);
  expect(r.evidence[0]).toMatchObject({name,source:"가상 데이터",success:true});
  expect(r.answer).toBe(formatEvidence(sent[0].response.syntheticResult));
  expect(JSON.stringify(sent)).not.toMatch(/private-home|real-uid|987654321/);
});
