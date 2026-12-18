import { randomUUID } from "node:crypto";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, doc, deleteDoc, getDocFromServer, getDocs, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { assetTrend } from "../../src/lib/finance/valuation-history";
import { summarize } from "../../src/lib/finance/balances";
import { writeBalance, confirmDebtState } from "../../src/lib/firebase/balances";

let client, env;
vi.mock("../../src/lib/firebase/client", () => ({ getFirebaseClient: () => client }));
const uid = randomUUID();
const sample = { scope: "holding", category: "ETF", name: "테스트 항목", amount: 120, asOf: "2025-01-10",
  institution: "", accountName: "", memo: "", parentId: "" };
beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-finanpt-test", firestore: { host: "127.0.0.1", port: 18080 } });
  client = { auth: { currentUser: { uid } }, db: env.authenticatedContext(uid).firestore() };
});
afterAll(async () => {
  if (!env) return;
  await env.withSecurityRulesDisabled(async context => {
    for (const name of ["balances", "valuations", "financeSettings"]) {
      const docs = await getDocs(collection(context.firestore(), "users", uid, name));
      await Promise.all(docs.docs.map(d => deleteDoc(d.ref)));
    }
  });
  await env.cleanup();
});
const list = name => collection(client.db, "users", uid, name);
async function entry(ref) {
  const snap = await getDocFromServer(ref);
  return { ...snap.data(), id: snap.id, archivedOn: null };
}

it("preserves legacy dates on explicit update, corrects one date and archives the history", async () => {
  const target = doc(list("balances"));
  await setDoc(target, { ...sample, source: "manual", status: "confirmed", createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  const point = day => doc(list("valuations"), target.id + "_" + day);
  expect((await getDocFromServer(point(sample.asOf))).exists()).toBe(false);
  const newer = { ...sample, amount: 330, asOf: "2025-03-12" };
  await writeBalance(uid, await entry(target), newer);
  expect((await getDocFromServer(point(sample.asOf))).data().amount).toBe(120);
  const feb = { ...sample, amount: 180, asOf: "2025-02-04" };
  const correction = { expected: null, scope: "holding", parentId: "" };
  await writeBalance(uid, await entry(target), feb, correction);
  const before = (await getDocFromServer(point(feb.asOf))).data();
  await writeBalance(uid, await entry(target), { ...feb, amount: 190 }, { ...correction, expected: before.updatedAt });
  const after = (await getDocFromServer(point(feb.asOf))).data();
  expect(after.amount).toBe(190);
  expect(after.createdAt.isEqual(before.createdAt)).toBe(true);
  expect(after.updatedAt.toMillis()).toBeGreaterThanOrEqual(before.updatedAt.toMillis());
  expect((await entry(target)).amount).toBe(330);
  expect((await getDocs(list("valuations"))).docs.filter(d => d.data().balanceId === target.id)).toHaveLength(3);
  await expect(writeBalance(uid, await entry(target), feb, correction)).rejects.toThrow();
  await writeBalance(uid, await entry(target), { ...newer, amount: 400, asOf: "2025-04-15" });
  expect((await getDocFromServer(point(newer.asOf))).data().amount).toBe(330);
  await writeBalance(uid, await entry(target), null);
  expect((await entry(target)).archivedAt).toBeTruthy();
  expect((await getDocFromServer(point(newer.asOf))).data().amount).toBe(330);
  await expect(deleteDoc(point(feb.asOf))).rejects.toMatchObject({ code: "permission-denied" });
  await expect(updateDoc(point(feb.asOf), { amount: 5, updatedAt: serverTimestamp() })).rejects.toMatchObject({ code: "permission-denied" });
  for (const actor of [env.authenticatedContext(randomUUID()), env.unauthenticatedContext()]) {
    const other = doc(actor.firestore(), point(feb.asOf).path);
    await expect(getDocFromServer(other)).rejects.toMatchObject({ code: "permission-denied" });
    await expect(setDoc(other, after)).rejects.toMatchObject({ code: "permission-denied" });
  }
});
it("distinguishes unknown debt from confirmation and clears confirmation on debt registration", async () => {
  const flag = doc(list("financeSettings"), "debt");
  expect(summarize([sample]).net).toBeNull();
  await confirmDebtState(uid, true);
  expect(summarize([sample], (await getDocFromServer(flag)).data().none).net).toBe(BigInt(120));
  expect(summarize([], true).net).toBeNull();
  await writeBalance(uid, null, { ...sample, scope: "debt", category: "대출" });
  expect((await getDocFromServer(flag)).data().none).toBe(false);
  const debt = (await getDocs(list("balances"))).docs.find(d => d.data().scope === "debt");
  await writeBalance(uid, await entry(debt.ref), { ...sample, scope: "debt", category: "대출", asOf: "2025-03-01", amount: 80 });
  const values = (await getDocs(list("valuations"))).docs.filter(d => d.data().balanceId === debt.id);
  expect(values.map(d => d.data().amount)).toEqual([120, 80]);
  const foreignFlag = doc(env.authenticatedContext(randomUUID()).firestore(), flag.path);
  await expect(setDoc(foreignFlag, { none: true, updatedAt: serverTimestamp() })).rejects.toMatchObject({ code: "permission-denied" });
});
it("uses only observed dates, last known values and historical account membership", () => {
  const item = (id, amount, day, extra = {}) => ({ ...sample, id, amount, asOf: day, archivedOn: null, ...extra });
  const account = item("a", 260, "2025-03-01", { scope: "account", archivedOn: "2025-03-05" });
  const holding = item("b", 105, "2025-02-01", { parentId: "a" });
  const cash = item("c", 65, "2025-03-12");
  const items = [account, holding, cash];
  const history = [ { ...account, balanceId: "a", asOf: "2025-01-01", amount: 200 },
    { ...cash, balanceId: "c", asOf: "2025-02-15", amount: 50 } ];
  expect(assetTrend(items, history, "2025-02-01", "2025-03-31")).toEqual([
    { day: "2025-02-01", total: null, missing: 1 },
    { day: "2025-02-15", total: BigInt(250), missing: 0 },
    { day: "2025-03-01", total: BigInt(310), missing: 0 },
    { day: "2025-03-12", total: BigInt(170), missing: 0 },
  ]);
  expect(assetTrend(items, history, "2024-01-01", "2024-12-31")).toEqual([]);
});

it("keeps original observations when a newly registered account has unknown inception", () => {
  const early = { ...sample, id: "early", archivedOn: null };
  const later = { ...early, id: "later", scope: "account", asOf: "2025-03-01", amount: 30 };
  const original = Object.freeze({ ...early, balanceId: early.id });
  const trend = (items, history) => assetTrend(items, history, "2025-01-01", "2025-03-31");
  expect(trend([early], [original])[0].total).toBe(120n);
  expect(trend([early, later], [original])[0]).toEqual({ day: early.asOf, total: null, missing: 1 });
  const backfill = { ...later, balanceId: later.id, asOf: early.asOf, amount: 20 };
  expect(trend([early, later], [original, backfill])[0].total).toBe(140n);
  expect(original.amount).toBe(120);
  const debt = { ...early, scope: "debt" };
  expect(summarize([debt]).net).toBeNull();
  expect(summarize([debt, { ...later, amount: 0 }]).net).toBe(-120n);
});

it.each(["delete", "advance"])("protects a legacy observation during a direct %s", async operation => {
  const target = doc(list("balances"));
  await setDoc(target, { ...sample, source: "manual", status: "confirmed", createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  const change = operation === "delete" ? deleteDoc(target)
    : updateDoc(target, { asOf: "2025-02-01", amount: 200, updatedAt: serverTimestamp() });
  await expect(change).rejects.toMatchObject({ code: "permission-denied" });
  expect((await getDocFromServer(target)).data()).toMatchObject({ asOf: sample.asOf, amount: sample.amount });
});
