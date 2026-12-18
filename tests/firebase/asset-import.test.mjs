import {readFileSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {initializeTestEnvironment} from "@firebase/rules-unit-testing";
import {collection,doc,getDocs,getDoc,deleteDoc,updateDoc,serverTimestamp} from "firebase/firestore";
import {it,expect,beforeAll,beforeEach,afterAll,vi} from "vitest";
import {assetChecks,assetExample,readAssetDocument} from "../../src/lib/finance/asset-import";
import {readSalaryDocument} from "../../src/lib/finance/contract-salary";
import {readDebtDocument} from "../../src/lib/finance/debt-import";
import {importGuide} from "../../src/lib/finance/import-guide";
import {readFinancialDraft} from "../../src/lib/finance/financial-data-import";
import {readBonusNotice} from "../../src/lib/finance/bonus-import";
import {assetRecords,previewAssets,proposedChoices,rowsForChecks} from "../../src/lib/firebase/asset-import";
import {writeBalance} from "../../src/lib/firebase/balances";
import {reviewIssues,relationshipError} from "../../src/lib/finance/asset-review";
import {readWonEdit,summarize} from "../../src/lib/finance/balances";
import {assetTrend} from "../../src/lib/finance/valuation-history";
import {financialSnapshot} from "../../src/lib/finance/snapshot";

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
    for(const id of users)for(const name of ["balances","valuations"]){
      const rows=await getDocs(collection(db,"users",id,name));
      await Promise.all(rows.docs.map(row=>deleteDoc(row.ref)));
    }
  });
  await env.cleanup();
});
const [bank,wrap,cash,stock]=assetExample.payload.items;
const data=(items,checks)=>({...assetExample,payload:{items,checks}});
const read=()=>assetRecords(uid);
const choice=(target="new",parent="")=>({target,parent,skip:false});
async function plan(d,selected) {
  const records=await read();
  return previewAssets(uid,d,selected??proposedChoices(d.payload.items,records.assets),records);
}
const save=async(...args)=>(await plan(...args)).save();
const book=name=>collection(client.db,"users",uid,name);
const initial={a:choice(),b:choice(),c:choice("new","row:b"),d:choice("new","row:b"),e:choice()};

it("generated guide equals all five prompts with validated examples and schemas",()=>{
  const file=readFileSync("FinanPT_Import_Schema.md","utf8").replaceAll("\r\n","\n");
  expect(file).toBe(importGuide());
  const blocks=file.split("```json\n").slice(1).map(s=>s.split("\n```")[0]);
  expect(blocks).toHaveLength(10);
  for(const [i,parse] of [readAssetDocument,readFinancialDraft,readBonusNotice,readDebtDocument,readSalaryDocument].entries()){
    expect(JSON.parse(blocks[i*2]).properties.schemaVersion.const).toBe(2);
    expect(parse(blocks[i*2+1])).toBeTruthy();
    expect(parse("# 추출\n```json\n"+blocks[i*2+1]+"\n```")).toBeTruthy();
  }
});
it.each([{currency:"USD"},{schemaVersion:1},{documentType:"Consultation_Result"},
  {payload:{items:[{...bank,amount:1.1}]}},{payload:{items:[bank,bank]}},
  {payload:{items:[{...stock,includedIn:"missing"}]}},{payload:{items:[{...bank,accountNumber:"not allowed"}]}}
])("rejects invalid documents %#",patch=>{
  expect(()=>readAssetDocument(JSON.stringify({...assetExample,...patch}))).toThrow();
});
it("separates signed gains, signed returns, source totals and groups without adding subtotal rows",()=>{
  const items=[{...stock,includedIn:undefined,group:"해외"},{...stock,ref:"x",includedIn:undefined,profit:9,returnPct:"+1.01"}];
  const checks=[{view:"investments",amount:600,profit:4,returnPct:"-0.07",coverage:"full"},{view:"investments",group:"해외",amount:300,coverage:"full"}];
  const d=readAssetDocument(JSON.stringify(data(items,checks)));
  expect(assetChecks(d,items).map(c=>c.calculated)).toEqual([600n,4n,null,300n]);
  expect(assetChecks(d,items.map(i=>({...i,amount:null})))[0].calculated).toBeNull();
});
it("blocks a full discrepancy, supports partial coverage and never invents items from checks",async()=>{
  const c={view:"accounts",amount:5555,coverage:"full"};
  await expect(plan(data([bank],[c]))).rejects.toThrow("합계");
  await expect(plan(data([],[c]))).rejects.toThrow("소계");
  await save(data([bank],[{...c,coverage:"partial"}]));
  expect((await read()).assets).toHaveLength(1);
});
it("bank deposits, savings, subscriptions, cooperative shares and true zero remain distinct",async()=>{
  const rows=["예금","적금","청약통장","출자금"].map((name,i)=>({...bank,ref:"a"+i,name,category:["예금","적금","기타","기타"][i],amount:i}));
  expect(proposedChoices(rows,[]).a0.skip).toBe(true);
  await save(data(rows),Object.fromEntries(rows.map(r=>[r.ref,choice()])));
  expect(summarize((await read()).assets).assetTotal).toBe(6n);
});
it("mixed atomic save links cash, products and pension without extra totals, contributions or transactions",async()=>{
  const pension={...stock,view:"pensions",includedIn:"e",ref:"f",amount:500};
  const input=data([...assetExample.payload.items,pension],assetExample.payload.checks);
  const preview=await plan(input,{...initial,f:choice("new","row:e")});
  expect((await read()).assets).toHaveLength(0);
  await preview.save();
  const {assets,history}=await read();
  expect(assets).toHaveLength(6);
  expect(history).toHaveLength(6);
  expect(summarize(assets,true).net).toBe(2200n);
  expect(assetTrend(assets,history,"2025-01-01","2025-12-31")[0].total).toBe(2200n);
  expect(financialSnapshot({balances:assets,noDebt:true,transactions:[],payroll:[],bonuses:[]},new Date("2025-05-01")).balances.assets).toBe(2200n);
  expect((await getDocs(book("transactions"))).empty).toBe(true);
});
it("requires explicit inclusion decisions even with a single broker, permits standalone holdings without quantity",async()=>{
  const row={...stock,includedIn:undefined,institution:"가상증권"};
  await expect(plan(data([row]))).rejects.toThrow("포함");
  await save(data([row]),{d:choice("new","independent")});
  expect(summarize((await read()).assets).assetTotal).toBe(300n);
});
it("does not overwrite whole values with brokerage cash or pair duplicate names and unknown institutions",async()=>{
  await save(data([wrap]));
  const {assets}=await read();
  const r={...cash,name:wrap.name,includedIn:undefined};
  await expect(plan(data([r]),{c:choice(assets[0].id)})).rejects.toThrow("구분");
  expect(proposedChoices([{...wrap,institution:undefined}],assets).b.target).toBe("");
  expect(proposedChoices([{...wrap,institution:"다른 기관"}],assets).b.target).toBe("");
  expect(proposedChoices([wrap],[...assets,...assets]).b.target).toBe("");
  expect(proposedChoices([wrap,{...wrap,ref:"j"}],assets).b.target).toBe("");
  await expect(plan(data([wrap,{...wrap,ref:"j"}]),{b:choice(assets[0].id),j:choice(assets[0].id)})).rejects.toThrow("여러 행");
});
it("same names across two accounts stay independent and excluded screenshot overlaps produce no writes",async()=>{
  const rows=[wrap,{...wrap,ref:"j"},stock,{...stock,ref:"k",includedIn:"j"},{...stock,ref:"l"}];
  await save(data(rows),{...initial,j:choice(),k:choice("new","row:j"),l:{skip:true}});
  const {assets}=await read();
  expect(assets).toHaveLength(4);
  expect(new Set(assets.filter(r=>r.scope==="holding").map(r=>r.parentId)).size).toBe(2);
  expect(summarize(assets).assetTotal).toBe(1000n);
});
it("keeps exact decimals, measured gains, product details and omitted positions in sparse imports",async()=>{
  const fund={...stock,market:"가상시장",code:"ETF1",currency:"USD",quantity:"0.123456789012345678",foreignAmount:"0.009100",purchase:301};
  await save(data([wrap,fund,bank]),initial);
  const first=await read(), old=first.assets.find(a=>a.name===stock.name);
  const updated={...stock,includedIn:undefined,quantity:"0.25",profit:8,returnPct:"+1.02"};
  const patch={d:choice(old.id)};
  const preview=await plan(data([updated]),patch);
  expect(preview.plans[0].notes.join()).toContain("0.123456789012345678 → 0.25");
  await preview.save();
  const {assets,history}=await read();
  expect(assets).toHaveLength(3);
  expect(assets.find(a=>a.id===old.id).assetInfo.currency).toBe("USD");
  expect(history.find(p=>p.balanceId===old.id).figures).toMatchObject({purchase:301,profit:8,quantity:"0.25",foreignAmount:"0.009100"});
  expect(summarize(assets).assetTotal).toBe(1500n);
});
it("replay, same day correction, equal balance on a new date, older import and manual edits preserve history",async()=>{
  const d=data([{...bank,interestRate:"3.000",openedOn:"2020-01-01"}]);
  await save(d);
  expect((await plan(d)).changed).toBe(false);
  await save(data([{...bank,amount:800}]));
  expect((await read()).history).toHaveLength(1);
  await save(data([{...bank,asOf:"2025-04-05",amount:800}]));
  await save(data([{...bank,asOf:"2024-01-01",amount:0}]));
  const current=await read(),a=current.assets[0];
  expect(a).toMatchObject({amount:800,asOf:"2025-04-05",assetInfo:{interestRate:"3.000"}});
  expect(current.history).toHaveLength(3);
  await writeBalance(uid,a,{...a,amount:900});
  expect((await read()).assets[0].assetInfo.interestRate).toBe("3.000");
});
it("blocks missing amount, missing day and future day; individual dates take precedence",async()=>{
  await expect(plan(data([{...bank,amount:null}]))).rejects.toThrow("미확인");
  await expect(plan({...data([bank]),asOf:null})).rejects.toThrow("기준일");
  await expect(plan(data([{...bank,asOf:"2999-01-01"}]))).rejects.toThrow("미래");
  await save({...data([{...bank,asOf:"2024-02-29"}]),asOf:null});
  expect((await read()).assets[0].asOf).toBe("2024-02-29");
});
it("rejects concurrent edits, foreign reads, forged extra fields and preserves both sides on failure",async()=>{
  await save(data([bank]));
  const p=await plan(data([{...bank,amount:999},wrap]));
  await save(data([{...bank,amount:777}]));
  await expect(p.save()).rejects.toThrow("변경");
  const {assets}=await read();
  expect(assets).toHaveLength(1);
  expect(assets[0].amount).toBe(777);
  await expect(assetRecords(randomUUID())).rejects.toThrow("로그인");
  const outsider=env.authenticatedContext(randomUUID()).firestore();
  await expect(getDoc(doc(outsider,"users",uid,"balances",assets[0].id))).rejects.toMatchObject({code:"permission-denied"});
  const point=doc(book("valuations"),assets[0].id+"_"+assets[0].asOf);
  await expect(updateDoc(point,{figures:{quantity:"-1"},updatedAt:serverTimestamp()})).rejects.toMatchObject({code:"permission-denied"});
});
it("rolls back every write if one valuation violates rules",async()=>{
  const p=await plan(data([bank,wrap]));
  p.plans[1].figures={quantity:"-1"};
  await expect(p.save()).rejects.toMatchObject({code:"permission-denied"});
  expect((await read()).assets).toHaveLength(0);
  expect((await read()).history).toHaveLength(0);
});
it("imports a larger account list as a single unit",async()=>{
  const rows=Array.from({length:32},(_,i)=>({...bank,name:"가상"+i,ref:"a"+i}));
  await save(data(rows));
  await save(data(rows.map(r=>({...r,asOf:"2025-04-04"}))));
  expect((await read()).history).toHaveLength(64);
});

it("same-view pension totals use the parent once, and a product subtotal still uses its rows",async()=>{
  const rows=[{...wrap,view:"pensions",name:"가상 DC",category:"연금"},
    {...cash,view:"pensions",category:"연금"},{...stock,view:"pensions",group:"펀드"}];
  const input=data(rows,[{view:"pensions",amount:500,coverage:"full"},
    {view:"pensions",group:"펀드",amount:300,coverage:"full"}]);
  expect(assetChecks(input,rows).map(c=>c.delta)).toEqual([0n,0n]);
  const unlinked=rowsForChecks(rows,{...initial,d:choice("new","independent")},[]);
  expect(assetChecks(input,unlinked)[0].delta).toBe(-300n);
  await save(input,initial);
  expect(summarize((await read()).assets).assetTotal).toBe(500n);
});
it("cash-only and investment-only disclosures require deliberate standalone decisions",async()=>{
  const cma={...cash,includedIn:undefined,institution:"가상증권",name:"가상 CMA"};
  const etf={...stock,includedIn:undefined,institution:"가상증권"};
  await save(data([cma]),{c:choice("new","independent")});
  const current=await read();
  expect(current.assets[0].scope).toBe("holding");
  expect(proposedChoices([etf],current.assets).d.parent).toBe("");
  await save(data([etf]),{d:choice("new","independent")});
  expect(summarize((await read()).assets).assetTotal).toBe(500n);
});
it("protects same-day linked observations and historical currencies from reclassification",async()=>{
  const rows=[wrap,{...stock,currency:"USD",foreignAmount:"2.101"}];
  await save(data(rows),initial);
  const {assets}=await read();
  const old=assets.find(a=>a.scope==="holding");
  const r={...stock,includedIn:undefined};
  await expect(plan(data([r]),{d:choice(old.id,"independent")})).rejects.toThrow("포함 관계");
  await expect(plan(data([{...r,currency:"JPY"}]),{d:choice(old.id)})).rejects.toThrow("통화");
  expect((await plan(data([r]),{d:choice(old.id)})).changed).toBe(false);
});
it("keeps exact sums above the single-value safe integer limit and refuses identity fields",()=>{
  const rows=[bank,{...bank,ref:"z",amount:Number.MAX_SAFE_INTEGER}];
  expect(assetChecks(assetExample,rows)[0].calculated).toBe(9007199254741991n);
  for(const extra of [{name:"000-0000000-000"},{institution:"user@example.invalid"},{id:"not-allowed"},{quantity:"-2"}])
    expect(()=>readAssetDocument(JSON.stringify(data([{...bank,...extra}])))).toThrow();
});
it("keeps a prior quantity dated rather than silently copying it into a later partial observation",async()=>{
  await save(data([wrap,{...stock,quantity:"1.001"}]),initial);
  const {assets}=await read();
  const target=assets.find(a=>a.name===stock.name);
  const p=await plan(data([{...stock,includedIn:undefined,asOf:"2025-05-01"}]),{d:choice(target.id)});
  expect(p.plans[0].kept.join()).toContain("1.001");
  await p.save();
  const {history}=await read();
  expect(history.find(a=>a.asOf==="2025-05-01").figures.quantity).toBeUndefined();
  expect(history.find(a=>a.balanceId===target.id&&a.asOf===assetExample.asOf).figures.quantity).toBe("1.001");
});

const linked={...stock,code:"ETF1",market:"KR",institution:wrap.institution};
const standalone={...cash,institution:"가상증권",includedIn:undefined};
it("reuses confirmed components with different refs, order and prices, never a ref as identity",async()=>{
  await save(data([wrap,linked,standalone]),{...initial,c:choice("new","independent")});
  const before=await read();
  const rows=[{...linked,ref:"a07",includedIn:undefined},{...standalone,ref:"a09"},{...wrap,ref:"y"}];
  const replay=await plan(data(rows));
  expect(replay.changed).toBe(false);
  expect(replay.plans[0].value.parentId).toBe(replay.plans[2].id);
  expect(replay.plans[1].value.parentId).toBe("");
  const later=rows.map(r=>({...r,amount:r.amount+5,asOf:"2025-04-04"}));
  await save(data([...later,bank]));
  const after=await read();
  expect(before.assets).toHaveLength(3);
  expect(after.assets).toHaveLength(4);
  expect(after.history).toHaveLength(7);
  expect(summarize(after.assets).assetTotal).toBe(1710n);
});
it("matches identical products only with their identified accounts",async()=>{
  const rows=[wrap,{...wrap,ref:"z",name:"가상 별도 계좌"},linked,{...linked,ref:"q",includedIn:"z"}];
  await save(data(rows),{...initial,z:choice(),q:choice("new","row:z")});
  const {assets}=await read();
  expect(proposedChoices([{...linked,includedIn:undefined}],assets).d.target).toBe("");
  const matched=proposedChoices([...rows].reverse(),assets);
  expect(matched.d.target).toBeTruthy();
  expect(matched.q.target).not.toBe(matched.d.target);
  expect((await plan(data(rows))).changed).toBe(false);
});
it("requests review for legacy, changed instrument, orphan, conflicting inclusion and duplicate targets",async()=>{
  await save(data([wrap,linked]),initial);
  const {assets}=await read();
  const parent=assets.find(a=>a.scope==="account"),product=assets.find(a=>a.scope==="holding");
  expect(proposedChoices([wrap],[{...parent,assetInfo:undefined}]).b.target).toBe("");
  for(const patch of [{market:"US"},{code:"ETF2"},{institution:"다른 기관"},{name:"별칭"}])
    expect(proposedChoices([{...linked,...patch,includedIn:undefined}],assets).d.target).toBe("");
  const rows=[{...linked,includedIn:undefined}];
  const picks={d:choice(product.id)};
  expect(reviewIssues(data(rows),picks,[product])[0].field).toBe("parent");
  expect(relationshipError(rows[0],rows,{d:choice(product.id,"independent")},assets)).toContain("충돌");
  const both=data([wrap,{...wrap,ref:"dup"}]);
  expect(reviewIssues(both,{b:choice(parent.id),dup:choice(parent.id)},assets).filter(i=>i.label==="중복 대응")).toHaveLength(2);
});
it("requires reconfirmation of independent assets when a new broker total may overlap",async()=>{
  await save(data([standalone]),{c:choice("new","independent")});
  const rows=[standalone,wrap],{assets}=await read(),picks=proposedChoices(rows,assets);
  expect(reviewIssues(data(rows),picks,assets)[0].field).toBe("parent");
  await expect(plan(data(rows))).rejects.toThrow("중복");
  await save(data(rows),{...picks,c:choice(assets[0].id,"row:b")});
  expect(summarize((await read()).assets).assetTotal).toBe(500n);
});
it("blocks self, cycles, wrong kind and unowned parents before comparison",async()=>{
  const rows=[standalone,bank,{...linked,includedIn:undefined}];
  for(const parent of ["row:c","row:a","row:d","x".repeat(20)]){
    const picks={a:choice(),c:choice("new",parent),d:choice("new","row:c")};
    expect(reviewIssues(data(rows),picks,[]).filter(i=>i.field==="parent")).toHaveLength(2);
    await expect(plan(data(rows),picks)).rejects.toThrow("포함");
  }
});
it("keeps invalid excluded edits out of validation and atomic writes",async()=>{
  const rows=[bank,{...linked,amount:null,name:"",asOf:"2025-02-29",includedIn:undefined}];
  const picks={a:choice(),d:{...choice(),skip:true}};
  expect(reviewIssues(data(rows),picks,[],{"d:amount":"-9"})).toEqual([]);
  await save(data(rows),picks);
  expect((await read()).assets).toHaveLength(1);
  picks.d.skip=false;
  expect(reviewIssues(data(rows),picks,[],{"d:amount":"-9"}).map(i=>i.field)).toEqual(expect.arrayContaining(["amount","asOf","parent","name"]));
});
it.each(["NaN","Infinity","-Infinity","1e5","-1","1.0","12,34"," +3","9007199254740992","abc"])("rejects malformed KRW edit %s",value=>{
  expect(readWonEdit(value)).toBe("invalid");
});
it("distinguishes optional blank, zero and signed valuation gains",()=>{
  expect(readWonEdit("")).toBeUndefined();
  expect(readWonEdit("0")).toBe(0);
  expect(readWonEdit("9,007,199,254,740,991")).toBe(Number.MAX_SAFE_INTEGER);
  expect(readWonEdit("-1,234",true)).toBe(-1234);
  expect(readWonEdit("+1,234",true)).toBe(1234);
  expect(readWonEdit("-1.2",true)).toBe("invalid");
});

it("does not conflate products disclosed independently in two accounts with the same temporary ref",async()=>{
  await save(data([wrap,linked]),initial);
  const another={...wrap,name:"두번째 가상계좌"};
  await save(data([linked,another]),initial);
  const {assets}=await read();
  expect(new Set(assets.filter(b=>b.scope==="holding").map(b=>b.parentId)).size).toBe(2);
  expect((await plan(data([linked,another]))).changed).toBe(false);
});
it("rejects a full profit mismatch and accepts partial disclosure without fake zeroes",()=>{
  const rows=[wrap,linked];
  const doc=data(rows,[{view:"investments",coverage:"full",profit:-99}]);
  expect(reviewIssues(doc,initial,[]).map(i=>i.field)).toContain("check0");
  doc.payload.checks[0].coverage="partial";
  expect(reviewIssues(doc,initial,[])).toEqual([]);
  expect(assetChecks(doc,[])[0].calculated).toBeNull();
});

it("flags omitted independent components when a new broker total might duplicate them",async()=>{
  await save(data([standalone]),{c:choice("new","independent")});
  const preview=await plan(data([wrap]));
  expect(preview.overlaps.map(a=>a.name)).toEqual([standalone.name]);
  expect((await read()).assets).toHaveLength(1);
  expect((await plan(data([{...wrap,institution:"다른 증권사"}]))).overlaps).toHaveLength(0);
});
