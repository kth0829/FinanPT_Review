import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import test from "node:test";
import {chromium} from "playwright";
import {initializeApp,deleteApp} from "firebase/app";
import {getAuth,connectAuthEmulator,createUserWithEmailAndPassword,deleteUser} from "firebase/auth";
import {getFirestore,connectFirestoreEmulator,collection,doc,setDoc,serverTimestamp,terminate} from "firebase/firestore";

test("desktop annual income and mobile goals preserve amounts, dates and archive state",async () => {
  const app = initializeApp({projectId:"demo-finanpt-test",apiKey:"demo-key"},randomUUID());
  const auth = getAuth(app); connectAuthEmulator(auth,"http://127.0.0.1:19099",{disableWarnings:true});
  const db = getFirestore(app); connectFirestoreEmulator(db,"127.0.0.1", 18080);
  const email = randomUUID()+"@example.invalid", password=randomUUID();
  const {user}=await createUserWithEmailAndPassword(auth,email,password);
  const browser=await chromium.launch({channel:process.platform==="win32"?"msedge":"chromium"});
  try {
    await setDoc(doc(collection(db,"users",user.uid,"transactions")),{
      kind:"income",category:"배당",title:"검증 수입",amount:913,day:"2020-02-03",memo:"",accountId:"",destinationId:"",
      source:"manual",schemaVersion:1,status:"actual",createdAt:serverTimestamp(),updatedAt:serverTimestamp(),
    });
    const page=await browser.newPage({viewport:{width:3840,height:2160}});
    page.on("dialog", d=>d.accept());
    await page.goto("http://127.0.0.1:13000/login");
    await page.getByLabel("이메일").fill(email);
    await page.getByLabel("비밀번호",{exact:true}).fill(password);
    await page.getByRole("button",{name:"로그인",exact:true}).click();
    await page.getByRole("navigation").getByRole("button",{name:"연간 소득 분석"}).click();
    const dialog=page.getByRole("dialog");
    await dialog.getByLabel("분석 연도").fill("2020");
    await dialog.getByLabel("연도 기준").selectOption("tax");
    await dialog.getByText("2020년 월별 실제 현금 유입").waitFor();
    assert.match(await dialog.locator(".income-months li").nth(1).innerText(),/913원/);
    assert.match(await dialog.locator(".income-months li").first().innerText(),/입금 기록 없음/);
    await dialog.getByRole("button",{name:"닫기"}).click();
    await page.getByRole("navigation").getByRole("button",{name:"Savings Goals"}).click();
    await dialog.getByRole("button",{name:"목표 등록"}).click();
    await dialog.getByLabel("목표 이름").fill("가상 목표");
    await dialog.getByLabel("목표 유형").selectOption("목표 금융자산");
    await dialog.getByLabel("목표 금액").fill("702");
    await dialog.getByLabel("목표 날짜").fill("2032-02-29");
    await dialog.getByLabel("확인 상태").selectOption("확인");
    await dialog.getByRole("button",{name:"목표 저장"}).click();
    await dialog.getByText("가상 목표",{exact:true}).waitFor();
    await dialog.getByRole("button",{name:"닫기"}).click();
    await page.setViewportSize({width:360,height:800});
    await page.getByRole("button",{name:"재무 목표 관리"}).click();
    await dialog.getByRole("button",{name:"수정"}).click();
    await dialog.getByLabel("목표 금액").fill("811");
    await dialog.getByLabel("목표 날짜").fill("2033-03-04");
    await dialog.getByRole("button",{name:"목표 저장"}).click();
    await dialog.getByText(/811원.*2033-03-04/).waitFor();
    await dialog.getByRole("button",{name:"보관",exact:true}).click();
    await dialog.getByText("진행 중인 목표가 없습니다.").waitFor();
    await dialog.getByLabel("목표 목록").selectOption("archived");
    await dialog.getByText("가상 목표",{exact:true}).waitFor();
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
    await dialog.getByRole("button",{name:"닫기"}).click();
    await page.getByRole("button",{name:"연간 소득 분석 열기"}).click();
    await dialog.getByLabel("분석 연도").fill("2021");
    await dialog.getByText("선택한 연도에 표시할 소득 기록이 없습니다.").waitFor();
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
  } finally {
    await browser.close(); await terminate(db); await deleteUser(user); await deleteApp(app);
  }
});
