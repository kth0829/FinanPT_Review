import { expect, it } from "vitest";
import { makeReview, reviewMarkdown } from "../../src/lib/finance/review-report";

const time = new Date("2030-01-01T15:01Z");
const empty = {balances:[], transactions:[], payroll:[], bonuses:[], noDebt:false, noDebtConfirmedOn:null};
const goal = {id:"secret-goal",name:"private-name",memo:"private-memo",type:"목표 금융자산",
  status:"확인",priority:"보통",treatment:"assetTarget",amount:345,targetOn:"2040-05-12",archived:false};
const parse = md => JSON.parse(md.split("```json\n")[1].split("\n```")[0]);
it("round-trips exact integer won, provenance and unknowns in a single Markdown JSON block", () => {
  const rows = [Number.MAX_SAFE_INTEGER,2].map((amount,i)=>({kind:"income",category:"기타 수입",id:String(i),title:"private-title",day:"2029-12-31",amount}));
  const slip = {period:"2029-12",paidOn:"2029-12-31",taxYear:null,deposit:null,memo:"private-memo",incomeId:"0",
    lines:[{group:"earnings",label:"private-label",amount:7}]};
  const ledger = {...empty,noDebt:true,transactions:rows,payroll:[slip]};
  const md = reviewMarkdown(makeReview(ledger,time,[goal,{...goal,amount:null,targetOn:null,status:"미확인",archived:true}]));
  const r=parse(md);
  expect(md.match(/^```json$/gm)).toHaveLength(1);
  expect(r).toMatchObject({asOf:"2030-01-02",generatedAt:time.toISOString(),engine:{automatedTestResult:null},
    snapshot:{source:"user-ledger",data:{balances:{assets:null,debts:"0"},monthly:[{income:"9007199254740993"}]}},
    goals:{entries:[{amount:"345",archived:false},{amount:null,archived:true}]},simulation:{assumptions:null,annualResults:null,finalResult:null},
    agent:{source:"synthetic-example-ledger",turns:[]}});
  expect(r.annual.analyses.find(a=>a.year===2029 && a.basis==="paid").bank.total.amount).toBe("9007199254740993");
  expect(r.annual.payrollLines[0]).toEqual({snapshotIndex:0,bankLink:{hasLink:true,transactionIndex:0},lines:[{group:"earnings",amount:"7"}]});
  expect(md).not.toMatch(/private-|secret-goal/);
  expect(md).toBe(reviewMarkdown(makeReview(ledger,time,[goal,{...goal,amount:null,targetOn:null,status:"미확인",archived:true}])));
});
it("preserves selected example evidence as inert JSON and excludes credentials and extra fields", () => {
  const turn={question:"순자산?",mode:"gemini",model:"test-model",answer:"가상\n```\n<demo>",
    token:"secret-token",evidence:[{name:"calculate_net_worth",success:true,model:"test-model",source:"가상 데이터",asOf:"2030-01-01",status:"확인",basis:"평가",text:"가상 금액",uid:"secret-user"}]};
  const md=reviewMarkdown(makeReview(empty,time,[],[turn]));
  expect(parse(md).agent.turns[0]).toMatchObject({provider:"gemini",answer:turn.answer,tools:[{success:true}]});
  expect(md).not.toMatch(/secret-(token|user)|<demo>/);
  expect(md.match(/^```$/gm)).toHaveLength(1);
  expect(()=>makeReview(empty,time,[],[{...turn,question:"계좌번호: 123456789012"}])).toThrow();
});
