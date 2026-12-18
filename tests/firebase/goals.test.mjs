import { randomUUID } from "node:crypto";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, deleteDoc, doc, getDocFromServer, getDocs, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { goalSchema, remainingTime } from "../../src/lib/finance/goals";
import { saveGoal } from "../../src/lib/firebase/goals";

let env, client;
vi.mock("../../src/lib/firebase/client", () => ({getFirebaseClient: () => client}));
const uid = randomUUID();
const draft = {type:"결혼 자금",name:"검증 목표",amount:null,targetOn:null,treatment:"expense",priority:"보통",status:"미확인",memo:""};
const confirmed = {...draft,amount:123,targetOn:"2032-02-29",status:"확인"};
beforeAll(async () => {
  env = await initializeTestEnvironment({projectId:"demo-finanpt-test",firestore:{host:"127.0.0.1",port: 18080}});
  client = {db:env.authenticatedContext(uid).firestore(),auth:{currentUser:{uid}}};
});
afterAll(async () => { await env?.cleanup(); });
const goals = () => collection(client.db,"users",uid,"goals");
const metadata = () => ({source:"manual",createdAt:serverTimestamp(),updatedAt:serverTimestamp(),previousUpdatedAt:null,archived:false,archivedAt:null});
it("creates drafts, updates confirmed goals, rejects stale edits and archives without deletion",async () => {
  const id = await saveGoal(uid,draft);
  const ref = doc(goals(),id);
  const original = {id,...(await getDocFromServer(ref)).data()};
  expect(original).toMatchObject({amount:null,targetOn:null,archived:false});
  await saveGoal(uid,confirmed,original);
  await expect(saveGoal(uid,draft,original)).rejects.toThrow(/변경/);
  await expect(updateDoc(ref,{name:"오래된 편집",updatedAt:serverTimestamp(),previousUpdatedAt:original.updatedAt})).rejects.toMatchObject({code:"permission-denied"});
  const current = {id,...(await getDocFromServer(ref)).data()};
  await saveGoal(uid,current,current,true);
  expect((await getDocFromServer(ref)).data()).toMatchObject({archived:true,amount:123,targetOn:"2032-02-29"});
  await expect(deleteDoc(ref)).rejects.toMatchObject({code:"permission-denied"});
  await expect(saveGoal(uid,draft,current)).rejects.toThrow();
});
it("rejects invalid dates, amounts, confirmation and treatment in schema and rules",async () => {
  for (const change of [{amount:0},{amount:-1},{amount:0.5},{amount:2**53},{targetOn:"2031-02-29"},{amount:null},{treatment:"assetTarget"},{name:"  "},{priority:"unknown"}]) {
    const g = {...confirmed,...change};
    expect(goalSchema.safeParse(g).success).toBe(false);
    await expect(setDoc(doc(goals()),{...g,...metadata()})).rejects.toMatchObject({code:"permission-denied"});
  }
  expect(remainingTime(null,"2032-02-28")).toBe("기한 미확인");
  expect(remainingTime("2032-03-01","2032-02-28")).toBe("2일 남음");
});
it("restricts reads and writes to the owner and rejects extra fields, forged timestamps and descendants",async () => {
  const id = await saveGoal(uid,confirmed);
  for (const ctx of [env.authenticatedContext(randomUUID()),env.unauthenticatedContext()]) {
    const f = doc(ctx.firestore(),"users",uid,"goals",id);
    await expect(getDocFromServer(f)).rejects.toMatchObject({code:"permission-denied"});
    await expect(getDocs(f.parent)).rejects.toMatchObject({code:"permission-denied"});
    await expect(setDoc(f,{...confirmed,...metadata()})).rejects.toMatchObject({code:"permission-denied"});
  }
  for (const extra of [{rate:4},{createdAt:new Date(0)},{updatedAt:new Date(0)},{archived:true}]) {
    await expect(setDoc(doc(goals()),{...confirmed,...metadata(),...extra})).rejects.toMatchObject({code:"permission-denied"});
  }
  await expect(setDoc(doc(goals(),id,"detail","one"),{rate:4})).rejects.toMatchObject({code:"permission-denied"});
});
