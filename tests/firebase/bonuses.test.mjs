import { randomUUID } from "node:crypto";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, doc, getDocFromServer, getDocs, setDoc, updateDoc, deleteDoc, serverTimestamp, writeBatch } from "firebase/firestore";
import { beforeAll, afterAll, it, expect, vi } from "vitest";
import { awardSchedule, bonusSchema, futureCash, matchesYear, receivedGross } from "../../src/lib/finance/bonuses";
import { readBonus, writeBonus } from "../../src/lib/firebase/bonuses";
import { cashFlow } from "../../src/lib/finance/transactions";
import { summarize } from "../../src/lib/finance/balances";

const uid = randomUUID();
let client, env;
vi.mock("../../src/lib/firebase/client",()=>({getFirebaseClient:()=>client}));
const payment = (extra={}) => ({id:randomUUID(),form:"현금",state:"예정",plannedOn:"2032-01-11",paidOn:null,
  planned:31,gross:null,net:null,withholding:null,deductions:null,deductionNote:"",ratioBps:null,
  security:"",quantity:"",receiptValue:null,incomeId:"",...extra});
const award = (extra={}) => ({kind:"PS",performanceYear:2031,taxYear:null,form:"현금",status:"예상",plannedOn:"2032-01-11",
  estimated:91,confirmed:null,memo:"",payments:[],...extra});
const paid = extra => payment({state:"지급",paidOn:"2032-02-02",gross:34,net:31,withholding:2,deductions:1,...extra});
const ref = name => collection(client.db,"users",uid,name);
const income = {kind:"income",category:"성과급",day:"2032-02-02",amount:31,title:"테스트 입금",memo:"",accountId:"",destinationId:"",
  schemaVersion:1,source:"manual",status:"actual",createdAt:serverTimestamp(),updatedAt:serverTimestamp()};
beforeAll(async()=>{
  env = await initializeTestEnvironment({projectId:"demo-finanpt-test",firestore:{host:"127.0.0.1",port:18080}});
  client={db:env.authenticatedContext(uid).firestore(),auth:{currentUser:{uid}}};
});
afterAll(async()=>{
  if (!env) return;
  await env.withSecurityRulesDisabled(async ctx=>{
    for(const name of ["bonuses","transactions"]) {
      const docs = await getDocs(collection(ctx.firestore(),"users",uid,name));
      for(const d of docs.docs) {
        if(name==="bonuses") for(const p of (await getDocs(collection(d.ref,"payments"))).docs) await deleteDoc(p.ref);
        await deleteDoc(d.ref);
      }
    }
  });
  await env.cleanup();
});
it.each(["PS","PI","기타"])("preserves %s estimates, confirmations, issued shares and partial receipts through CRUD",async kind=>{
  const id=await writeBonus(uid,null,award({kind}));
  const initial=await readBonus(uid,id);
  expect(initial).toMatchObject({kind,status:"예상",estimated:91,confirmed:null});
  const bank=doc(ref("transactions"));
  await setDoc(bank,income);
  const before=(await getDocFromServer(bank)).data();
  const cash=paid({incomeId:bank.id,ratioBps:3500});
  const stock=payment({form:"이연 주식",plannedOn:"2033-09-01",planned:61,quantity:"1.375",security:"가상 종목",ratioBps:6500});
  const plan=award({kind,status:"확정",confirmed:95,payments:[payment({id:cash.id}),stock]});
  await writeBonus(uid,initial,plan);
  const confirmed=await readBonus(uid,id);
  await writeBonus(uid,confirmed,{...plan,status:"부분 지급",payments:[cash,stock]});
  const partial=await readBonus(uid,id);
  expect(partial).toMatchObject({estimated:91,confirmed:95,taxYear:null,status:"부분 지급"});
  expect(receivedGross(partial)).toBe(34n);
  expect(matchesYear(partial,"performance","2031")).toBe(true);
  expect(matchesYear(partial,"paid","2031")).toBe(false);
  expect(matchesYear(partial,"paid","2032")).toBe(true);
  expect(awardSchedule(partial,"planned","2033")).toEqual([{day:"2033-09-01",phase:"예정",form:"이연 주식",state:"예정"}]);
  await expect(writeBonus(uid,confirmed,null)).rejects.toThrow("다른 곳");
  await writeBonus(uid,partial,{...partial,status:"지급 완료",taxYear:2032,payments:[cash,{...stock,state:"지급",paidOn:"2033-09-02",gross:61,receiptValue:61}]});
  const done=await readBonus(uid,id);
  expect(receivedGross(done)).toBe(95n);
  expect(done.payments[1].receiptValue).toBe(61);
  expect(futureCash(done,"2031-12-01")).toEqual([]);
  expect((await getDocFromServer(bank)).data()).toEqual(before);
  expect(cashFlow([before],"2032-01-01","2032-12-31").income).toBe(31n);
  expect(summarize((await getDocs(ref("balances"))).docs.map(d=>d.data())).assetTotal).toBeNull();
  await writeBonus(uid,done,null);
  expect(await readBonus(uid,id)).toBeNull();
  expect((await getDocs(collection(doc(ref("bonuses"),id),"payments"))).empty).toBe(true);
  expect((await getDocFromServer(bank)).data()).toEqual(before);
});
it("separates projected cash by date and form, unknown and zero, with no inferred tax",()=>{
  const rows=[payment({planned:null}),payment({planned:0,form:"이연 현금"}),payment({form:"주식"}),payment({state:"취소"}),payment({plannedOn:"2030-01-01"}),paid({})];
  const b=award({status:"부분 지급",payments:rows});
  expect(futureCash(b,"2032-01-01").map(f=>f.amount)).toEqual([null,0]);
  expect(futureCash(award({confirmed:0}),"2032-01-01")[0].amount).toBe(0);
  expect(futureCash(award({status:"취소"}),"2032-01-01")).toEqual([]);
  expect(receivedGross(award({payments:[paid({gross:null})]}))).toBeNull();
  expect(receivedGross(award({payments:[paid({gross:0})]}))).toBe(0n);
  for (const patch of [{estimated:-1},{confirmed:1.5},{taxYear:23},{plannedOn:"2031-02-29"},
    {payments:[payment({ratioBps:10001})]},{payments:[payment({gross:0})]},{status:"지급 완료"},
    {payments:[payment({ratioBps:6000}),payment({ratioBps:6000})]},{status:"지급 완료",payments:[paid({}),payment()]}]) {
    expect(bonusSchema.safeParse(award(patch)).success).toBe(false);
  }
});
it("isolates award and installment access and checks new links and writes at the DB boundary",async()=>{
  const p=payment();
  const id=await writeBonus(uid,null,award({payments:[p]}));
  const own=doc(ref("bonuses"),id), installment=doc(own,"payments",p.id);
  const denied={code:"permission-denied"};
  for(const actor of [env.authenticatedContext(randomUUID()),env.unauthenticatedContext()]) {
    for(const path of [own.path,installment.path]) {
      const other=doc(actor.firestore(),path);
      await expect(getDocFromServer(other)).rejects.toMatchObject(denied);
      await expect(getDocs(other.parent)).rejects.toMatchObject(denied);
      await expect(updateDoc(other,{updatedAt:serverTimestamp()})).rejects.toMatchObject(denied);
      await expect(deleteDoc(other)).rejects.toMatchObject(denied);
    }
  }
  const row=await readBonus(uid,id);
  const missing=doc(ref("transactions"));
  await expect(writeBonus(uid,row,{...row,status:"부분 지급",payments:[paid({id:p.id,incomeId:missing.id})]})).rejects.toThrow("수입 거래");
  await setDoc(missing,{...income,kind:"expense",category:"생활비"});
  await expect(writeBonus(uid,row,{...row,status:"부분 지급",payments:[paid({id:p.id,incomeId:missing.id})]})).rejects.toThrow("수입 거래");
  await expect(updateDoc(own,{estimated:-5,updatedAt:serverTimestamp()})).rejects.toMatchObject(denied);
  await expect(updateDoc(installment,{gross:-1,updatedAt:serverTimestamp()})).rejects.toMatchObject(denied);
  const invalid = writeBatch(client.db);
  invalid.update(own,{updatedAt:serverTimestamp()});
  invalid.update(installment,{planned:-1,updatedAt:serverTimestamp()});
  await expect(invalid.commit()).rejects.toMatchObject(denied);
  await expect(deleteDoc(installment)).rejects.toMatchObject(denied);
});

it("uses installment dates for both the schedule and its year filter", () => {
  const header = award({ plannedOn: "2030-01-01", taxYear: 2034 });
  expect(matchesYear(header, "planned", "2030")).toBe(true);
  const split = { ...header, status: "부분 지급", payments: [paid({}), payment({ form: "이연 주식", plannedOn: "2033-03-01" })] };
  for (const basis of ["planned", "paid"]) {
    for (const year of ["2030", "2031", "2032", "2033", "2034"]) {
      expect(matchesYear(split, basis, year)).toBe(awardSchedule(split, basis, year).length > 0);
    }
  }
  expect(matchesYear(split, "performance", "2031")).toBe(true);
});

it("approves partial notices under owner rules, preserves sibling installments and rejects stale approval",async()=>{
  const {bonusNoticeRecords,previewBonusNotice}=await import("../../src/lib/firebase/bonus-notice");
  const base={kind:"PI",performanceYear:2080};
  const estimate={...base,status:"예상",estimated:200};
  const preview=async(patch,target="",matches=[])=>previewBonusNotice(uid,patch,await bonusNoticeRecords(uid,patch),target,matches,(patch.payments??[]).map(()=>randomUUID()));
  const initial=await preview(estimate);
  expect((await bonusNoticeRecords(uid,estimate)).awards).toHaveLength(0);
  const id=await initial.save();
  await expect(initial.save()).rejects.toThrow();
  await expect(preview(estimate,"new")).rejects.toThrow("같은 안내");
  const first=await readBonus(uid,id);
  const bank=doc(ref("transactions"));
  await setDoc(bank,income);
  const cash=paid({incomeId:bank.id});
  const dc=payment({form:"DC",planned:45});
  await writeBonus(uid,first,{...first,status:"부분 지급",confirmed:120,payments:[cash,dc]});
  const patch={...base,payments:[{form:"DC",state:"지급",paidOn:"2081-01-04",dcContribution:0}]};
  await expect(preview(patch)).rejects.toThrow("선택");
  await expect(preview(patch,id)).rejects.toThrow("회차");
  const plan=await preview(patch,id,[dc.id]);
  expect((await readBonus(uid,id)).payments[1].state).toBe("예정");
  const before=await readBonus(uid,id);
  await writeBonus(uid,before,{...before,memo:"가상 동시 수정"});
  await expect(plan.save()).rejects.toThrow("변경");
  await (await preview(patch,id,[dc.id])).save();
  const stored=await readBonus(uid,id);
  expect(stored).toMatchObject({estimated:200,confirmed:120,memo:"가상 동시 수정",payments:[cash,{id:dc.id,dcContribution:0,planned:45}]});
  expect((await preview(patch,id)).changed).toBe(false);
  const other=await writeBonus(uid,null,{...award(),...base,status:"부분 지급",payments:[paid({incomeId:bank.id})]});
  await expect(preview({...base,estimated:210})).rejects.toThrow("선택");
  const change=await preview({...base,estimated:210},id);
  expect(change.warnings.join(" ")).toContain("같은 입금 거래");
  await change.save();
  expect((await readBonus(uid,other)).estimated).toBe(91);
  expect((await getDocFromServer(bank)).data().amount).toBe(31);
  const {previewImport}=await import("../../src/lib/firebase/import-ledger");
  const [replacement]=await previewImport(uid,[{key:"partial-test",type:"bonus",action:"update",targetId:id,data:{payments:[cash]}}]);
  expect(replacement.message).toContain("기존 회차가 삭제됩니다");
  expect((await readBonus(uid,id)).payments).toHaveLength(2);
  const parent=doc(ref("bonuses"),id);
  for(const invalid of [{net:1},{dcContribution:-1},{form:"현금",dcContribution:1}]){
    const batch=writeBatch(client.db);
    batch.update(parent,{updatedAt:serverTimestamp()});
    batch.update(doc(parent,"payments",dc.id),{...invalid,updatedAt:serverTimestamp()});
    await expect(batch.commit()).rejects.toMatchObject({code:"permission-denied"});
  }
});
