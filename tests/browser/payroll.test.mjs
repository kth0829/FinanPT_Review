import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { chromium } from "playwright";

test("4K payslip entry reconciles a bank deposit without changing monthly cash flow",async t => {
  const origin = "http://127.0.0.1";
  const post = (route,data) => fetch(origin + ":19099/identitytoolkit.googleapis.com/v1/accounts:" + route + "?key=demo-key",{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data),
  });
  const email = randomUUID() + "@example.invalid", password = randomUUID();
  const account = await post("signUp",{email,password,returnSecureToken:true});
  assert.equal(account.status,200);
  const {localId,idToken} = await account.json();
  let browser;
  try {
    browser = await chromium.launch({channel:process.platform === "win32" ? "msedge" : "chromium"});
    const page = await browser.newPage({viewport:{width:3840,height:2160}});
    page.setDefaultTimeout(12000);
    page.on("dialog",d => d.accept());
    const button = name => page.getByRole("button",{name,exact:true});
    const label = name => page.getByLabel(name,{exact:true});
    const text = value => page.getByText(value,{exact:true});
    await page.goto(origin + ":13000/login");
    await label("이메일").fill(email);
    await label("비밀번호").fill(password);
    await button("로그인").click();
    await button("거래 관리").click();
    const today = new Date();
    const format = new Intl.DateTimeFormat("sv-SE",{year:"numeric",month:"2-digit",day:"2-digit"});
    const day = format.format(today);
    const period = format.format(new Date(today.getFullYear(), today.getMonth()-1, 1)).slice(0,7);
    await button("거래 등록").click();
    await label("거래 유형").selectOption("income");
    await label("카테고리").selectOption("급여");
    await label("거래명").fill("테스트 입금");
    await label("거래일").fill(day);
    await label("금액 (원)").fill("86");
    await button("확인 후 저장").click();
    await text("테스트 입금").first().waitFor();
    await button("급여 명세").click();
    await button("명세 등록").click();
    await label("급여 대상 연월").fill(period);
    await label("급여 지급일").fill(day);
    await label("지급 금액 1").fill("100");
    await button("법정·기타 공제 항목 추가").click();
    await label("법정·기타 공제 항목명 1").fill("테스트 공제");
    await label("법정·기타 공제 금액 1").fill("9");
    await button("별도 저축·급여공제 항목 추가").click();
    await label("별도 저축·급여공제 항목명 1").fill("별도 저축");
    await label("별도 저축·급여공제 금액 1").fill("6");
    assert.equal(await label("실제 계좌 입금액 (선택)").count(),0);
    await label("연결 수입 거래").selectOption({index:1});
    await text("거래 금액 − 계산 실수령액 1원").waitFor();
    await button("명세 저장").click();
    await text(period + " 급여 · 계산 실수령액 85원").waitFor();
    await label("대상 연월 조회").fill(period);
    await text("대상 월 실수령액 합계 85원").waitFor();
    await t.test("read a manual payslip and edit only after choosing edit",async () => {
      await label("대상 연월 조회").fill("1999-01");
      await text("조회할 급여 명세가 없습니다.").waitFor();
      await label("대상 연월 조회").fill(period);
      await button("상세 보기").click();
      const detail = page.getByRole("article",{name:"급여 명세 상세"});
      assert.equal(await detail.locator("input,select,textarea").count(),0);
      const summary = detail.getByRole("region",{name:"급여 개요"});
      assert.match(await summary.innerText(),/수입 거래\s+연결 · 테스트 입금/);
      await summary.getByText(day,{exact:true}).waitFor();
      await detail.getByText("실제 입금액 미확인",{exact:true}).waitFor();
      await detail.getByText("등록된 과세 참고 항목이 없습니다.").waitFor();
      await detail.getByRole("button",{name:"수정"}).click();
    });
    await button("별도 저축·급여공제 항목 삭제 1").click();
    await label("지급 금액 1").fill("102");
    await button("명세 저장").click();
    await t.test("saving returns to the updated detail and keeps bank confirmation separate",async () => {
      await text("거래 금액 − 계산 실수령액 -7원").waitFor();
      await text("실제 입금액 미확인").waitFor();
      await text("102원 − 9원 − 0원 = 93원").waitFor();
      await button("목록으로").click();
      await text("대상 월 실수령액 합계 93원").waitFor();
    });
    await button("닫기").click();
    await button("닫기").click();
    assert.deepEqual(await page.locator(".metrics strong").allTextContents(),["86원","0원","86원"]);
    await page.reload();
    await button("거래 관리").click();
    await button("급여 명세").click();
    await text(period + " 급여 · 계산 실수령액 93원").waitFor();
    await button("삭제").click();
    await text("조회할 급여 명세가 없습니다.").waitFor();
    await button("닫기").click();
    await page.getByRole("dialog").getByText("테스트 입금",{exact:true}).waitFor();
    await button("삭제").click();
    await text("등록된 거래가 없습니다.").waitFor();
  } finally {
    await browser?.close();
    const root = origin + ":18080/v1/projects/demo-finanpt-test/databases/(default)/documents/users/" + localId;
    // Only remove synthetic fixtures owned by this run if a UI assertion interrupted cleanup.
    for (const collection of ["payslips","payrollLinks","transactions"]) {
      const res = await fetch(root + "/" + collection,{headers:{Authorization:"Bearer " + idToken}});
      assert.equal(res.status,200);
      const docs = (await res.json()).documents ?? [];
      if (docs.length) {
        const commit = origin + ":18080/v1/projects/demo-finanpt-test/databases/(default)/documents:commit";
        if (collection === "payslips") {
          const links = await fetch(root + "/payrollLinks",{headers:{Authorization:"Bearer " + idToken}});
          docs.push(...((await links.json()).documents ?? []));
        }
        const removed = await fetch(commit,{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer " + idToken},
          body:JSON.stringify({writes:docs.map(d => ({delete:d.name}))})});
        assert.equal(removed.status,200);
      }
    }
    assert.equal((await post("delete",{idToken})).status,200);
  }
});
