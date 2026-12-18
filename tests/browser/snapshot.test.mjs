import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright";
import { initializeApp, deleteApp } from "firebase/app";
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from "firebase/auth";
import { collection, connectFirestoreEmulator, deleteDoc, doc, getFirestore, serverTimestamp, setDoc } from "firebase/firestore";

test("downloads a local Markdown snapshot and recovers from preparation and download failures", async () => {
  const origin = "http://127.0.0.1:13000";
  const endpoint = "http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts";
  const post = (action, body) => fetch(endpoint + ":" + action + "?key=demo-key", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const email = randomUUID() + "@example.invalid";
  const password = randomUUID();
  const created = await post("signUp", { email, password, returnSecureToken: true });
  assert.equal(created.status, 200);
  const { idToken, localId } = await created.json();
  const app = initializeApp({ projectId: "demo-finanpt-test", apiKey: "demo-key" }, randomUUID());
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:19099");
  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", 18080);
  let entry;
  const browser = await chromium.launch({ channel: process.platform === "win32" ? "msedge" : "chromium" });
  try {
    const context = await browser.newContext({ viewport: { width: 3840, height: 2160 } });
    const page = await context.newPage();
    await page.goto(origin + "/login");
    await page.getByLabel("이메일").fill(email);
    await page.getByLabel("비밀번호", { exact: true }).fill(password);
    await page.getByRole("button", { name: "로그인", exact: true }).click();
    await page.waitForURL(origin + "/dashboard");
    await page.getByText("등록된 자산이 없습니다.").waitFor();

    const open = page.getByRole("button", { name: "금융 현황 내보내기" });
    await context.setOffline(true);
    await open.click();
    const download = page.getByRole("button", { name: "Markdown 다운로드" });
    assert.equal(await page.getByRole("button", { name: "Markdown 다운로드", disabled: false }).count(), 0);
    await page.getByText(/원장 전체를 확인하지 못했습니다/).waitFor({ timeout: 45_000 });
    await context.setOffline(false);
    await page.getByRole("button", { name: "다시 조회" }).click();
    await page.getByText(/빈 상태 보고서를 받을 수 있습니다/).waitFor();
    await page.evaluate(() => {
      const create = URL.createObjectURL;
      URL.createObjectURL = function () {
        URL.createObjectURL = create;
        throw new Error("fixture download failure");
      };
    });
    await download.click();
    await page.getByText(/다운로드를 시작하지 못했습니다/).waitFor();
    const received = page.waitForEvent("download");
    await download.click();
    const file = await received;
    assert.match(file.suggestedFilename(), /^FinanPT_Financial_Snapshot_\d{4}-\d{2}-\d{2}\.md$/);
    assert.equal(await file.failure(), null);
    const md = await readFile(await file.path(), "utf8");
    assert.match(md, /현재 보고서에 포함할 금융 기록이 없습니다/);
    assert.ok(!md.includes(email));
    assert.equal((md.match(/^## \d+\./gm) ?? []).length, 9);
    await page.getByRole("button", { name: "닫기", exact: true }).click();
    await signInWithEmailAndPassword(auth, email, password);
    entry = doc(collection(db, "users", localId, "transactions"));
    await setDoc(entry, { kind: "income", day: "2020-01-02", amount: 43, title: "private-browser-fixture", category: "기타 수입",
      memo: "", accountId: "", destinationId: "", source: "manual", status: "actual", schemaVersion: 1,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    await open.click();
    const populatedFile = page.waitForEvent("download");
    await download.click();
    const populated = await readFile(await (await populatedFile).path(), "utf8");
    assert.ok(populated.includes('"income": "43"'));
    assert.ok(populated.includes("2020-01-02"));
    assert.ok(!populated.includes("private-browser-fixture"));
    await page.getByRole("button",{name:"종합 분석 보고서"}).click();
    const review = page.getByRole("dialog",{name:"종합 분석 보고서"});
    const save = review.getByRole("button",{name:"종합 분석 보고서 다운로드"});
    await context.setOffline(true);
    await save.click();
    await review.getByRole("alert").waitFor({timeout:45000});
    await context.setOffline(false);
    const event = page.waitForEvent("download");
    await save.click();
    const exported = await event;
    assert.match(exported.suggestedFilename(),/^FinanPT_Review_\d{4}-\d{2}-\d{2}\.md$/);
    const contents = await readFile(await exported.path(),"utf8");
    const data = JSON.parse(contents.split("```json\n")[1].split("\n```")[0]);
    assert.equal(data.annual.analyses.find(a=>a.year===2020 && a.basis==="paid").bank.total.amount,"43");
    assert.equal(data.agent.turns.length,0);
    assert.ok(!contents.includes("private-browser-fixture") && !contents.includes(localId));
  } finally {
    if (entry) await deleteDoc(entry);
    await deleteApp(app);
    await browser.close();
    assert.equal((await post("delete", { idToken })).status, 200);
  }
});
