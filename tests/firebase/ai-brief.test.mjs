import { describe, expect, it } from "vitest";
import { aiBriefMarkdown } from "../../src/lib/finance/ai-brief";
import { makeReview, reviewMarkdown } from "../../src/lib/finance/review-report";

const asOf = new Date("2030-12-31T03:00:00Z");
const hidden = "private-fixture@example.invalid";
const goal = { id:"g".repeat(20),type:"결혼 자금",amount:2000000,targetOn:"2032-06-30",status:"확인",
  treatment:"expense",priority:"높음",archived:false,name:hidden,memo:hidden };
const goals = [goal,{...goal,id:"z".repeat(20),archived:true}];
const account = {scope:"account",category:"예금",parentId:"",id:"a".repeat(20),amount:30000000,asOf:"2030-12-31",name:hidden};
const ledger = { balances:[account,{...account,id:"h".repeat(20),category:"ETF",scope:"holding",parentId:account.id,amount:123}],
  noDebt:true,noDebtConfirmedOn:"2030-12-31",transactions:[],
  payroll:[{period:"2030-11",paidOn:null,scheduledOn:"2030-11-25",deposit:null,incomeId:"",taxYear:null,
    lines:[{label:hidden,group:"earnings",amount:110},{label:hidden,group:"deductions",amount:3},{label:hidden,group:"separate",amount:7}],
    taxReferences:{hiwell:0,farm:6},memo:hidden}],
  bonuses:[{kind:"PS",status:"예상",performanceYear:2030,taxYear:null,form:"이연 현금",plannedOn:"2031-02-15",
    estimated:10000000,confirmed:null,payments:[],memo:hidden}] };
const base = {preset:"기준",source:"ledger",startOn:"2030-12-31",endYear:2033,manualAssets:null,manualDebt:null,
  cash:30000000,investment:0,locked:0,monthlyCash:0,monthlyInvestment:0,cashRate:0,investmentRate:0,lockedRate:0,
  includesBonus:false,items:[{kind:"goal",goalId:goal.id,treatment:"expense",pool:"cash"}]};
const bonus = {kind:"bonus",day:"2031-02-15",pool:"cash",amount:5000000};
const optimistic = {...base,preset:"낙관적",items:[...base.items,bonus]};
const full = makeReview(ledger,asOf,goals,[],[base,optimistic]);
const brief = aiBriefMarkdown(full,"synthetic");
const json = text => JSON.parse(text.split("```json\n")[1].split("\n```")[0]);
const section = (text,heading) => text.split(heading)[1].split("\n## ")[0];

describe("AI brief from the same deterministic review inputs",()=>{
  it("compares final assets with the comprehensive report and includes the five-million difference exactly once",()=>{
    const comprehensive=json(reviewMarkdown(full));
    expect(json(brief).finals.map(f=>f.assets)).toEqual(["28000000","33000000"]);
    expect(json(brief).finals.map(f=>f.net)).toEqual(comprehensive.simulation.finalResult.map(f=>f.lastYear.net));
    expect(comprehensive.simulation.finalResult.map(f=>f.lastYear.assets)).toEqual(["28000000","33000000"]);
    expect(json(brief).comparisons).toEqual([{from:"기준",to:"낙관적",difference:"5000000"}]);
    expect(comprehensive.localAnalysis.evidence.flatMap(e=>e.facts)).toContainEqual(expect.objectContaining({label:"연말 차이",value:"5000000"}));
    expect(brief).toContain("| 기준 | 낙관적 | 5,000,000원 |");
    expect(brief).toContain("| 2031-02-15 | 세후 성과급 | 현금 | 5,000,000원 | 5,000,000원 | 0원 |");
    expect(brief).toContain("| 2032 | 33,000,000원 | 0원 | 33,000,000원 |");
    expect(brief).toContain("2032-06-30 | 현금 | 전액 지출 가정 | 35,000,000원 | 0원 | 2,000,000원");
  });
  it("identifies recorded salary, noncash tax references and the forecast gross award separately",()=>{
    expect(brief).toContain("| 2030-11 | 110원 | 3원 | 7원 | 100원 | 2030-11-25 | 미확인 | 미확인 | 미연결 | 미확인 | 0원 / 6원 |");
    expect(brief).toContain("| 2030 | 0 | 미확인 | 미확인 | 미확인 | 미확인 | 미확인 |");
    expect(brief).toContain("| 1 | PS | 예상 | 2030 | 미확인 | 10,000,000원 | 미확인 | 2031-02-15 | 이연 현금 | 미확인 |");
  });
  it("preserves distinct equal goals, privacy, source labels and account inclusion",()=>{
    expect(json(brief)).toMatchObject({source:"synthetic",assets:"30000000",debts:"0",net:"30000000"});
    expect(brief).toContain("계좌 1에 포함 · 중복 제외");
    expect(brief).toContain("| 목표 1 | 결혼 자금 | 2,000,000원 | 2032-06-30 | 일시 지출 | 높음 | 확인 | 활성 | 기준, 낙관적 |");
    expect(brief).toContain("| 목표 2 | 결혼 자금 | 2,000,000원 | 2032-06-30 | 일시 지출 | 높음 | 확인 | 보관 | 선택 없음 |");
    const chat = {...full,agent:{...full.agent,turns:[{question:hidden,answer:hidden}]}};
    for(const secret of [hidden,account.id,goal.id,goals[1].id]) expect(aiBriefMarkdown(chat)).not.toContain(secret);
    expect(json(aiBriefMarkdown(chat)).source).toBe("unspecified");
  });
  it("keeps held future valuations out of current totals, including in blocked runs",()=>{
    const future={...account,id:"future",asOf:"2031-01-15",amount:100};
    const held=aiBriefMarkdown(makeReview({...ledger,balances:[...ledger.balances,future]},asOf,goals,[],[optimistic]));
    expect(json(held)).toMatchObject({assets:null,debts:"0",net:null,finals:[{assets:null,net:null,status:"blocked"}]});
    expect(held).toContain("| 예금 | 30,000,000원 | 100원 |");
    expect(held).toContain("평가 기준일이 서로 다릅니다");
    expect(held).toContain("세후 성과급 | 현금 | 5,000,000원 | 계산 보류");
  });
  it("preserves installment state, noncash receipts, and an unapplied bonus already included in savings",()=>{
    const payment={state:"지급",form:"주식",paidOn:"2030-12-20",plannedOn:null,planned:null,gross:20,net:null,receiptValue:20,withholding:0,deductions:null,quantity:"1",incomeId:""};
    const award={...ledger.bonuses[0],kind:"PI",status:"부분 지급",confirmed:100,payments:[payment,{...payment,state:"예정",form:"이연 현금",paidOn:null,plannedOn:"2031-03-01",planned:80,receiptValue:null,gross:null,withholding:null}]};
    const md=aiBriefMarkdown(makeReview({...ledger,bonuses:[award]},asOf,goals,[],[{...optimistic,includesBonus:true}]));
    expect(md).toContain("| 1·1 | 지급 | 주식 | 미확인 | 2030-12-20 | 미확인 | 20원 | 0원 | 미확인 | 미확인 | 20원 |");
    expect(md).toContain("| 1·2 | 예정 | 이연 현금 | 2031-03-01 | 미확인 | 80원 |");
    expect(md).toContain("5,000,000원 | 0원 | 0원");
    expect(json(md).finals[0].assets).toBe("28000000");
  });
  it("keeps zero and unknown separate, without truncating large amounts or populated years",()=>{
    const large={...account,amount:Number.MAX_SAFE_INTEGER};
    const md=aiBriefMarkdown(makeReview({...ledger,balances:[large,{...large,id:"second"}],noDebt:false},asOf,goals));
    expect(json(md)).toMatchObject({assets:"18014398509481982",debts:null,net:null});
    expect(section(brief,"### 기준 · 조건부 계산")).toContain("2033 | 28,000,000원");
  });
  it("retains every goal when the recommended size is exceeded",()=>{
    const many=Array.from({length:350},(_,i)=>({...goal,id:String(i).padStart(20,"0")}));
    const md=aiBriefMarkdown(makeReview(ledger,asOf,many));
    expect(md.split("\n").filter(line=>line.startsWith("| 목표 ") && line.includes("결혼 자금"))).toHaveLength(350);
    expect(md).toContain("| 목표 350 |");
  });
  it("does not compare unavailable finals or totals from different horizon years",()=>{
    const md=aiBriefMarkdown(makeReview(ledger,asOf,goals,[],[base,{...optimistic,endYear:2034}]));
    expect(json(md).comparisons[0].difference).toBeNull();
    const empty=aiBriefMarkdown(makeReview({balances:[],noDebt:false,noDebtConfirmedOn:null,payroll:[],transactions:[],bonuses:[]},asOf,[]));
    expect(json(empty)).toMatchObject({assets:null,debts:null,net:null,finals:[],comparisons:[]});
  });
  it("measures both reports in UTF-8 without monthly checkpoints in the brief",()=>{
    const comprehensive=reviewMarkdown(full);
    const size=text=>({lines:text.trimEnd().split("\n").length,bytes:Buffer.byteLength(text)});
    console.info("Synthetic AI brief comparison",JSON.stringify({review:size(comprehensive),brief:size(brief)}));
    expect(size(brief).lines).toBeLessThan(300);
    expect(size(brief).bytes).toBeLessThan(size(comprehensive).bytes/3);
    expect(brief.match(/```json/g)).toHaveLength(1);
    expect(brief).not.toMatch(/intermediateValues|"months"|2031-04-30/);
  });
});
