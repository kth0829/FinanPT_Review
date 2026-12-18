import {assetExample} from "../../src/lib/finance/asset-import";
import {assetRecords,previewAssets} from "../../src/lib/firebase/asset-import";
import {debtExample,proposeDebts} from "../../src/lib/finance/debt-import";
import {debtRecords,previewDebts} from "../../src/lib/firebase/debt-import";
import {commitSalary,salaryBook} from "../../src/lib/firebase/contract-salary";
import {annualIncome} from "../../src/lib/finance/annual-income";
import {assetTrend} from "../../src/lib/finance/valuation-history";
import {makeReview,reviewMarkdown} from "../../src/lib/finance/review-report";
import {aiBriefMarkdown} from "../../src/lib/finance/ai-brief";
import { randomUUID } from "node:crypto";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, doc, getDocs, serverTimestamp, setDoc } from "firebase/firestore";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { financialSnapshot } from "../../src/lib/finance/snapshot";
import { snapshotFilename, snapshotMarkdown } from "../../src/lib/finance/snapshot-markdown";
import { saveGoal } from "../../src/lib/firebase/goals";
import { readFinancialLedgers, readFinancialSnapshot } from "../../src/lib/firebase/snapshot";
import { writeBalance, confirmDebtState } from "../../src/lib/firebase/balances";
import { writePayroll } from "../../src/lib/firebase/payroll";
import * as bonusStore from "../../src/lib/firebase/bonuses";

let env, client;
vi.mock("../../src/lib/firebase/client", () => ({ getFirebaseClient: () => client }));
const instant = new Date("2033-01-01T15:30:00Z");
const empty = { balances: [], noDebt: false, noDebtConfirmedOn: null, transactions: [], payroll: [], bonuses: [] };
const balance = { name: "private-label", institution: "private-bank", accountName: "private-account", memo: "private-memo",
  scope: "account", category: "예금", asOf: "2020-02-01", amount: 101, parentId: "" };
const income = { kind: "income", category: "급여", day: "2020-02-02", amount: 73, title: "private-title", memo: "", accountId: "", destinationId: "" };
const payment = { id: randomUUID(), state: "예정", form: "이연 현금", plannedOn: "2091-02-03", paidOn: null, planned: 0,
  gross: null, net: null, withholding: null, deductions: null, receiptValue: null, ratioBps: null,
  security: "", quantity: "", incomeId: "", deductionNote: "" };
beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-finanpt-test", firestore: { host: "127.0.0.1", port: 18080 } });
});
afterAll(async () => { await env?.cleanup(); });
function login(uid = randomUUID()) {
  client = { db: env.authenticatedContext(uid).firestore(), auth: { currentUser: { uid } } };
  return uid;
}

it("distinguishes an empty ledger, missing sides, confirmed zero and future-dated valuations", () => {
  const snapshot = patch => financialSnapshot({ ...empty, ...patch }, instant);
  expect(snapshot({})).toMatchObject({ empty: true, asOf: "2033-01-02", balances: { assets: null, debts: null, net: null } });
  expect(snapshot({ balances: [balance] }).balances.net).toBeNull();
  expect(snapshot({ balances: [{ ...balance, scope: "debt", category: "대출" }] }).balances.assets).toBeNull();
  expect(snapshot({ balances: [{ ...balance, amount: 0 }], noDebt: true }).balances).toMatchObject({ assets: 0n, debts: 0n, net: 0n });
  expect(snapshot({ balances: [balance, { ...balance, scope: "debt", category: "대출" }], noDebt: true }).balances.net).toBeNull();
  expect(snapshot({ balances: [{ ...balance, asOf: "2099-02-01" }], noDebt: true }).balances.net).toBeNull();
});

it("compares a settled award against its confirmed gross only when receipt amounts are known", () => {
  const award = { kind: "PI", performanceYear: 2020, taxYear: 2021, form: "주식", status: "지급 완료",
    plannedOn: null, confirmed: 31, estimated: 55, payments: [{ ...payment, form: "주식", state: "지급",
      paidOn: "2021-03-04", gross: 34, receiptValue: 34 }] };
  const build = b => financialSnapshot({ ...empty, bonuses: [b] }, instant);
  const report = build(award);
  expect(report.bonuses[0]).toMatchObject({ grossReceived: 34n, settlementDifference: 3n, futureCash: [] });
  expect(report.balances.assets).toBeNull();
  expect(snapshotMarkdown(report)).toContain("완료 시 실제−확정 차이 3원");
  expect(build({ ...award, payments: [{ ...award.payments[0], gross: null }] }).bonuses[0].settlementDifference).toBeNull();
});

it("exports integer won above the safe number limit without leaking private labels or changing dates", () => {
  const max = Number.MAX_SAFE_INTEGER;
  const rows = [max, 2].map((amount, i) => ({ ...balance, amount, id: String(i) }));
  const transactions = rows.map(row => ({ ...income, id: row.id, amount: row.amount }));
  const s = financialSnapshot({ ...empty, balances: rows, transactions, noDebt: true }, instant);
  const md = snapshotMarkdown(s);
  expect(snapshotFilename(s)).toBe("FinanPT_Financial_Snapshot_2033-01-02.md");
  expect(md).toContain("9007199254740993원");
  expect(md).not.toContain("private-");
  expect(md).toBe(snapshotMarkdown(s));
  const data = JSON.parse(md.split("```json\n")[1].split("\n```")[0]);
  expect(data).toMatchObject({ generatedAt: instant.toISOString(), balances: { net: "9007199254740993" },
    monthly: [{ month: "2020-02", income: "9007199254740993", expense: "0", net: "9007199254740993" }] });
});

it("reads all user ledgers, reconciles income only once and separates actual and deferred awards", async () => {
  const uid = login();
  const parent = doc(collection(client.db, "users", uid, "balances"));
  await setDoc(parent, { ...balance, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), source: "manual", status: "confirmed" });
  await writeBalance(uid, null, { ...balance, scope: "holding", category: "ETF", parentId: parent.id, amount: 53 });
  await writeBalance(uid, null, { ...balance, scope: "debt", category: "대출", amount: 12 });
  const bank = doc(collection(client.db, "users", uid, "transactions"));
  const bank2 = doc(bank.parent);
  const meta = { createdAt: serverTimestamp(), updatedAt: serverTimestamp(), source: "manual", schemaVersion: 1, status: "actual" };
  await setDoc(bank, { ...income, ...meta });
  await setDoc(bank2, { ...income, ...meta, category: "성과급", amount: 11 });
  await writePayroll(uid, null, { period: "2020-01", paidOn: income.day, incomeId: bank.id, taxYear: 2020,
    memo: "private-payroll", deposit: 72, lines: [{ group: "earnings", label: "private-label", amount: 90 },
      { group: "deductions", label: "D", amount: 10 }, { group: "separate", label: "S", amount: 7 }] });
  const stock = { ...payment, id: randomUUID(), form: "이연 주식", plannedOn: "2092-04-05", planned: null, quantity: "1.25" };
  const paid = { ...payment, id: randomUUID(), form: "현금", state: "지급", plannedOn: income.day,
    paidOn: "2020-02-03", gross: 15, net: 10, withholding: 5, deductions: 0, incomeId: bank2.id };
  await bonusStore.writeBonus(uid, null, { kind: "PS", performanceYear: 2019, taxYear: null, form: "현금", status: "부분 지급",
    plannedOn: "2020-01-01", confirmed: 32, estimated: 36, memo: "", payments: [paid, payment, stock] });
  const s = await readFinancialSnapshot(uid);
  expect(s.balances).toMatchObject({ assets: 101n, debts: 12n, net: 89n, byType: [{ type: "예금", amount: 101n }] });
  expect(s.balances.evaluations.filter(e => !e.counted)).toHaveLength(1);
  expect(s.monthly).toEqual([{ month: "2020-02", income: 84n, expense: 0n, net: 84n }]);
  expect(s.payroll[0]).toMatchObject({ period: "2020-01", paidOn: income.day, earnings: 90n, deductions: 10n,
    separate: 7n, net: 73n, depositDifference: -1n, linked: { status: "일치" } });
  expect(s.bonuses[0]).toMatchObject({ performanceYear: 2019, taxYear: null, estimated: 36n, confirmed: 32n,
    futureCash: [{ day: "2091-02-03", amount: 0n }], payments: [
      { net: 10n, linked: { status: "불일치", difference: 1n } }, { net: null, planned: 0n }, { form: "이연 주식", planned: null }] });
  const md = snapshotMarkdown(s);
  expect(md).toContain("2092-04-05");
  expect(md).toContain("수령 | 2020-02-03 | 회차 실수령 | 10원");
  expect(md).not.toContain(uid);
  expect(md).not.toContain(bank.id);
  expect(md).not.toContain("private-");
  const read = bonusStore.readBonus;
  const changed = vi.spyOn(bonusStore, "readBonus").mockImplementationOnce(async (...args) => {
    const award = await read(...args);
    await setDoc(doc(bank.parent), { ...income, ...meta });
    return award;
  });
  try {
    await expect(readFinancialSnapshot(uid)).rejects.toThrow("원장이 변경");
  } finally {
    changed.mockRestore();
  }
  const goal = {type:"결혼 자금",name:"검증",amount:null,targetOn:null,treatment:"expense",priority:"보통",status:"미확인",memo:""};
  const changedGoal = vi.spyOn(bonusStore, "readBonus").mockImplementationOnce(async (...args) => {
    const award = await read(...args);
    await saveGoal(uid,goal);
    return award;
  });
  try {
    await expect(readFinancialLedgers(uid,true)).rejects.toThrow("원장이 변경");
  } finally { changedGoal.mockRestore(); }
  expect((await readFinancialLedgers(uid,true)).goals).toHaveLength(1);
  const other = login();
  expect((await readFinancialLedgers(other,true)).goals).toHaveLength(0);
  expect((await readFinancialSnapshot(other)).empty).toBe(true);
  await expect(readFinancialSnapshot(uid)).rejects.toThrow();
  await expect(getDocs(collection(client.db, "users", uid, "payslips"))).rejects.toMatchObject({ code: "permission-denied" });
  await confirmDebtState(other, true);
  expect((await readFinancialSnapshot(other)).balances).toMatchObject({ assets: null, debts: 0n, net: null });
});

it("fails the whole export if a required collection contains an unreadable source record", async () => {
  const uid = login();
  await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), "users", uid, "transactions", "broken"), { schemaVersion: 9 }));
  await expect(readFinancialSnapshot(uid)).rejects.toThrow();
});

it("integrates verified contracts, accounts, debt, bank flows, payroll, DC and future plans without double counting",async()=>{
  const uid=login();
  const choose=(parent="")=>({parent,target:"new",skip:false});
  const assets=await previewAssets(uid,assetExample,{a:choose(),b:choose(),c:choose("row:b"),d:choose("row:b"),e:choose()},await assetRecords(uid));
  await assets.save();
  const debt=await previewDebts(uid,debtExample,proposeDebts(debtExample.payload.items,[]),await debtRecords(uid));
  expect(debt.before.debts).toBeNull();
  await debt.save();
  const first=await readFinancialSnapshot(uid);
  expect(first.balances).toMatchObject({assets:2200n,debts:1000n,net:1200n});
  const accountBook=await assetRecords(uid);
  expect(assetTrend(accountBook.assets,accountBook.history,"2025-01-01","2025-12-31").at(-1).total).toBe(2200n);
  for(const [startOn,annualGross] of [["2025-01-01",12000],["2036-01-01",15000]]){
    await commitSalary(uid,await salaryBook(uid),{mode:"new",input:{startOn,annualGross}},true);
  }
  const day="2025-04-02";
  const tx=collection(client.db,"users",uid,"transactions");
  const salary=doc(tx),bonus=doc(tx);
  const meta={...income,day,createdAt:serverTimestamp(),updatedAt:serverTimestamp(),source:"manual",schemaVersion:1,status:"actual"};
  await setDoc(salary,meta);
  await setDoc(bonus,{...meta,category:"성과급",amount:11});
  await setDoc(doc(tx),{...meta,kind:"expense",category:"생활비",amount:20});
  await writePayroll(uid,null,{period:"2025-04",paidOn:day,deposit:73,incomeId:salary.id,taxYear:null,memo:"",
    lines:[{group:"earnings",label:"기본급",amount:90},{group:"deductions",label:"공제",amount:17}]});
  const award={kind:"PS",performanceYear:2024,taxYear:null,form:"현금",status:"부분 지급",
    plannedOn:null,estimated:60,confirmed:50,memo:"",payments:[
      {...payment,id:randomUUID(),form:"현금",state:"지급",plannedOn:day,paidOn:day,gross:15,net:11,incomeId:bonus.id},
      {...payment,id:randomUUID(),form:"DC",state:"지급",plannedOn:day,paidOn:day,gross:20,dcContribution:18},
      {...payment,id:randomUUID(),planned:15,plannedOn:"2035-02-01"}]};
  await bonusStore.writeBonus(uid,null,award);
  await bonusStore.writeBonus(uid,null,{...award,kind:"PI",performanceYear:2025,estimated:40,confirmed:null,
    plannedOn:"2035-04-01",status:"예상",payments:[]});
  const {ledger}=await readFinancialLedgers(uid);
  const scenario={preset:"기준",source:"ledger",manualAssets:null,manualDebt:null,startOn:"2025-04-03",endYear:2026,
    cash:1000,investment:500,locked:700,cashRate:0,investmentRate:0,lockedRate:0,monthlyCash:0,monthlyInvestment:0,includesBonus:false,items:[]};
  const report=makeReview(ledger,new Date("2025-04-03T03:00:00Z"),[],[],[scenario]);
  const s=report.snapshot.data;
  expect(s.balances).toEqual(first.balances);
  expect(s.balances.byType).toContainEqual({type:"연금",amount:700n});
  expect(s.contracts.map(c=>c.status)).toEqual(["현재 적용","미래 적용"]);
  expect(s.monthly).toEqual([{month:"2025-04",income:84n,expense:20n,net:64n}]);
  const year=annualIncome(s,ledger.transactions,2025,"paid");
  expect(year.salary.gross.amount).toBe(90n);
  expect(year.bonus).toMatchObject({gross:{amount:35n},cashNet:{amount:11n},dcContribution:{amount:18n}});
  expect(year.bank.total.amount).toBe(84n);
  expect(annualIncome(s,ledger.transactions,2024,"performance").bonus).toMatchObject({estimated:{amount:60n},confirmed:{amount:50n}});
  expect(s.bonuses.find(b=>b.kind==="PI")).toMatchObject({estimated:40n,confirmed:null});
  expect(report.simulation.finalResult[0].lastYear).toMatchObject({assets:2200n,debt:1000n,net:1200n});
  for(const text of [snapshotMarkdown(s),reviewMarkdown(report),aiBriefMarkdown(report)]){
    expect(text.replaceAll(",","")).toContain("12000");
    expect(text).toContain("DC");
    expect(text).not.toContain(uid);
  }
});
