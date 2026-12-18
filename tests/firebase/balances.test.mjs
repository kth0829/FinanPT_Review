import { randomUUID } from "node:crypto";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, doc, setDoc, updateDoc, deleteDoc, getDocFromServer, serverTimestamp } from "firebase/firestore";
import { afterAll, beforeAll, expect, it } from "vitest";
import { amountInput, balanceSchema, summarize } from "../../src/lib/finance/balances";

const sample = { name: "가상 자산", scope: "holding", category: "ETF", amount: 123,
  asOf: "2024-02-29", memo: "", institution: "", accountName: "", parentId: "" };
it.each(["", " ", "-1", "1.5", "1e3", "9007199254740992"])("rejects invalid won %j", input => {
  expect(amountInput.safeParse(input).success).toBe(false);
});
it("validates dates, names and types", () => {
  expect(balanceSchema.safeParse(sample).success).toBe(true);
  for (const fields of [{ name: " " }, { asOf: "2025-02-29" }, { category: "대출" }, { amount: 0.1 }]) {
    expect(balanceSchema.safeParse({ ...sample, ...fields }).success).toBe(false);
  }
});
it("aggregates each account once and distinguishes missing balances from zero", () => {
  expect(summarize([]).assetTotal).toBeNull();
  const account = { ...sample, scope: "account", id: "total", amount: 650, category: "예금" };
  const holding = { ...sample, id: "holding", parentId: "total" };
  expect(summarize([account, holding]).net).toBeNull();
  const amounts = summarize([account, holding, { ...sample, id: "cash", amount: 90, category: "현금" },
    { ...sample, id: "debt", scope: "debt", category: "대출", amount: 800 }]);
  expect(amounts.assetTotal).toBe(BigInt(740));
  expect(amounts.net).toBe(BigInt(-60));
  expect([...amounts.byType.keys()]).toEqual(["예금", "현금"]);
  expect(summarize([holding]).assetTotal).toBe(BigInt(123));
  expect(summarize([{ ...holding, amount: 0 }]).assetTotal).toBe(BigInt(0));
});

let env;
const uid = randomUUID();
let list;
beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-finanpt-test", firestore: { host: "127.0.0.1", port: 18080 } });
  list = collection(env.authenticatedContext(uid).firestore(), "users", uid, "balances");
});
afterAll(async () => { await env?.cleanup(); });
function stored() {
  return { ...sample, source: "manual", status: "confirmed", createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
}
it("enforces financial fields and immutable creation time at the database boundary", async () => {
  const target = doc(list);
  for (const fields of [{ amount: -1 }, { amount: 1.5 }, { asOf: "2025-02-30" }, { scope: "debt" },
    { source: "external" }, { name: "  " }, { parentId: doc(list).id }]) {
    await expect(setDoc(target, { ...stored(), ...fields })).rejects.toMatchObject({ code: "permission-denied" });
  }
  await setDoc(target, stored());
  try {
    await expect(updateDoc(target, { createdAt: serverTimestamp(), updatedAt: serverTimestamp() })).rejects.toMatchObject({ code: "permission-denied" });
    for (const actor of [env.authenticatedContext(randomUUID()), env.unauthenticatedContext()]) {
      const other = doc(actor.firestore(), target.path);
      await expect(getDocFromServer(other)).rejects.toMatchObject({ code: "permission-denied" });
      await expect(setDoc(other, stored())).rejects.toMatchObject({ code: "permission-denied" });
      await expect(deleteDoc(other)).rejects.toMatchObject({ code: "permission-denied" });
    }
  } finally { await env.withSecurityRulesDisabled(ctx => deleteDoc(doc(ctx.firestore(), target.path))); }
});
