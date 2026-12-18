import { randomUUID } from "node:crypto";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, doc, deleteDoc, getDocs, getDocFromServer, setDoc, serverTimestamp } from "firebase/firestore";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { cashFlow, categories, transactionSchema } from "../../src/lib/finance/transactions";
import { writeTransaction } from "../../src/lib/firebase/transactions";

let env, client;
vi.mock("../../src/lib/firebase/client", () => ({ getFirebaseClient: () => client }));
const uid = randomUUID();
const base = { kind: "income", category: "급여", amount: 31, title: "가상 거래", day: "2024-02-29", accountId: "", destinationId: "", memo: "" };
const stamped = row => ({ ...row, source: "manual", schemaVersion: 1, status: "actual", createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
const list = name => collection(client.db, "users", uid, name);
const denied = { code: "permission-denied" };
beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-finanpt-test", firestore: { host: "127.0.0.1", port: 18080 } });
  client = { auth: { currentUser: { uid } }, db: env.authenticatedContext(uid).firestore() };
});
afterAll(async () => {
  if (!env) return;
  await env.withSecurityRulesDisabled(async ctx => {
    for (const name of ["transactions","balances"]) {
      const docs = await getDocs(collection(ctx.firestore(), "users", uid, name));
      await Promise.all(docs.docs.map(d => deleteDoc(d.ref)));
    }
  });
  await env.cleanup();
});

it.each(Object.keys(categories))("creates, reads, edits and deletes %s with a stable creation timestamp", async kind => {
  const value = { ...base, kind, title: kind, category: categories[kind][0] };
  await writeTransaction(uid, null, value);
  const snap = (await getDocs(list("transactions"))).docs.find(d => d.data().title === kind);
  const before = { ...snap.data(), id: snap.id };
  expect(before).toMatchObject({ ...value, status: "actual", source: "manual", schemaVersion: 1 });
  await writeTransaction(uid, before, { ...value, amount: 63 });
  const after = { ...(await getDocFromServer(snap.ref)).data(), id: snap.id };
  expect(after.amount).toBe(63);
  expect(after.createdAt.isEqual(before.createdAt)).toBe(true);
  await expect(writeTransaction(uid, before, null)).rejects.toThrow("다른 곳");
  await writeTransaction(uid, after, null);
  expect((await getDocFromServer(snap.ref)).exists()).toBe(false);
});

it("validates dates, integer won, kinds and account directions on both sides", async () => {
  const docs = list("transactions");
  for (const change of [{day:"2023-02-29"}, {amount:-1}, {amount:0}, {amount:0.5}, {amount:2**53},
    {category:"자산 매도"}, {kind:"expense",category:"저축"}, {title:"  "},
    {kind:"transfer",category:"저축",accountId:"A".repeat(20),destinationId:"A".repeat(20)}]) {
    const input = { ...base, ...change };
    expect(transactionSchema.safeParse(input).success).toBe(false);
    await expect(setDoc(doc(docs), stamped(input))).rejects.toMatchObject(denied);
  }
  await expect(setDoc(doc(docs), { ...stamped(base), source:"external" })).rejects.toMatchObject(denied);
});

it("isolates owners and only links owned assets without changing valuations", async () => {
  const account = doc(list("balances"));
  const balance = {scope:"account",category:"예금",name:"가상 계좌",amount:73,asOf:base.day,institution:"",accountName:"",memo:"",parentId:"",source:"manual",status:"confirmed",createdAt:serverTimestamp(),updatedAt:serverTimestamp()};
  await setDoc(account,balance);
  const saved = (await getDocFromServer(account)).data();
  const own = doc(list("transactions"));
  await setDoc(own, stamped({...base,accountId:account.id}));
  const destination = doc(list("balances"));
  await setDoc(destination,balance);
  const move = { ...base, kind:"transfer",category:"투자계좌 이체",accountId:account.id,destinationId:destination.id };
  await writeTransaction(uid,null,move);
  const transfers = (await getDocs(list("transactions"))).docs.filter(d => d.data().kind === "transfer");
  expect(transfers).toHaveLength(1);
  expect(cashFlow(transfers.map(d => d.data()),base.day,base.day).monthly).toEqual([]);
  expect((await getDocFromServer(destination)).data().amount).toBe(balance.amount);
  expect((await getDocFromServer(account)).data()).toEqual(saved);
  const otherUid = randomUUID();
  const otherUser = env.authenticatedContext(otherUid);
  const otherDb = otherUser.firestore();
  const foreign = doc(collection(otherDb, "users", otherUid, "balances"));
  try {
    await setDoc(foreign,balance);
    await expect(setDoc(doc(list("transactions")), stamped({...base,accountId:foreign.id}))).rejects.toMatchObject(denied);
    for (const db of [otherDb,env.unauthenticatedContext().firestore()]) {
      const target = doc(db,own.path);
      await expect(getDocFromServer(target)).rejects.toMatchObject(denied);
      await expect(getDocs(target.parent)).rejects.toMatchObject(denied);
      await expect(setDoc(target,stamped(base))).rejects.toMatchObject(denied);
      await expect(deleteDoc(target)).rejects.toMatchObject(denied);
    }
  } finally { await env.withSecurityRulesDisabled(ctx => deleteDoc(doc(ctx.firestore(), foreign.path))); }
});

it("aggregates recorded months and expenses exactly, excluding all principal movements and out-of-range dates", () => {
  const moves = categories.transfer.map(category => ({ ...base,kind:"transfer",category }));
  const expense = { ...base,kind:"expense",category:"식비",amount:9 };
  const input = [...moves, base, expense, {...expense,day:"2024-04-01",amount:4}, {...base,day:"2024-04-02"}];
  const result = cashFlow(input,"2024-02-29","2024-04-01");
  expect(result.monthly).toEqual([{month:"2024-02",income:31n,expense:9n,net:22n},{month:"2024-04",income:0n,expense:4n,net:-4n}]);
  expect(result.net).toBe(18n);
  expect(result.spending.get("식비")).toBe(13n);
  expect(result.filtered).toHaveLength(input.length-1);
  expect(cashFlow(moves,base.day,base.day).monthly).toEqual([]);
  const large = {...base,amount:Number.MAX_SAFE_INTEGER};
  expect(cashFlow([large,large],base.day,base.day).income).toBe(BigInt(large.amount)*2n);
});
