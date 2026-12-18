import {randomUUID} from "node:crypto";
import {initializeTestEnvironment} from "@firebase/rules-unit-testing";
import {collection,doc,getDocs,getDoc,deleteDoc,serverTimestamp,setDoc,writeBatch} from "firebase/firestore";
import {it,expect,beforeAll,beforeEach,afterAll,vi} from "vitest";
import {readSalaryDocument,salaryExample,contractSchema,salaryTimeline,planContract} from "../../src/lib/finance/contract-salary";
import {salaryBook,previewSalary,commitSalary} from "../../src/lib/firebase/contract-salary";
import {readFinancialLedgers} from "../../src/lib/firebase/snapshot";
import {snapshotMarkdown} from "../../src/lib/finance/snapshot-markdown";
import {makeReview,reviewMarkdown} from "../../src/lib/finance/review-report";
import {aiBriefMarkdown} from "../../src/lib/finance/ai-brief";
import {financialSnapshot} from "../../src/lib/finance/snapshot";
import {annualIncome} from "../../src/lib/finance/annual-income";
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
    for(const id of users)for(const name of ["salaryContracts","financeSettings"]){
      const rows=await getDocs(collection(db,"users",id,name));
      await Promise.all(rows.docs.map(row=>deleteDoc(row.ref)));
    }
  });
  await env.cleanup();
});
const a={annualGross:50000000,startOn:"2025-07-01"};
const b={annualGross:53000000,startOn:"2026-01-01"};
const c={annualGross:55650000,startOn:"2027-01-01"};
const d={annualGross:50085000,startOn:"2028-01-01"};
const read=()=>salaryBook(uid);
const action=(input,mode="import",original)=>({input,mode,original});
const save=async(...args)=>commitSalary(uid,await read(),action(...args),true);
const raw=payload=>JSON.stringify({...salaryExample,payload});
it.each([{annualGross:0},{annualGross:-1},{annualGross:0.1},{annualGross:9007199254740992},{annualGross:undefined},
 {startOn:"2025-02-29"},{startOn:undefined},{startOn:"0000-01-01"},{endOn:"2025-01-01"},
 {components:[{unit:"월",amount:1,label:"중복"},{unit:"연",amount:0,label:"중복"}]},
 {components:[{unit:"분기",amount:1,label:"가상"}]},{components:[{unit:"연",amount:-2,label:"가상"}]}])("rejects invalid contracts %#",patch=>{
  expect(contractSchema.safeParse({...a,...patch}).success).toBe(false);
});
it("accepts unknown draft values, never saves them or guesses an effective date",async()=>{
  const input=readSalaryDocument(raw({startOn:null,annualGross:null})).payload;
  await expect(save(input)).rejects.toThrow();
  expect((await read()).records).toEqual([]);
});
it.each([{startOn:undefined},{annualGross:undefined},{monthlySalary:400},{employeeId:"xx"},{memo:"xx"},{annualGross:"5000"},{annualGross:1.2}])("rejects missing or unauthorized extraction fields %#",patch=>{
  expect(()=>readSalaryDocument(raw({...a,...patch}))).toThrow();
});
it("sorts historical and future contracts, reports raise and cut with exact rates",()=>{
  const rows=salaryTimeline([c,d,b,a],"2026-01-01");
  expect(rows.map(r=>r.rate)).toEqual([null,"6.00%","5.00%","-10.00%"]);
  expect(rows.map(r=>r.change)).toEqual([null,3000000n,2650000n,-5565000n]);
  expect(rows.map(r=>r.status)).toEqual(["과거","현재 적용","미래 적용","미래 적용"]);
  expect(rows[0].endOn).toBeNull();expect(rows[1].monthlyReference).toBe(4416667n);
  expect(salaryTimeline([{...a,annualGross:18}],"2020-01-01")[0].monthlyReference).toBe(2n);
});
it("checks explicit overlaps inclusively, flags open terms, never reactivates expired terms",()=>{
  expect(()=>planContract([{...a,endOn:b.startOn}],b,"new")).toThrow(/겹/);
  expect(planContract([a],b,"new").warnings).toHaveLength(1);
  const rows=[a,{...b,endOn:"2026-03-01"},c];
  expect(salaryTimeline(rows,"2026-03-01")[1].status).toBe("현재 적용");
  expect(salaryTimeline(rows,"2026-03-02").find(r=>r.status==="현재 적용")).toBeUndefined();
});
it("preserves original records, supports correction, date correction, delete and historical insertion",async()=>{
  await save(b,"new");await save(a,"new");await save(c,"new");
  await expect(save(a,"new")).rejects.toThrow(/같은 적용/);
  await expect(save(a,"edit",b.startOn)).rejects.toThrow();
  await save({...a,annualGross:49000000},"edit",a.startOn);
  await save({...b,startOn:"2026-02-01"},"edit",b.startOn);
  expect((await read()).records.map(r=>r.startOn)).toEqual([a.startOn,"2026-02-01",c.startOn]);
  await save(null,"delete",c.startOn);
  expect((await read()).records.map(r=>r.annualGross)).toEqual([49000000,53000000]);
});
it("previews without writes, rejects unapproved or stale writes for different start dates",async()=>{
  const book=await read();
  expect(previewSalary(book,action(a)).changed).toBe(true);
  await expect(commitSalary(uid,book,action(a),false)).rejects.toThrow(/승인/);
  expect((await read()).records).toHaveLength(0);
  await Promise.allSettled([commitSalary(uid,book,action(a),true),commitSalary(uid,book,action(b),true)]);
  expect((await read()).records).toHaveLength(1);
  await expect(commitSalary(uid,book,action(c),true)).rejects.toThrow(/변경/);
});
it("keeps terms omitted on import, distinguishes zero from omission, prevents repeats",async()=>{
  const item={...a,endOn:"2025-12-31",memo:"가상 메모",source:"근로계약서",
    components:[{label:"기본급",unit:"월",amount:100},{label:"가상 수당",unit:"연",amount:0}]};
  await save(item);
  expect(previewSalary(await read(),action(a)).changed).toBe(false);
  await expect(save(item)).rejects.toThrow(/변경/);
  await save({...a,annualGross:1,components:[{...item.components[0],amount:2}]});
  expect((await read()).records[0]).toEqual({...item,annualGross:1,components:[{...item.components[0],amount:2},item.components[1]]});
});
it("requires owner, revision marker, valid components, timestamps and private scope",async()=>{
  const ref=db=>doc(db,"users",uid,"salaryContracts",a.startOn);
  const row={...a,createdAt:serverTimestamp(),updatedAt:serverTimestamp()};
  const denied={code:"permission-denied"};
  await expect(setDoc(ref(client.db),row)).rejects.toMatchObject(denied);
  for(const patch of [{extra:0},{annualGross:0},{endOn:"2020-01-01"},{startOn:"2025-02-30"},{createdAt:0},
    {components:[{label:"기본급",unit:"원",amount:1}]}]){
    const batch=writeBatch(client.db);
    batch.set(doc(client.db,"users",uid,"financeSettings","salaryRevision"),{updatedAt:serverTimestamp()});
    batch.set(ref(client.db),{...row,...patch});
    await expect(batch.commit()).rejects.toMatchObject(denied);
  }
  const full={...a,source:"기타",memo:"가상",endOn:"2025-12-31",components:Array.from({length:8},(_,i)=>({label:"항목"+i,amount:i,unit:"연"}))};
  await save(full);
  await save({...full,annualGross:50000001});
  expect(contractSchema.safeParse({...full,components:[...full.components,{label:"초과",amount:0,unit:"연"}]}).success).toBe(false);
  for(const db of [env.authenticatedContext(randomUUID()).firestore(),env.unauthenticatedContext().firestore()]){
    await expect(getDoc(ref(db))).rejects.toMatchObject(denied);
    await expect(deleteDoc(ref(db))).rejects.toMatchObject(denied);
  }
});
it("exports effective terms without private text and leaves receipts and forecasts unchanged",async()=>{
  const when=new Date("2026-02-01T03:00:00Z");
  const initial=(await readFinancialLedgers(uid)).ledger;
  const before=financialSnapshot(initial,when);
  await save({...b,memo:"가상기밀",components:[{label:"가상자유항목",unit:"월",amount:22}]});
  const {ledger}=await readFinancialLedgers(uid);
  const report=makeReview(ledger,when,[]),next=report.snapshot.data;
  expect(next.empty).toBe(false);
  expect(next.balances).toEqual(before.balances);expect(ledger.transactions).toEqual([]);
  expect(next.payroll).toEqual(before.payroll);expect(next.bonuses).toEqual(before.bonuses);
  const annual=annualIncome(next,[] ,2026,"paid");
  expect(annual.contracts[0].annualGross).toBe(53000000n);expect(annual.salary.gross.amount).toBeNull();
  expect(annualIncome(next,[],2025,"tax").contracts).toEqual([]);
  for(const text of [snapshotMarkdown(next),aiBriefMarkdown(report),reviewMarkdown(report)]){
    expect(text.replaceAll(",","")).toContain("53000000");
    expect(text).toContain("월 22원");expect(text).not.toMatch(/가상기밀|가상자유항목/);
  }
  const scenario={preset:"기준",source:"manual",manualAssets:300,manualDebt:0,startOn:"2026-02-01",endYear:2027,
    cash:0,investment:0,locked:0,cashRate:0,investmentRate:0,lockedRate:0,monthlyCash:0,monthlyInvestment:0,includesBonus:false,items:[]};
  expect(simulate(scenario,next,[])).toEqual(simulate(scenario,before,[]));
});
