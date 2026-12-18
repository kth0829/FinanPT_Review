import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { chromium } from "playwright";
import { initializeApp, deleteApp } from "firebase/app";
import { connectAuthEmulator, createUserWithEmailAndPassword, deleteUser, getAuth, signInWithEmailAndPassword } from "firebase/auth";
import { collection, connectFirestoreEmulator, deleteDoc, doc, getDocFromServer, getFirestore, serverTimestamp, setDoc } from "firebase/firestore";

test("reset link changes the password while preserving UID and the original financial record", async () => {
  const origin = "http://127.0.0.1:13000";
  const emulator = "http://127.0.0.1:19099";
  const app = initializeApp({projectId:"demo-finanpt-test",apiKey:"demo-key"},randomUUID());
  const auth = getAuth(app);
  connectAuthEmulator(auth,emulator);
  const db = getFirestore(app);
  connectFirestoreEmulator(db,"127.0.0.1",18080);
  const email = randomUUID()+"@example.invalid";
  const oldPassword = randomUUID();
  const newPassword = randomUUID();
  let changed = false;
  let fixture;
  let browser;
  try {
    const { user } = await createUserWithEmailAndPassword(auth,email,oldPassword);
    const uid = user.uid;
    fixture = doc(collection(db,"users",uid,"transactions"));
    const title = "가상 입금 확인";
    await setDoc(fixture,{kind:"income",day:new Date().toISOString().slice(0,10),amount:17,category:"기타 수입",title,memo:"",
      accountId:"",destinationId:"",source:"manual",status:"actual",schemaVersion:1,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
    const original = (await getDocFromServer(fixture)).data();
    browser = await chromium.launch({channel:process.platform === "win32" ? "msedge" : "chromium"});
    const page = await browser.newPage();
    page.setDefaultTimeout(12_000);
    const btn = name => page.getByRole("button",{name,exact:true});
    const label = name => page.getByLabel(name,{exact:true});
    await page.goto(origin+"/login");
    await page.getByRole("link",{name:"비밀번호를 잊으셨나요?"}).click();
    await page.getByRole("heading",{name:"비밀번호 재설정",exact:true}).waitFor();
    async function request(address) {
      await label("이메일").fill(address);
      await btn("재설정 링크 요청").click();
      await page.getByRole("status").filter({hasText:"재설정 가능한 계정"}).waitFor();
      assert.equal(await btn("1분 후 다시 요청할 수 있습니다").isDisabled(),true);
      return page.getByRole("status").filter({hasText:"재설정 가능한 계정"}).innerText();
    }
    const unknown = await request(randomUUID()+"@example.invalid");
    await page.reload();
    assert.equal(await request(email),unknown);
    // The test reads only its synthetic user's action link from the local mail outbox.
    const res = await fetch(emulator+"/emulator/v1/projects/demo-finanpt-test/oobCodes");
    const entry = (await res.json()).oobCodes.find(o=>o.email===email && o.requestType==="PASSWORD_RESET");
    assert.ok(entry?.oobLink,"local reset link was generated");
    await label("Emulator 재설정 링크").fill(entry.oobLink);
    await label("새 비밀번호").fill(newPassword);
    await label("새 비밀번호 확인").fill(newPassword);
    await btn("비밀번호 변경").click();
    await page.getByText("비밀번호를 변경했습니다. 새 비밀번호로 로그인하세요.").waitFor();
    changed = true;
    await page.getByRole("link",{name:"로그인으로 돌아가기"}).click();
    await page.getByRole("heading",{name:"로그인",exact:true}).waitFor();
    await label("이메일").fill(email);
    await label("비밀번호").fill(oldPassword);
    await btn("로그인").click();
    await page.getByRole("alert").filter({hasText:"로그인에 실패"}).waitFor();
    await label("비밀번호").fill(newPassword);
    await btn("로그인").click();
    await page.waitForURL(origin+"/dashboard");
    await page.locator(".recent-transactions").getByText(title).waitFor();
    assert.equal((await signInWithEmailAndPassword(auth,email,newPassword)).user.uid,uid);
    assert.deepEqual((await getDocFromServer(fixture)).data(),original);
  } finally {
    await browser?.close();
    if (auth.currentUser) {
      await signInWithEmailAndPassword(auth,email,changed ? newPassword : oldPassword);
      if (fixture) await deleteDoc(fixture);
      await deleteUser(auth.currentUser);
    }
    await deleteApp(app);
  }
});
