import {randomUUID} from "node:crypto";
import {initializeTestEnvironment} from "@firebase/rules-unit-testing";
import {runTransaction,collection,doc,getDocs,getDoc,deleteDoc,updateDoc,serverTimestamp,setDoc} from "firebase/firestore";
import {it,expect,beforeAll,beforeEach,afterAll,vi} from "vitest";
import {debtChecks,debtExample,readDebtDocument,proposeDebts,debtIssues} from "../../src/lib/finance/debt-import";
import {previewDebts,debtRecords} from "../../src/lib/firebase/debt-import";
import {confirmDebtState,writeBalance,prepareBalanceWrite} from "../../src/lib/firebase/balances";
import {assetTrend} from "../../src/lib/finance/valuation-history";
import {makeReview,reviewMarkdown} from "../../src/lib/finance/review-report";
import {aiBriefMarkdown} from "../../src/lib/finance/ai-brief";
import {simulate} from "../../src/lib/finance/simulation";

let client,env,uid;
const users=[];
vi.mock("../../src/lib/firebase/client",()=>({getFirebaseClient:()=>client}));
beforeAll(async()=>{env=await initializeTestEnvironment({projectId:"demo-finanpt-test",firestore:{host:"127.0.0.1",port:18080}});});
beforeEach(()=>{
  uid=randomUUID();users.push(uid);
  client={db:env.authenticatedContext(uid).firestore(),auth:{currentUser:{uid}}};
});
afterAll(async()=>{
  if(!env)return;
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore();
    for(const id of users)for(const name of ["balances","valuations","financeSettings"]){
      const rows=await getDocs(collection(db,"users",id,name));
      await Promise.all(rows.docs.map(row=>deleteDoc(row.ref)));
    }
  });
  await env.cleanup();
});
const [loan,other]=debtExample.payload.items;
const data=(items,checks)=>({...debtExample,payload:{items,checks}});
const read=()=>debtRecords(uid);
const plan=async(d=debtExample,choices)=>{
  const book=await read();
  return previewDebts(uid,d,choices??proposeDebts(d.payload.items,book.debts),book);
};
const save=async(...args)=>(await plan(...args)).save();
const select=target=>({target,skip:false});
const fresh=select("new");
const simple={name:loan.name,institution:loan.institution,category:loan.category,amount:500};
const input=({name,category,institution,amount})=>({name,category,institution,amount,scope:"debt",parentId:"",memo:"가상 메모",accountName:"",asOf:debtExample.asOf});

it.each([{amount:-1},{amount:0.5},{amount:9007199254740992},{amount:"10"},{asOf:"2025-02-29"},
  {originalAmount:-1},{monthlyPayment:-2},{interestRate:3.51},{repayment:"123-4567-8910"},
  {creditLimit:5},{interest:5},{accountNumber:"x"},{id:"external"}])("rejects unsafe fields %#",patch=>{
  expect(()=>readDebtDocument(JSON.stringify(data([{...loan,...patch}])))).toThrow();
});
it("requires date, category and remaining principal, accepts explicit zero and individual date",()=>{
  const d={...data([{name:"가상",amount:null}]),asOf:null};
  expect(debtIssues(d,[fresh],[]).map(e=>e.field)).toEqual(expect.arrayContaining(["common","amount","category"]));
  expect(debtIssues({...data([{...simple,amount:0,asOf:"2020-01-01"}]),asOf:null},[fresh],[])).toEqual([]);
});
it.each([{asOf:"2999-12-31"},{amount:null},{amount:undefined},{openedOn:"2026-01-01"},{openedOn:"2020-10-01",maturesOn:"2019-01-01"}])("blocks invalid draft at preview %#",async patch=>{
  await expect(plan(data([{...loan,...patch}]))).rejects.toThrow();
});
it("distinguishes full, partial, skipped and unknown sums without double counting",async()=>{
  const checks=[{amount:1200,coverage:"full"},{category:"대출",amount:900,coverage:"full"}];
  const d=data([loan,other],checks);
  expect(debtChecks(d,[fresh,fresh]).map(c=>c.delta)).toEqual([200n,0n]);
  await expect(plan(d)).rejects.toThrow(/검산/);
  checks[0].coverage="partial";
  expect((await plan(d)).after.debts).toBe(1000n);
  expect(debtChecks(d,[{...fresh,skip:true},fresh])[1].blocked).toBe(true);
  expect(debtChecks(data([{...loan,amount:null}],checks),[fresh])[0].total).toBeNull();
});
it("preserves precise sums beyond the single KRW field range",async()=>{
  const p=await plan(data([loan,other].map(r=>({...r,amount:Number.MAX_SAFE_INTEGER}))));
  expect(p.after.debts).toBe(18014398509481982n);
});
it("does not infer debt freedom from an empty list or a single zero",async()=>{
  await expect(plan(data([]))).rejects.toThrow();
  const p=await plan(data([{...simple,amount:0}]));
  expect(p.before.debts).toBeNull();expect(p.after.debtStatus).toBe("부채 기록 있음");
  expect((await read()).debts).toHaveLength(0);
  await p.save();
  expect((await read()).none).toBe(false);
});
it("clears explicit no-debt only on approval and does not create any transaction",async()=>{
  await confirmDebtState(uid,true);
  const p=await plan();
  expect(p.before.debts).toBe(0n);expect(p.after.debts).toBe(1000n);expect(p.after.net).toBeNull();
  expect((await read()).none).toBe(true);
  await p.save();
  const r=await read();
  expect(r.none).toBe(false);expect(r.debts).toHaveLength(2);expect(r.history).toHaveLength(2);
  expect((await getDocs(collection(client.db,"users",uid,"transactions"))).size).toBe(0);
});
it("keeps omitted debt, details and stable document IDs on sparse reimport",async()=>{
  await save();
  const first=await read(),prior=first.debts.find(d=>d.name===loan.name);
  expect(prior.debtInfo).toMatchObject({originalAmount:1500,interestRate:"3.25",maturesOn:"2030-07-01"});
  const p=await plan(data([simple]));
  expect(p.plans[0].id).toBe(prior.id);expect(p.plans[0].kept.length).toBe(3);
  expect(p.after.debts).toBe(600n);
  await p.save();
  const r=await read();
  expect(r.history).toHaveLength(2);
  expect(r.debts.find(a=>a.id===prior.id).debtInfo).toEqual(prior.debtInfo);
  const repeat=await plan(data([simple]));
  expect(repeat.changed).toBe(false);
  await expect(repeat.save()).rejects.toThrow(/변경할/);
});
it("records actual changes of optional terms, retains them on manual corrections",async()=>{
  await save(data([loan]));
  const p=await plan(data([{...loan,interestRate:"0.00",monthlyPayment:0,repayment:"가상 상환",openedOn:"2020-01-01"}]));
  expect(p.plans[0].status).toBe("상세 정보 변경");await p.save();
  const r=await read();
  await writeBalance(uid,r.debts[0],input(simple));
  expect((await read()).debts[0].debtInfo).toMatchObject({interestRate:"0.00",monthlyPayment:0,originalAmount:1500});
});
it("same amount on another day, past insertion and correction, zero, archive retain history",async()=>{
  await save(data([simple]));
  const later={...simple,asOf:"2025-04-01"};
  await save(data([later]));
  const prior=await read();
  const p=await plan(data([{...simple,asOf:"2025-03-01",amount:999}]));
  expect(p.after.debts).toBe(500n);expect(p.plans[0].past).toBe(true);
  await p.save();
  await save(data([{...simple,asOf:"2025-03-01",amount:890}]));
  const r=await read();
  expect(r.history).toHaveLength(3);
  expect(r.debts[0]).toEqual(prior.debts[0]);expect(r.stamp.isEqual(prior.stamp)).toBe(true);
  await save(data([{...later,amount:0}]));
  const zero=await read();
  expect(zero.debts[0].amount).toBe(0);expect(zero.none).toBe(false);
  expect(zero.history.find(h=>h.asOf===later.asOf).amount).toBe(0);
  await writeBalance(uid,zero.debts[0],null);
  const archived=await read();
  expect(archived.debts).toHaveLength(0);expect(archived.history).toHaveLength(3);expect(archived.none).toBe(false);
});
it("requires manual resolution for missing institutions, ambiguous names and duplicate mappings",async()=>{
  await writeBalance(uid,null,input(simple));await writeBalance(uid,null,input(simple));
  const r=await read(),a=r.debts[0];
  expect(proposeDebts([loan],r.debts)[0].target).toBe("");
  expect(proposeDebts([{...loan,institution:undefined}], [a])[0].target).toBe("");
  expect(proposeDebts([loan,loan],[]).map(d=>d.target)).toEqual(["",""]);
  await expect(plan(data([loan,loan]),[select(a.id),select(a.id)])).rejects.toThrow(/중복/);
  await expect(plan(data([loan]))).rejects.toThrow();
});
it("accepts two distinct loans from one institution without matching by balance",async()=>{
  const b={...loan,name:"가상 두 번째"};
  await save(data([loan,b]));
  expect((await plan(data([b,loan]))).changed).toBe(false);
  await expect(plan(data([loan]),[fresh])).rejects.toThrow(/이미/);
});
it("prevents overwriting concurrent manual and settings changes",async()=>{
  await save(data([loan]));
  const p=await plan(data([simple]));
  await writeBalance(uid,(await read()).debts[0],input({...loan,amount:42}));
  await expect(p.save()).rejects.toThrow(/변경/);
  const stale=await plan(data([simple]));await confirmDebtState(uid,false);
  await expect(stale.save()).rejects.toThrow(/변경/);
  expect((await read()).debts[0].amount).toBe(42);
});
it("blocks the entire plan if the second target was archived",async()=>{
  await save(data([other]));
  await writeBalance(uid,(await read()).debts[0],null);
  await expect(save()).rejects.toThrow(/보관/);
  const r=await read();expect(r.debts.length).toBe(0);expect(r.history.length).toBe(1);
});
it("keeps ownership, strict fields and debt-only terms enforced by rules",async()=>{
  await save(data([loan]));
  const r=await read(),id=r.debts[0].id;
  const ref=doc(client.db,"users",uid,"balances",id);
  const stranger=doc(env.authenticatedContext(randomUUID()).firestore(),"users",uid,"balances",id);
  await expect(getDoc(stranger)).rejects.toMatchObject({code:"permission-denied"});
  await expect(updateDoc(stranger,{amount:0,updatedAt:serverTimestamp()})).rejects.toMatchObject({code:"permission-denied"});
  for(const debtInfo of [{limit:0},{interestRate:"-1"},{originalAmount:0.2},{openedOn:"2025-02-30"},{openedOn:"2024-05-01",maturesOn:"2023-05-01"}])
    await expect(updateDoc(ref,{debtInfo,updatedAt:serverTimestamp()})).rejects.toMatchObject({code:"permission-denied"});
  await expect(setDoc(doc(collection(client.db,"users",uid,"balances")),{...input(loan),scope:"account",category:"예금",debtInfo:{monthlyPayment:2},createdAt:serverTimestamp(),updatedAt:serverTimestamp(),source:"manual",status:"confirmed"})).rejects.toMatchObject({code:"permission-denied"});
});
it("projects current debts in the snapshot, both reports and fixed-debt simulation, never on the asset curve",async()=>{
  await writeBalance(uid,null,{...input(simple),scope:"account",name:"가상 자산",category:"예금",amount:4000});
  const p=await plan();expect(p.after.assets).toBe(4000n);expect(p.after.net).toBe(3000n);await p.save();
  const r=await read(),report=makeReview({balances:r.active,transactions:[],bonuses:[],payroll:[],noDebt:r.none,noDebtConfirmedOn:null},new Date("2025-02-28T03:00:00Z"),[]);
  expect(assetTrend(r.active,r.history,"2025-01-01","2025-04-01")[0].total).toBe(4000n);
  expect(report.snapshot.data.balances.net).toBe(3000n);
  for(const text of [aiBriefMarkdown(report),reviewMarkdown(report)])expect(text.replaceAll(",","")).toContain("1000");
  const run=simulate({preset:"기준",source:"ledger",manualAssets:null,manualDebt:null,startOn:debtExample.asOf,endYear:2026,
    cash:0,investment:0,locked:0,cashRate:0,investmentRate:0,lockedRate:0,monthlyCash:0,monthlyInvestment:0,includesBonus:false,items:[]},report.snapshot.data,[]);
  expect(run.inputs.debt).toBe(1000n);expect(run.annualResults.at(-1).debt).toBe(1000n);
});

it("rejects an entire transaction when rules deny one debt",async()=>{
  await confirmDebtState(uid,true);
  await expect(runTransaction(client.db,async tx=>{
    const first=await prepareBalanceWrite(tx,uid,"fixtureA",null,input(loan));
    const second=await prepareBalanceWrite(tx,uid,"fixtureB",null,input(other),undefined,
      {newParents:new Set(),debtInfo:{interestRate:"invalid"}});
    first();second();
  })).rejects.toMatchObject({code:"permission-denied"});
  const r=await read();
  expect(r.none).toBe(true);expect(r.debts).toHaveLength(0);expect(r.history).toHaveLength(0);
});
it("requires explicit decisions for contradicting terms and supports distinct execution dates",async()=>{
  const first={...loan,openedOn:"2020-01-01"},second={...loan,openedOn:"2021-01-01"};
  await save(data([first]));
  const r=await read();
  expect(proposeDebts([second],r.debts)[0].target).toBe("");
  expect(proposeDebts([{...first,originalAmount:123}],r.debts)[0].target).toBe("");
  await save(data([second]),[fresh]);
  const both=await read();
  expect(both.debts).toHaveLength(2);
  const mapping=[second,first].map(x=>select(both.debts.find(b=>b.debtInfo.openedOn===x.openedOn).id));
  expect((await plan(data([second,first]),mapping)).changed).toBe(false);
});
