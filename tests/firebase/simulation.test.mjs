import {expect,it,vi,beforeAll,afterAll} from "vitest";
import {initializeTestEnvironment} from "@firebase/rules-unit-testing";
import {collection,doc,getDoc,getDocs,setDoc,updateDoc,serverTimestamp,writeBatch} from "firebase/firestore";
import {randomUUID} from "node:crypto";
import {financialSnapshot} from "../../src/lib/finance/snapshot";
import {scenarioSchema,simulate} from "../../src/lib/finance/simulation";
import {makeReview,reviewMarkdown} from "../../src/lib/finance/review-report";
import {saveScenario,readScenarios} from "../../src/lib/firebase/scenarios";
import {readFinancialLedgers} from "../../src/lib/firebase/snapshot";
import * as bonusStore from "../../src/lib/firebase/bonuses";

const now=new Date("2027-12-30T00:00:00Z");
const empty={balances:[],payroll:[],bonuses:[],transactions:[],noDebt:false,noDebtConfirmedOn:null};
const snap=financialSnapshot(empty,now);
const base={preset:"기준",source:"manual",startOn:"2027-12-30",endYear:2027,manualAssets:100000,manualDebt:1000,
  cash:20000,investment:30000,locked:40000,monthlyCash:0,monthlyInvestment:0,cashRate:0,investmentRate:0,lockedRate:0,includesBonus:false,items:[]};
const goal={id:"g".repeat(20),type:"주택 구입 자금",status:"확인",amount:80000,targetOn:"2027-12-31",archived:false,treatment:"expense",name:"private-name",memo:"",priority:"보통"};
const target={...goal,id:"t".repeat(20),treatment:"assetTarget"};
const event=(kind,amount,pool="cash")=>({kind,amount,day:"2027-12-31",pool});

it("uses actual counted valuations once; actual income, statements and old events add no future capital",()=>{
  const account={id:"parent",scope:"account",parentId:"",amount:100000,category:"예금",asOf:"2027-12-01"};
  const ledger={...empty,balances:[account,{...account,id:"child",scope:"holding",parentId:"parent",amount:30000,asOf:"2027-12-02"}],
    transactions:[{id:"a",kind:"income",category:"급여",amount:500,day:"2027-12-30"}],
    payroll:[{period:"2027-12",paidOn:"2027-12-30",incomeId:"a",deposit:500,lines:[{group:"earnings",amount:500}],taxYear:2027}],
    bonuses:[{kind:"PS",performanceYear:2027,status:"예상",form:"현금",estimated:700000,taxYear:null,confirmed:null,payments:[]}]};
  const s={...base,source:"ledger",manualAssets:null,manualDebt:null};
  const r=simulate(s,financialSnapshot(ledger,now),[]);
  expect(r.finalResult).toMatchObject({assets:100000n,net:null,savings:0n,bonus:0n});
  expect(r.inputs.evaluations).toContainEqual({day:"2027-12-02",counted:false});
  expect(scenarioSchema.safeParse({...s,items:[{...event("bonus",900),day:s.startOn}]}).success).toBe(false);
});
it("blocks unknown/future portfolio and over-allocation; manual debt stays explicitly conditional",()=>{
  const s={...base,source:"ledger",manualAssets:null,manualDebt:null};
  expect(simulate(s,snap,[]).status).toBe("blocked");
  const future=financialSnapshot({...empty,balances:[{scope:"account",category:"예금",id:"a",parentId:"",amount:100000,asOf:"2028-01-01"}]},now);
  expect(simulate(s,future,[]).annualResults).toEqual([]);
  expect(scenarioSchema.safeParse({...base,cash:100001}).success).toBe(false);
  expect(simulate(base,snap,[]).finalResult.net).toBe(99000n);
  expect(simulate({...base,manualDebt:null},snap,[]).finalResult.net).toBeNull();
});
it("prorates savings for partial months, leap years and excludes bonuses included in regular savings",()=>{
  const s={...base,monthlyCash:3100,monthlyInvestment:31,includesBonus:true,items:[event("bonus",500),event("saving",10,"investment"),event("extra",12)]};
  const r=simulate(s,snap,[]);
  expect(r.finalResult).toMatchObject({assets:100123n,savings:111n,bonus:0n,extra:12n});
  expect(r.intermediateValues.events[0]).toMatchObject({requested:500n,applied:0n});
  expect(simulate({...s,includesBonus:false},snap,[]).finalResult.bonus).toBe(500n);
  const leap=simulate({...base,startOn:"2028-02-28",endYear:2028,monthlyCash:2900},snap,[]);
  expect(leap.intermediateValues.months[0].savings).toBe(100n);
});
it("rounds daily gains and losses symmetrically at half a won and preserves large sums",()=>{
  const r=simulate({...base,cash:18250,investment:18250,locked:0,cashRate:100,investmentRate:-100},snap,[]);
  expect(r.finalResult.returns).toEqual({cash:1n,investment:-1n,locked:0n});
  const large=simulate({...base,manualAssets:Number.MAX_SAFE_INTEGER,cash:Number.MAX_SAFE_INTEGER,investment:0,locked:0,items:[event("extra",12)]},snap,[]);
  expect(large.finalResult.assets).toBe(BigInt(Number.MAX_SAFE_INTEGER)+12n);
});
it("evaluates selected goals at date, spends only liquid assets and never borrows a shortfall",()=>{
  const s={...base,items:[{kind:"goal",treatment:"assetTarget",goalId:target.id,pool:"total"},{kind:"goal",treatment:"expense",goalId:goal.id,pool:"liquid"}]};
  const r=simulate(s,snap,[goal,target]);
  expect(r.assessments).toMatchObject([{goalIndex:0,available:50000n,spent:50000n,shortfall:30000n,before:100000n,after:50000n},
    {goalIndex:1,available:50000n,shortfall:30000n,spent:0n}]);
  expect(r.finalResult).toMatchObject({closing:{cash:0n,investment:0n,locked:40000n,unknown:10000n},debt:1000n});
  expect(simulate(base,snap,[goal]).finalResult.goalSpent).toBe(0n);
  const changed=simulate({...s,items:[{kind:"goal",treatment:"assetTarget",goalId:goal.id,pool:"cash"}]},snap,[goal]);
  expect(changed.finalResult.goalSpent).toBe(0n);expect(changed.warnings.join(" ")).toContain("용도가 변경");
  expect(simulate({...s,items:[{kind:"goal",treatment:"assetTarget",goalId:target.id,pool:"cash"}]},snap,[target]).assessments[0].available).toBe(20000n);
});
it("carries the December close across years and excludes unavailable goals and unfunded withdrawals",()=>{
  const input={...base,endYear:2028,items:[event("withdraw",22000),{kind:"goal",treatment:"expense",goalId:goal.id,pool:"cash"}]};
  const r=simulate(input,snap,[{...goal,archived:true}]);
  expect(r.annualResults.map(y=>y.period)).toEqual(["2027","2028"]);
  expect(r.annualResults[1].opening).toEqual(r.annualResults[0].closing);
  expect(r.annualResults[1].opening).toEqual({cash:0n,investment:30000n,locked:40000n,unknown:10000n});
  expect(r.intermediateValues.events[0]).toMatchObject({requested:22000n,applied:20000n,shortfall:2000n});
  expect(r.assessments).toHaveLength(0);
  expect(r.warnings.join(" ")).toContain("보관");
});
it("preserves monthly checkpoints and permits independent recalculation from selected report inputs",()=>{
  const scenarios=["보수적","기준","낙관적"].map((preset,i)=>({...base,preset,startOn:"2027-11-28",
    cashRate:(i-1)*365,monthlyCash:300+i,items:[event("bonus",50),event("withdraw",2000),{kind:"goal",treatment:"assetTarget",goalId:target.id,pool:"total"}]}));
  const md=reviewMarkdown(makeReview(empty,now,[target],[],scenarios));
  expect(md).not.toContain(target.id);expect(md).not.toContain(target.name);
  const r=JSON.parse(md.split("```json\n")[1].split("\n```")[0]).simulation;
  expect(r.engineVersion).toBe(2);
  for(const a of r.assumptions){
    const input=r.inputs.find(i=>i.preset===a.preset),output=r.finalResult.find(i=>i.preset===a.preset);
    let cash=BigInt(input.allocation.cash);
    for(let i=0;i<33;i++){
      const day=new Date(Date.UTC(2027,10,29+i)),n=cash*BigInt(a.rates.cash);
      cash+=(n<0n?-1n:1n)*((n<0n?-n:n)+1825000n)/3650000n;
      if(day.getUTCDate()===30 && day.getUTCMonth()===10)cash+=(BigInt(a.monthlyCash)*2n+15n)/30n;
      if(day.getUTCDate()===31){cash+=BigInt(a.monthlyCash)+BigInt(a.flows[0].amount);cash=cash<BigInt(a.flows[1].amount)?0n:cash-BigInt(a.flows[1].amount);}
    }
    expect(output.lastYear.closing.cash).toBe(cash.toString());
    expect(r.intermediateValues.find(x=>x.preset===a.preset).months).toHaveLength(2);
  }
});

let env,client;
vi.mock("../../src/lib/firebase/client",()=>({getFirebaseClient:()=>client}));
beforeAll(async()=>{env=await initializeTestEnvironment({projectId:"demo-finanpt-test",firestore:{host:"127.0.0.1",port: 18080}});});
afterAll(async()=>{await env?.cleanup();});
function login(){const uid=randomUUID();client={db:env.authenticatedContext(uid).firestore(),auth:{currentUser:{uid}}};return uid;}
it("stores and replaces assumptions atomically, detects stale edits and rejects foreign reads and writes",async()=>{
  const uid=login(),list=collection(client.db,"users",uid,"scenarios");
  await saveScenario(uid,{...base,items:[event("bonus",7),event("extra",5)]},null);
  const [saved]=readScenarios((await getDocs(list)).docs);
  expect(saved.items).toHaveLength(2);
  await saveScenario(uid,{...base,items:[event("bonus",12)]},saved.updatedAt);
  await expect(saveScenario(uid,base,saved.updatedAt)).rejects.toThrow(/변경/);
  expect((await readFinancialLedgers(uid,true,true)).scenarios[0].items).toEqual([event("bonus",12)]);
  expect((await getDoc(doc(list,"기준_1"))).exists()).toBe(false);
  const head=doc(list,"기준"),v=(await getDoc(head)).get("updatedAt");
  for(const patch of [{cash:-1},{cashRate:10001},{monthlyCash:"100"},{startOn:"2027-02-30"},{createdAt:new Date(0)},{extra:3}]){
    await expect(updateDoc(head,{...patch,previousUpdatedAt:v,updatedAt:serverTimestamp()})).rejects.toMatchObject({code:"permission-denied"});
  }
  for(const item of [event("bonus",-2),{...event("extra",3),day:base.startOn},{kind:"goal",treatment:"expense",goalId:goal.id,pool:"total"}]){
    const batch=writeBatch(client.db);
    batch.update(head,{previousUpdatedAt:v,updatedAt:serverTimestamp()});
    batch.update(doc(list,"기준_0"),{item,updatedAt:serverTimestamp()});
    await expect(batch.commit()).rejects.toMatchObject({code:"permission-denied"});
  }
  await expect(updateDoc(doc(list,"기준_0"),{item:event("extra",2),updatedAt:serverTimestamp()})).rejects.toMatchObject({code:"permission-denied"});
  for(const ctx of [env.authenticatedContext(randomUUID()),env.unauthenticatedContext()]){
    const ref=doc(ctx.firestore(),"users",uid,"scenarios","기준");
    await expect(getDoc(ref)).rejects.toMatchObject({code:"permission-denied"});
    await expect(setDoc(ref,{...base})).rejects.toMatchObject({code:"permission-denied"});
  }
});
it("refuses a review if scenario assumptions change between ledger reads",async()=>{
  const uid=login();
  await bonusStore.writeBonus(uid,null,{kind:"PS",performanceYear:2027,taxYear:null,status:"예상",form:"현금",plannedOn:null,estimated:null,confirmed:null,memo:"",payments:[]});
  const original=bonusStore.readBonus;
  const spy=vi.spyOn(bonusStore,"readBonus").mockImplementationOnce(async(...args)=>{const b=await original(...args);await saveScenario(uid,base,null);return b;});
  try{await expect(readFinancialLedgers(uid,true,true)).rejects.toThrow(/원장이 변경/);}finally{spy.mockRestore();}
});

it("reads legacy shortage behavior without mutation and upgrades only on an explicit save",async()=>{
  const uid=login(),ref=doc(client.db,"users",uid,"scenarios",base.preset);
  const header={...base};delete header.items;
  await setDoc(ref,{...header,schemaVersion:1,recordType:"header",itemCount:0,createdAt:serverTimestamp(),updatedAt:serverTimestamp(),previousUpdatedAt:null});
  const [old]=(await readFinancialLedgers(uid,true,true)).scenarios;
  expect(old.shortagePolicy).toBe("partial");
  expect((await getDoc(ref)).get("schemaVersion")).toBe(1);
  await saveScenario(uid,{...old,shortagePolicy:"defer"},old.updatedAt);
  const current=(await getDoc(ref)).data();
  expect(current).toMatchObject({schemaVersion:2,shortagePolicy:"defer"});
  await expect(updateDoc(ref,{shortagePolicy:"unknown",previousUpdatedAt:current.updatedAt,updatedAt:serverTimestamp()})).rejects.toMatchObject({code:"permission-denied"});
  const downgraded={...current,schemaVersion:1,previousUpdatedAt:current.updatedAt,updatedAt:serverTimestamp()};
  delete downgraded.shortagePolicy;
  await expect(setDoc(ref,downgraded)).rejects.toMatchObject({code:"permission-denied"});
});
