import {randomUUID} from "node:crypto";
import {afterAll,beforeAll,expect,it,vi} from "vitest";
import {initializeTestEnvironment} from "@firebase/rules-unit-testing";
import {collection,doc,getDocs,serverTimestamp,setDoc,updateDoc} from "firebase/firestore";
import {syntheticSms,sectionTotalsSms} from "../fixtures/hynix-sms.mjs";
import {parsePayrollText} from "../../src/lib/finance/import-format";
import {PayrollDatesNeeded} from "../../src/lib/finance/hynix-payroll";
import {payrollTotals} from "../../src/lib/finance/payroll";
import {annualIncome} from "../../src/lib/finance/annual-income";
import {financialSnapshot} from "../../src/lib/finance/snapshot";
import {readFinancialLedgers} from "../../src/lib/firebase/snapshot";
import {previewImport,applyImport} from "../../src/lib/firebase/import-ledger";
import {writePayroll} from "../../src/lib/firebase/payroll";

it("recognizes a complete fictional SMS, punctuation and full-width whitespace, and keeps taxable references out of cash",()=>{
  const {data}=parsePayrollText(syntheticSms);
  expect(data).toMatchObject({period:"2032-04",scheduledOn:"2032-04-22",taxReferences:{hiwell:21,farm:8}});
  expect(data).not.toHaveProperty("deposit");expect(data).not.toHaveProperty("paidOn");
  expect(data.lines.filter(l=>l.group==="separate")).toEqual([{group:"separate",label:"저축/상환 (세부 미확인)",amount:230}]);
  expect(parsePayrollText(syntheticSms.replace("■ 지급내역","■ 지급내역 (단위: 원)\n(단위: 원)")).data).toEqual(data);
  expect(payrollTotals(data.lines)).toEqual({earnings:1600n,deductions:170n,separate:230n,afterDeductions:1430n,net:1200n});
});
it.each([
  [s=>s.replace("2032년 ",""),"missing year"],
  [s=>s.replace("2032년 4월","2032년 3월"),"conflicting periods"],
  [s=>s.replace("4월 22일","5월 22일"),"different payment month"],
  [s=>s+"\n지급 예정일: 2032-04-23","conflicting dates"],
  [s=>s.replace("4월 22일","4월 31일"),"invalid date"],
])("requires explicit dates for %s (%s)",(change)=>{
  const input=change(syntheticSms);
  expect(()=>parsePayrollText(input)).toThrow(PayrollDatesNeeded);
  expect(()=>parsePayrollText(input,{period:"2032-04",scheduledOn:"2032-02-30"})).toThrow(PayrollDatesNeeded);
  expect(parsePayrollText(input,{period:"2032-04",scheduledOn:"2032-05-01"}).data.scheduledOn).toBe("2032-05-01");
});
it.each([
  ["운동복 대여비 6","운동복 대여비","금액"],
  ["소득세 71","소득세 70","공제계 불일치 · 상세 계산 169원 / 개요 170원 / 차이 -1원"],
  ["기본급   1,300","기본급   1,301","총지급액 불일치 · 상세 계산 1601원"],
  ["1,200","1,210","차인지급액 불일치 · 상세 계산 1200원 / 개요 1210원 / 차이 -10원"],
  ["저축/상환, 230원","","저축/상환이 누락"],
  ["공제계 170","가상미분류합계 170","인식되지 않은 개요 항목"],
  ["고용보험 8","고용보험 8\n고용보험 8","공제계 불일치"],
])("blocks an incomplete or inconsistent payslip (%s)",(before,after,message)=>{
  expect(()=>parsePayrollText(syntheticSms.replace(before,after))).toThrow(message);
});
it("continues to parse generic text with an actual pay date",()=>{
  const row=parsePayrollText("대상연월: 2032-04\n실제 지급일: 2032-04-22\n기본급 150");
  expect(row.data.paidOn).toBe("2032-04-22");expect(row.data).not.toHaveProperty("scheduledOn");
});

let env,client;
vi.mock("../../src/lib/firebase/client",()=>({getFirebaseClient:()=>client}));
beforeAll(async()=>{env=await initializeTestEnvironment({projectId:"demo-finanpt-test",firestore:{host:"127.0.0.1",port: 18080}});});
afterAll(()=>env.cleanup());
function login(){const uid=randomUUID();client={auth:{currentUser:{uid}},db:env.authenticatedContext(uid).firestore()};return uid;}
it("saves once, retains references and no original SMS, creates no income entry and excludes unconfirmed pay from actuals",async()=>{
  const uid=login(),row=parsePayrollText(syntheticSms);
  const preview=await previewImport(uid,[row]);
  expect((await applyImport(preview,new Set([0])))[0].ok).toBe(true);
  expect((await previewImport(uid,[row]))[0].status).toBe("변경 없음");
  const {ledger}=await readFinancialLedgers(uid);expect(ledger.transactions).toHaveLength(0);
  expect(ledger.payroll).toHaveLength(1);expect(ledger.payroll[0]).toMatchObject({paidOn:null,deposit:null,scheduledOn:"2032-04-22",taxReferences:{hiwell:21,farm:8}});
  // A complete SMS uses one header and eleven ordered line documents in one transaction.
  expect(row.data.lines).toHaveLength(11);
  expect(ledger.payroll[0].lines).toEqual(row.data.lines);
  const docs=await getDocs(collection(client.db,"users",uid,"payslips"));
  expect(docs.size).toBe(12);
  const snapshot=financialSnapshot(ledger,new Date("2032-12-01T00:00:00Z"));
  expect(annualIncome(snapshot,[],2032,"paid").salary.gross.amount).toBeNull();
  const list=collection(client.db,"users",uid,"payslips"),all=JSON.stringify((await getDocs(list)).docs.map(d=>d.data()));
  expect(all).not.toMatch(/가상수신표식|FIXTURE-NOT-AN-ID|가상문의표식|000-0000-0000|Web발신|현재누계액/);
  const header=doc(list,preview[0].target);
  for(const patch of [{taxReferences:{hiwell:-1}},{taxReferences:{other:5}},{scheduledOn:"2032-04-31"},{paidOn:null,scheduledOn:null}]){
    await expect(updateDoc(header,{...patch,updatedAt:serverTimestamp()})).rejects.toMatchObject({code:"permission-denied"});
  }
});
it("updates a selected legacy payslip while preserving the actual date, bank link and confirmed deposit",async()=>{
  const uid=login(),income=doc(collection(client.db,"users",uid,"transactions"));
  await setDoc(income,{kind:"income",category:"급여",amount:1200,title:"가상 입금",day:"2032-04-22",accountId:"",destinationId:"",memo:"",source:"manual",status:"actual",schemaVersion:1,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
  const id=await writePayroll(uid,null,{period:"2032-04",paidOn:"2032-04-22",taxYear:null,lines:[{group:"earnings",label:"기본급",amount:10}],incomeId:income.id,deposit:1200,memo:"기존 메모"});
  const row=parsePayrollText(syntheticSms),[match]=await previewImport(uid,[row]);
  expect(match.save).toBeUndefined();expect(match.candidates[0].id).toBe(id);
  const chosen=await previewImport(uid,[row],{0:id});expect(chosen[0].status).toBe("기존 항목 수정");
  expect((await applyImport(chosen,new Set([0])))[0].ok).toBe(true);
  const {ledger}=await readFinancialLedgers(uid);expect(ledger.transactions).toHaveLength(1);expect(ledger.payroll).toHaveLength(1);
  expect(ledger.payroll[0]).toMatchObject({id,incomeId:income.id,paidOn:"2032-04-22",scheduledOn:"2032-04-22",deposit:1200,memo:"기존 메모"});
  await writePayroll(uid,ledger.payroll[0],{...ledger.payroll[0],paidOn:"2032-04-23"});
  const actual=parsePayrollText("대상연월: 2032-04\n실제 지급일: 2032-04-23\n기본급 1200");
  const [duplicate]=await previewImport(uid,[actual]);
  expect(duplicate.save).toBeUndefined();expect(duplicate.candidates[0].id).toBe(id);
});

it("persists and reloads the full section-derived deduction, without adding duplicate entries on replay",async()=>{
  const uid=login(),record=parsePayrollText(sectionTotalsSms);
  const rows=await previewImport(uid,[record]);
  expect((await applyImport(rows,new Set([0])))[0].ok).toBe(true);
  const {ledger}=await readFinancialLedgers(uid);
  expect(ledger.payroll).toHaveLength(1);
  expect(ledger.payroll[0].lines).toContainEqual({group:"deductions",label:"운동복 대여비(이천)",amount:7890});
  expect(payrollTotals(ledger.payroll[0].lines)).toMatchObject({earnings:2234567n,deductions:341223n,separate:444444n,net:1448900n});
  expect((await previewImport(uid,[record]))[0].status).toBe("변경 없음");
});
