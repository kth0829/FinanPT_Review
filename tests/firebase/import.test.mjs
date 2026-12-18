import {readFileSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {initializeTestEnvironment} from "@firebase/rules-unit-testing";
import {getDocs, collection} from "firebase/firestore";
import {beforeAll,afterAll,expect,it,vi} from "vitest";
import {readImportMarkdown,parsePayrollText,importId} from "../../src/lib/finance/import-format";
import {applyImport,previewImport,previewPayrollStatement} from "../../src/lib/firebase/import-ledger";
import {sampleFinancialDraft,validateFinancialDraft} from "../../src/lib/finance/financial-data-import";
import {readFinancialLedgers} from "../../src/lib/firebase/snapshot";
import {writeBalance} from "../../src/lib/firebase/balances";
import {financialSnapshot} from "../../src/lib/finance/snapshot";
import {simulate} from "../../src/lib/finance/simulation";
import {novemberStatement} from "../fixtures/payroll-statement-2032.mjs";
import {annualIncome} from "../../src/lib/finance/annual-income";
import {payrollTotals} from "../../src/lib/finance/payroll";

const template=readFileSync(new URL("../../public/FinanPT_Import_v1.md",import.meta.url),"utf8");
const sample=()=>readImportMarkdown(template);
const slipText="급여명세서\n대상연월: 2030년 4월\n지급일: 2030.04.30\n[지급]\n기본급 1,200원\n지급합계 1,200\n[공제]\n소득세 200\n[별도 저축]\n저축 100\n실수령액 900\n실제 입금액 901";
let env,client;
vi.mock("../../src/lib/firebase/client",()=>({getFirebaseClient:()=>client}));
beforeAll(async()=>{env=await initializeTestEnvironment({projectId:"demo-finanpt-test",firestore:{host:"127.0.0.1",port: 18080}});});
afterAll(()=>env.cleanup());
function login(uid=randomUUID()){client={auth:{currentUser:{uid}},db:env.authenticatedContext(uid).firestore()};return uid;}
const selected=rows=>new Set(rows.filter(r=>r.save).map(r=>r.index));
async function register(uid,records){
  const rows=await previewImport(uid,records);
  expect(rows.map(r=>r.status)).toEqual(records.map(()=>"신규 등록"));
  const results=await applyImport(rows,selected(rows));
  expect(Object.values(results).map(r=>r.ok)).toEqual(records.map(()=>true));
  return rows;
}
it("creates a mixed ledger after approval, excludes linked holdings and replays without writing",async()=>{
  const uid=login(),records=sample().reverse(),rows=await previewImport(uid,records);
  expect(await applyImport(rows,new Set())).toEqual({});
  expect((await readFinancialLedgers(uid,true)).ledger.balances).toHaveLength(0);
  await register(uid,records);
  expect((await previewImport(uid,records)).map(r=>r.status)).toEqual(records.map(()=>"변경 없음"));
  const {ledger,goals}=await readFinancialLedgers(uid,true);
  const snapshot=financialSnapshot(ledger,new Date("2030-04-30T03:00:00Z"));
  expect(snapshot.balances).toMatchObject({assets:1600n,debts:200n,net:1400n});
  expect(snapshot.payroll[0].net).toBe(100n);
  expect(snapshot.bonuses[0].estimated).toBeNull();expect(goals).toHaveLength(1);
  const run=simulate({preset:"기준",source:"ledger",startOn:snapshot.asOf,endYear:2030,manualAssets:null,manualDebt:null,
    cash:100,investment:0,locked:0,cashRate:0,investmentRate:0,lockedRate:0,monthlyCash:0,monthlyInvestment:0,includesBonus:false,items:[]},snapshot,goals);
  expect(run.finalResult.net).toBe(1400n);
});
it("keeps earlier valuations and parent links on partial updates and rejects destructive date corrections",async()=>{
  const uid=login(),[account,holding]=sample();await register(uid,[account,holding]);
  const updated=[account,holding].map(r=>({...r,action:"update",data:{amount:r.data.amount+1,asOf:"2030-05-01"}}));
  const rows=await previewImport(uid,updated);
  expect(rows.map(r=>r.status)).toEqual(["기존 항목 수정","기존 항목 수정"]);
  expect(Object.values(await applyImport(rows,selected(rows))).every(r=>r.ok)).toBe(true);
  const vals=(await getDocs(collection(client.db,"users",uid,"valuations"))).docs.map(d=>d.data());
  expect(vals.map(v=>v.amount).sort((a,b)=>a-b)).toEqual([400,401,1600,1601]);
  const holdingId=await importId("balance",holding.key);
  expect(vals.filter(v=>v.balanceId===holdingId).every(v=>v.parentId===rows[0].target)).toBe(true);
  for(const patch of [{amount:405},{amount:405,asOf:"2030-04-01"},{parentId:""}]){
    const [blocked]=await previewImport(uid,[{type:"balance",key:holding.key,action:"update",data:patch}]);
    expect(blocked.status).toBe("충돌");expect(blocked.save).toBeUndefined();
  }
});
it("extracts payroll, checks sums, preserves optional fields and edits an existing manually selected slip",async()=>{
  const uid=login(),slip=parsePayrollText(slipText);
  expect(payrollTotals(slip.data.lines).net).toBe(900n);
  const [first]=await register(uid,[{...slip,key:"other-payroll",data:{...slip.data,memo:"가상 메모"}}]);
  const changed=parsePayrollText(slipText.replaceAll("1,200","1,300").replace("실수령액 900","실수령액 1000"));
  const [ambiguous]=await previewImport(uid,[changed]);
  expect(ambiguous.save).toBeUndefined();expect(ambiguous.candidates[0].id).toBe(first.target);
  const rows=await previewImport(uid,[changed],{0:first.target});
  expect(rows[0].totals).toContain("차이 -99원");await applyImport(rows,selected(rows));
  const {ledger}=await readFinancialLedgers(uid);
  expect(ledger.payroll).toHaveLength(1);expect(ledger.payroll[0].memo).toBe("가상 메모");
  expect(payrollTotals(ledger.payroll[0].lines).net).toBe(1000n);
  for(const s of [slipText.replace("실수령액 900","실수령액 999"),slipText.replace("소득세 200","소득세 -1"),
    slipText+"\n오늘 좋았습니다",slipText+"\n사번 999",slipText.replace("지급일: 2030.04.30","")])expect(()=>parsePayrollText(s)).toThrow();
});
it("patches bonuses and goals, preserving unknown versus zero and stable document IDs",async()=>{
  const uid=login(),records=sample().slice(-2);await register(uid,records);
  const changes=records.map((r,i)=>({...r,action:"update",data:i?{amount:42}:{confirmed:0,status:"확정"}}));
  const rows=await previewImport(uid,changes);expect(Object.values(await applyImport(rows,selected(rows))).every(r=>r.ok)).toBe(true);
  const {ledger,goals}=await readFinancialLedgers(uid,true);
  expect(ledger.bonuses[0]).toMatchObject({estimated:null,confirmed:0});expect(goals[0].amount).toBe(42);
});
it("blocks ambiguous accounts and duplicate file targets until disambiguated",async()=>{
  const uid=login(),[a]=sample();
  for(const institution of ["가상기관A","가상기관B"])await writeBalance(uid,null,{...a.data,memo:"",accountName:"",parentId:"",institution});
  const [ambiguous]=await previewImport(uid,[a]);expect(ambiguous.candidates).toHaveLength(2);expect(ambiguous.save).toBeUndefined();
  const dup=await previewImport(uid,[a,{...a,key:"another"}]);expect(dup.every(r=>!r.save)).toBe(true);
  const goal=sample().at(-1);expect((await previewImport(uid,[goal,goal])).map(r=>r.status)).toEqual(["중복","중복"]);
});
it("rejects document format, unsafe numerics, invalid dates, nested fields and incompatible scope",async()=>{
  const uid=login(),[a]=sample();
  for(const raw of [template.replace('"version": 1','"version": 2'),template.replace("FinanPT_Import\"","FinanPT_Review\""),
    template.replace("1600,","9007199254740992,"),template.replace("1600,","1.0000000000000001,"),template.replace("1600,",'1600,"amount":9,'),template+"\n```json\n{}\n```"])expect(()=>readImportMarkdown(raw)).toThrow();
  for(const patch of [{amount:-1},{amount:null},{amount:"100"},{asOf:"2030-02-30"},{scope:"debt"},{unknown:1}]){
    const [blocked]=await previewImport(uid,[{...a,data:{...a.data,...patch}}]);expect(blocked.save).toBeUndefined();
  }
  const slip=parsePayrollText(slipText);slip.data.lines[0].extra=4;
  expect((await previewImport(uid,[slip]))[0].save).toBeUndefined();
});
it("shows per-row failures after a concurrent creation and a stale edit; independent rows still save",async()=>{
  const uid=login(),[account,,,payroll,,goal]=sample();
  const first=await previewImport(uid,[account,payroll,goal]);await register(uid,[account]);
  const results=await applyImport(first,selected(first));
  expect(Object.values(results).map(r=>r.ok)).toEqual([false,true,true]);
  const update={...goal,action:"update",data:{amount:20}};
  const a=await previewImport(uid,[update]),b=await previewImport(uid,[{...update,data:{amount:30}}]);
  await applyImport(a,selected(a));expect((await applyImport(b,selected(b)))[0].ok).toBe(false);
  expect((await readFinancialLedgers(uid,true)).goals[0].amount).toBe(20);
});
it("rejects an unapproved parent and rechecks UID on commit",async()=>{
  const uid=login(),[a,h]=sample();const rows=await previewImport(uid,[h,a]);
  expect((await applyImport(rows,new Set([0])))[0].ok).toBe(false);
  login();expect((await applyImport(rows,selected(rows)))[1].ok).toBe(false);
  await expect(previewImport(uid,[a])).rejects.toThrow();
});

it("extracts labelled clipboard columns and refuses to guess missing amounts or column roles",()=>{
  const header="대상연월: 2030-04\n지급일: 2030-04-30\n";
  const table="지급 항목\t금액\t공제 항목\t금액\n기본급\t11\t국민연금\t2\n특별 수당\t5\t\t";
  const row=parsePayrollText(header+table);
  expect(payrollTotals(row.data.lines).net).toBe(14n);
  expect(()=>parsePayrollText(header+table.replace("국민연금\t2","국민연금\t"))).toThrow();
  expect(()=>parsePayrollText(header+"급여\t1\t소득세\t2")).toThrow();
});

it("requires a parent or explicitly standalone holding before counting an imported security",async()=>{
  const uid=login(),holding=sample()[1];delete holding.parentKey;
  const [unknown]=await previewImport(uid,[holding]);
  expect(unknown).toMatchObject({status:"확인 필요"});expect(unknown.save).toBeUndefined();
  holding.data.parentId="";
  await register(uid,[holding]);
});

it("merges a confirmed external statement with earlier deposit, payment day and noncash references",async()=>{
  const uid=login(), draft=structuredClone(sampleFinancialDraft);
  const {record}=validateFinancialDraft(draft);
  await register(uid,[{...record,key:"legacy-synthetic",data:{...record.data,deposit:0,taxYear:2032,
    paidOn:"2032-04-28",memo:"synthetic",taxReferences:{hiwell:1,farm:3}}}]);
  const proposed=await previewPayrollStatement(uid,record);
  expect(proposed.save).toBeUndefined();
  const matched=await previewPayrollStatement(uid,record,proposed.candidates[0].id);
  expect(matched.status).toBe("기존 항목 수정");
  expect((await applyImport([matched],new Set([0])))[0].ok).toBe(true);
  const {ledger}=await readFinancialLedgers(uid);
  expect(ledger.payroll).toHaveLength(1);
  expect(ledger.payroll[0]).toMatchObject({statement:{source:"payroll_statement",asOf:draft.asOf},deposit:0,taxYear:2032,paidOn:"2032-04-28",memo:"synthetic",taxReferences:{hiwell:10,farm:3}});
  expect((await previewPayrollStatement(uid,record,matched.target)).status).toBe("변경 없음");
  const other=login();
  await expect(previewPayrollStatement(other,record,matched.target)).rejects.toThrow("비교 대상");
  expect(await previewPayrollStatement(other,record)).toMatchObject({status:"신규 등록",candidates:[]});
});

it("skips reordered statements and keeps confirmed dates, deposits and tax references when the source is silent",async()=>{
  const uid=login(),draft=structuredClone(sampleFinancialDraft);
  draft.payload.deposit=0;draft.payload.paidOn="2032-04-26";draft.payload.taxYear=2032;
  const original=validateFinancialDraft(draft).record;
  await register(uid,[original]);
  const altered=structuredClone(draft);
  altered.asOf=null;altered.payload.deposit=null;altered.payload.paidOn=null;altered.payload.taxYear=null;
  altered.payload.lines=altered.payload.lines.filter(l=>l.group!=="hiwell").reverse();
  const preview=await previewPayrollStatement(uid,validateFinancialDraft(altered).record);
  expect(preview.status).toBe("변경 없음");expect(preview.save).toBeUndefined();
  expect(preview.payrollComparison.filter(r=>r.changes.includes("기존 확인값 유지")).map(r=>r.label)).toEqual(expect.arrayContaining([
    "실제 입금액","실제 지급일","세법상 귀속연도","자료 기준일","(과표) 하이웰포인트"]));
  expect(preview.after.deposit).toBe(0);
  altered.payload.lines.find(l=>l.label==="기본급").label="기본 급여";
  const edit=await previewPayrollStatement(uid,validateFinancialDraft(altered).record,preview.target);
  expect(edit.status).toBe("기존 항목 수정");
  expect(edit.payrollComparison.filter(r=>r.changes.includes("항목명 변경"))).toHaveLength(1);
  expect(await applyImport([edit],new Set())).toEqual({});
  expect((await readFinancialLedgers(uid)).ledger.payroll[0].lines.some(l=>l.label==="기본급")).toBe(true);
  expect((await applyImport([edit],new Set([0])))[0].ok).toBe(true);
  expect((await readFinancialLedgers(uid)).ledger.payroll[0]).toMatchObject({
    deposit:0,paidOn:"2032-04-26",taxReferences:{hiwell:10},statement:{asOf:draft.asOf}});
});

it("previews aggregate savings against saved detail, retains it on replay and blocks conflicting totals",async()=>{
  const uid=login(),record=parsePayrollText(novemberStatement);
  const details=[{label:"가상 저축",group:"separate",amount:400000},{label:"가상 상환",group:"separate",amount:300000}];
  const original={...record,data:{...record.data,lines:[...record.data.lines.filter(l=>l.group!=="separate"),...details]}};
  const first=await previewPayrollStatement(uid,original);
  expect(await applyImport([first],new Set())).toEqual({});
  expect((await readFinancialLedgers(uid)).ledger.payroll).toHaveLength(0);
  expect((await applyImport([first],new Set([0])))[0].ok).toBe(true);
  const same=await previewPayrollStatement(uid,record);
  expect(same.status).toBe("변경 없음");expect(same.after.lines.filter(l=>l.group==="separate")).toEqual(details);
  const mismatch=parsePayrollText(novemberStatement.replace("700,000","700,001").replace("2,995,000","2,994,999"));
  const conflict=await previewPayrollStatement(uid,mismatch);expect(conflict.save).toBeUndefined();expect(conflict.message).toContain("저축·상환");
  const {ledger}=await readFinancialLedgers(uid);
  expect(ledger.payroll[0]).toMatchObject({deposit:null,paidOn:null,cumulativePay:49500000});
  expect(ledger.transactions).toHaveLength(0);
  const annual=annualIncome(financialSnapshot(ledger,new Date("2032-12-10T00:00:00Z")),ledger.transactions,2032,"paid");
  expect(annual.statementNet.amount).toBe(2995000n);expect(annual.bank.total.amount).toBeNull();expect(annual.salary.gross.amount).toBeNull();
});
