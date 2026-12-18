import { randomUUID } from "node:crypto";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, deleteDoc, doc, getDocFromServer, getDocs, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { deleteObject, getBytes, listAll, ref, uploadString } from "firebase/storage";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";

const projectId = "demo-finanpt-test";
const aliceId = randomUUID();
const bobId = randomUUID();
let env;
let alice;
let bob;
let guest;

beforeAll(async () => {
  // The CLI loads the repository's rules from firebase.json on startup.
  env = await initializeTestEnvironment({
    projectId,
    firestore: { host: "127.0.0.1", port: 18080 },
    storage: { host: "127.0.0.1", port: 19199 },
  });
  alice = env.authenticatedContext(aliceId);
  bob = env.authenticatedContext(bobId);
  guest = env.unauthenticatedContext();
});

afterAll(async () => { await env?.cleanup(); });

describe("Firestore", () => {
  const denied = { code: "permission-denied" };

  it.each(["", "/accounts/test", "/goals/test/notes/one", "/financeSettings/other",
    "/balances/test/notes/one", "/bonuses/test/payments/one/notes/two"])(
    "denies unimplemented owner paths users/{uid}%s", async suffix => {
      const target = doc(alice.firestore(), "users/" + aliceId + suffix);
      onTestFinished(() => env.withSecurityRulesDisabled(ctx => deleteDoc(doc(ctx.firestore(), target.path))));
      await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), target.path), { label: "fixture" }));
      await expect(getDocFromServer(target)).rejects.toMatchObject(denied);
      await expect(getDocs(target.parent)).rejects.toMatchObject(denied);
      await expect(setDoc(target, { label: "edited" })).rejects.toMatchObject(denied);
      await expect(deleteDoc(target)).rejects.toMatchObject(denied);
    },
  );

  it("allows only the owner to read and update the implemented debt setting", async () => {
    const path = "users/" + bobId + "/financeSettings/debt";
    const own = doc(bob.firestore(), path);
    onTestFinished(() => env.withSecurityRulesDisabled(ctx => deleteDoc(doc(ctx.firestore(), path))));
    await setDoc(own, { none: true, updatedAt: serverTimestamp() });
    await updateDoc(own, { none: false, updatedAt: serverTimestamp() });
    expect((await getDocFromServer(own)).data().none).toBe(false);
    for (const actor of [alice, guest]) {
      const other = doc(actor.firestore(), path);
      await expect(getDocFromServer(other)).rejects.toMatchObject(denied);
      await expect(setDoc(other, { none: true, updatedAt: serverTimestamp() })).rejects.toMatchObject(denied);
      await expect(deleteDoc(other)).rejects.toMatchObject(denied);
    }
  });

  it("denies unscoped data and user enumeration", async () => {
    const db = alice.firestore();
    const other = doc(db, "shared/fixture");
    const denied = { code: "permission-denied" };
    await expect(getDocFromServer(other)).rejects.toMatchObject(denied);
    await expect(setDoc(other, {})).rejects.toMatchObject(denied);
    await expect(getDocs(collection(db, "users"))).rejects.toMatchObject(denied);
  });
});

describe("Storage", () => {
  const bucket = "gs://demo-finanpt-test.appspot.com";
  const denied = { code: "storage/unauthorized" };

  it.each(["owner", "other user", "guest"])("denies stored file access by %s", async actor => {
    const context = actor === "owner" ? bob : actor === "guest" ? guest : alice;
    const path = "users/" + bobId + "/documents/" + actor + ".txt";
    onTestFinished(() => env.withSecurityRulesDisabled(ctx => deleteObject(ref(ctx.storage(bucket), path))));
    await env.withSecurityRulesDisabled(ctx => uploadString(ref(ctx.storage(bucket), path), "fixture"));
    const target = ref(context.storage(bucket), path);
    await expect(getBytes(target)).rejects.toMatchObject(denied);
    await expect(listAll(target.parent)).rejects.toMatchObject(denied);
    await expect(uploadString(target, "edited")).rejects.toMatchObject(denied);
    await expect(deleteObject(target)).rejects.toMatchObject(denied);
  });

  it.each([["note.txt", "text/plain"], ["page.html", "text/html"], ["drawing.svg", "image/svg+xml"],
    ["picture.png", "image/png"]])("denies owner uploads regardless of declared type: %s", async (name, contentType) => {
    const target = ref(alice.storage(bucket), "users/" + aliceId + "/documents/" + name);
    await expect(uploadString(target, "fixture", "raw", { contentType })).rejects.toMatchObject(denied);
  });

  it("denies unscoped files and user enumeration", async () => {
    const storage = alice.storage(bucket);
    const other = ref(storage, "shared/fixture.txt");
    await expect(getBytes(other)).rejects.toMatchObject(denied);
    await expect(uploadString(other, "fixture")).rejects.toMatchObject(denied);
    await expect(listAll(ref(storage, "users"))).rejects.toMatchObject(denied);
  });
});
