import { randomUUID } from "node:crypto";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, doc, getDocFromServer, getDocs, setDoc, deleteDoc, serverTimestamp, updateDoc, writeBatch } from "firebase/firestore";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { payrollSchema, payrollTotals, reconcilePayroll, maxLines } from "../../src/lib/finance/payroll";
import { cashFlow } from "../../src/lib/finance/transactions";
import { readPayslips, writePayroll } from "../../src/lib/firebase/payroll";

let env, client;
vi.mock("../../src/lib/firebase/client", () => ({ getFirebaseClient: () => client }));
const uid = randomUUID();
const line = (group,label,amount) => ({group,label,amount});
const base = { period:"2024-12", paidOn:"2025-01-03", taxYear:2024, lines:[line("earnings","기본급",90),line("earnings","수당",15),
  line("deductions","가상 공제",13),line("separate","저축",7)], deposit:86, incomeId:"", memo:"" };
const stamps = () => ({createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
const slipDoc = input => ({...input,...stamps(),source:"manual",status:"confirmed",schemaVersion:1});
const income = {kind:"income",category:"급여",amount:86,title:"가상 입금",day:base.paidOn,accountId:"",destinationId:"",memo:"",source:"manual",status:"actual",schemaVersion:1};
const list = name => collection(client.db,"users",uid,name);
async function loadSlip(id) {
  const header = (await getDocFromServer(doc(list("payslips"),id))).data();
  const rows = readPayslips((await getDocs(list("payslips"))).docs);
  return { ...header, ...rows.find(s => s.id === id) };
}
beforeAll(async () => {
  env = await initializeTestEnvironment({projectId:"demo-finanpt-test",firestore:{host:"127.0.0.1",port:18080}});
  client = {auth:{currentUser:{uid}},db:env.authenticatedContext(uid).firestore()};
});
afterAll(async () => {
  if (!env) return;
  await env.withSecurityRulesDisabled(async ctx => {
    for (const name of ["payslips","payrollLinks","transactions"]) {
      const docs = await getDocs(collection(ctx.firestore(),"users",uid,name));
      await Promise.all(docs.docs.map(d => deleteDoc(d.ref)));
    }
  });
  await env.cleanup();
});

it("keeps gross, deductions, separate savings, take-home and deposit differences exact", () => {
  expect(payrollTotals(base.lines)).toEqual({earnings:105n,deductions:13n,separate:7n,afterDeductions:92n,net:85n});
  expect(reconcilePayroll({...base,incomeId:"a"},income)).toMatchObject({depositDelta:1n,incomeDelta:1n,wrongDay:false});
  expect(reconcilePayroll({...base,deposit:null}).depositDelta).toBeNull();
  expect(reconcilePayroll({...base,deposit:0}).depositDelta).toBe(-85n);
  expect(payrollTotals([line("earnings","A",Number.MAX_SAFE_INTEGER),line("earnings","B",9)]).net).toBe(BigInt(Number.MAX_SAFE_INTEGER)+9n);
});
it("rejects invalid months, days, names, negative or fractional won and overdeductions", () => {
  for (const patch of [{period:"2025-13"}, {paidOn:"2025-02-29"}, {taxYear:25}, {deposit:-1}, {deposit:2**53},
    {lines:[]}, {lines:[line("earnings","",30)]}, {lines:[line("earnings","A",-1)]}, {lines:[line("earnings","A",0.3)]},
    {lines:[line("earnings","A",2),line("separate","B",3)]}]) {
    expect(payrollSchema.safeParse({...base,...patch}).success).toBe(false);
  }
  expect(payrollSchema.safeParse({...base,lines:[line("earnings","기타 수당",0)],deposit:null}).success).toBe(true);
});
it("preserves the bank entry and recognizes only its payment month across payslip CRUD",async () => {
  const bank = doc(list("transactions"));
  await setDoc(bank,{...income,...stamps()});
  const original = (await getDocFromServer(bank)).data();
  const id = await writePayroll(uid,null,{...base,incomeId:bank.id});
  const slip = await loadSlip(id);
  expect(slip).toMatchObject({...base,incomeId:bank.id,source:"manual",status:"confirmed"});
  expect(cashFlow([original],"2024-12-01","2024-12-31").monthly).toEqual([]);
  expect(cashFlow([original],"2025-01-01","2025-01-31").income).toBe(86n);
  await writePayroll(uid,slip,{...base,incomeId:bank.id,paidOn:"2025-01-04",lines:[line("earnings","수정",88)]});
  const edited = await loadSlip(id);
  expect(edited.createdAt.isEqual(slip.createdAt)).toBe(true);
  expect(reconcilePayroll(edited,original)).toMatchObject({depositDelta:-2n,incomeDelta:-2n,wrongDay:true});
  await expect(writePayroll(uid,slip,null)).rejects.toThrow("다른 곳");
  await writePayroll(uid,edited,null);
  expect((await getDocFromServer(doc(list("payslips"),id))).exists()).toBe(false);
  expect((await getDocFromServer(doc(list("payrollLinks"),bank.id))).exists()).toBe(false);
  expect((await getDocFromServer(bank)).data()).toEqual(original);
});
it("reserves each income once, supports relinking and detects a later deleted income",async () => {
  const bank = doc(list("transactions")), second = doc(list("transactions"));
  await Promise.all([bank,second].map(ref => setDoc(ref,{...income,...stamps()})));
  const settled = await Promise.allSettled([1,2].map(() => writePayroll(uid,null,{...base,incomeId:bank.id})));
  expect(settled.filter(r => r.status === "fulfilled")).toHaveLength(1);
  const id = settled.find(r => r.status === "fulfilled").value;
  await writePayroll(uid,await loadSlip(id),{...base,incomeId:second.id});
  expect((await getDocFromServer(doc(list("payrollLinks"),bank.id))).exists()).toBe(false);
  await deleteDoc(second);
  expect(reconcilePayroll(await loadSlip(id)).missing).toBe(true);
  await writePayroll(uid,await loadSlip(id),base);
  expect((await getDocFromServer(doc(list("payrollLinks"),second.id))).exists()).toBe(false);
});
it("enforces owner access, income type and link integrity in Firestore",async () => {
  const bank = doc(list("transactions"));
  await setDoc(bank,{...income,...stamps()});
  const id = await writePayroll(uid,null,{...base,incomeId:bank.id});
  const slip = doc(list("payslips"),id), link = doc(list("payrollLinks"),bank.id);
  const denied = {code:"permission-denied"};
  for (const ctx of [env.unauthenticatedContext(),env.authenticatedContext(randomUUID())]) {
    await expect(updateDoc(doc(ctx.firestore(),slip.path),{memo:"수정",updatedAt:serverTimestamp()})).rejects.toMatchObject(denied);
    for (const ref of [slip,link,doc(list("payslips"),id + "_0")]) {
      const other = doc(ctx.firestore(),ref.path);
      await expect(getDocs(other.parent)).rejects.toMatchObject(denied);
      await expect(getDocFromServer(other)).rejects.toMatchObject(denied);
      await expect(deleteDoc(other)).rejects.toMatchObject(denied);
      await expect(setDoc(other,slipDoc(base))).rejects.toMatchObject(denied);
    }
  }
  await expect(deleteDoc(link)).rejects.toMatchObject(denied);
  await expect(deleteDoc(slip)).rejects.toMatchObject(denied);
  await expect(setDoc(doc(list("payslips")),slipDoc({...base,incomeId:bank.id}))).rejects.toMatchObject(denied);
  const spending = doc(list("transactions"));
  await setDoc(spending,{...income,kind:"expense",category:"생활비",...stamps()});
  await expect(writePayroll(uid,null,{...base,incomeId:spending.id})).rejects.toThrow("수입 거래");
  await expect(writePayroll(randomUUID(),null,base)).rejects.toThrow("로그인");
});
it("validates the last custom line at the form limit and server-owned fields",async () => {
  const lines = Array.from({length:maxLines},(_,i) => line("earnings","항목 " + i,i));
  const bank = doc(list("transactions"));
  await setDoc(bank,{...income,...stamps()});
  const id = await writePayroll(uid,null,{...base,lines,incomeId:bank.id});
  const ref = doc(list("payslips"),id);
  await writePayroll(uid,await loadSlip(id),{...base,lines});
  const bad = writeBatch(client.db);
  bad.update(ref,{updatedAt:serverTimestamp()});
  bad.update(doc(list("payslips"),id + "_" + (maxLines-1)),{amount:-1});
  await expect(bad.commit()).rejects.toMatchObject({code:"permission-denied"});
  for (const patch of [{lineCount:maxLines+1},
    {deposit:-2},{source:"automatic"},{net:10},{statement:{source:"arbitrary",asOf:null}},
    {statement:{source:"payroll_statement",asOf:"bad-date"}},{statement:{source:"payroll_statement",asOf:null,raw:"synthetic"}}]) {
    await expect(updateDoc(ref,{...patch,updatedAt:serverTimestamp()})).rejects.toMatchObject({code:"permission-denied"});
  }
});

it("accepts and preserves a deduction before earnings without changing totals", async () => {
  const lines = [base.lines[2], base.lines[0], base.lines[3], base.lines[1]];
  expect(payrollSchema.safeParse({ ...base, lines }).success).toBe(true);
  expect(payrollSchema.safeParse({ ...base, lines: [line("deductions", "fixture", 0)] }).success).toBe(false);
  expect(payrollTotals(lines)).toEqual(payrollTotals(base.lines));
  const id = await writePayroll(uid, null, { ...base, lines });
  expect((await loadSlip(id)).lines).toEqual(lines);
  const header = doc(list("payslips"), id);
  const invalid = writeBatch(client.db);
  invalid.update(header, { updatedAt: serverTimestamp() });
  for (const index of [1, 3]) invalid.update(doc(list("payslips"), id + "_" + index), { group: "deductions" });
  await expect(invalid.commit()).rejects.toMatchObject({ code: "permission-denied" });
  await writePayroll(uid, await loadSlip(id), base);
  expect((await loadSlip(id)).lines).toEqual(base.lines);
});
