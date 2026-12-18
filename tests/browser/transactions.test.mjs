import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { chromium } from "playwright";

test("manual transactions update the three dashboard cards and respect period filters at 4K", async () => {
  const endpoint = "http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:";
  const post = (route, value) => fetch(endpoint + route + "?key=demo-key", {
    method: "POST", headers: { "Content-Type":"application/json" }, body: JSON.stringify(value),
  });
  const email = randomUUID() + "@example.invalid";
  const password = randomUUID();
  const created = await post("signUp", { email, password, returnSecureToken:true });
  assert.equal(created.status,200);
  const { idToken, localId } = await created.json();
  let browser;
  try {
    browser = await chromium.launch({ channel: process.platform === "win32" ? "msedge" : "chromium" });
    const page = await browser.newPage({viewport:{width:3840,height:2160}});
    page.setDefaultTimeout(15000);
    page.on("dialog", d => d.accept());
    await page.goto("http://127.0.0.1:13000/login");
    await page.getByLabel("이메일").fill(email);
    await page.getByLabel("비밀번호").fill(password);
    const button = name => page.getByRole("button",{name,exact:true});
    await button("로그인").click();
    await button("Transactions").click();
    const dialog = page.getByRole("dialog");
    const row = title => dialog.locator("li").filter({has:page.getByText(title,{exact:true})});
    const chosenDay = d => new Intl.DateTimeFormat("sv-SE",{year:"numeric",month:"2-digit",day:"2-digit"}).format(d);
    const now = new Date();
    const today = chosenDay(now);
    const earlier = chosenDay(new Date(now.getFullYear(),now.getMonth()-5,1));
    async function add(kind, category, title, amount, day) {
      await button("거래 등록").click();
      await page.getByLabel("거래 유형").selectOption(kind);
      await dialog.getByLabel("카테고리",{exact:true}).selectOption(category);
      await page.getByLabel("거래명").fill(title);
      await page.getByLabel("거래일").fill(day);
      await page.getByLabel("금액 (원)").fill(amount);
      await button("확인 후 저장").click();
      await row(title).waitFor();
    }
    await add("income","급여","테스트 입금","93",today);
    await add("expense","식비","테스트 식비","12",today);
    await add("expense","생활비","테스트 과거 지출","8",earlier);
    await add("transfer","저축","테스트 이동","76",today);
    await button("닫기").click();
    const metrics = page.locator(".metrics strong");
    async function amounts(...expected) {
      for (const [i,value] of expected.entries()) {
        await metrics.nth(i).filter({hasText:new RegExp("^" + value + "$")}).waitFor();
      }
    }
    await amounts("93원","20원","73원");
    await page.locator(".spend-body li").filter({hasText:"식비"}).getByText("60.0%").waitFor();
    await page.locator(".recent-transactions li").first().getByText("테스트 이동").waitFor();
    const table = page.getByRole("table",{name:"월별 실제 현금흐름"});
    await table.getByText(earlier.slice(0,7)).waitFor({state:"attached"});
    await page.getByLabel("조회 기간").selectOption("3");
    await amounts("93원","12원","81원");
    await table.getByText(earlier.slice(0,7)).waitFor({state:"detached"});
    assert.doesNotMatch(await page.locator(".recent-transactions").innerText(),/테스트 과거 지출/);
    assert.equal(await page.locator(".asset .amount").innerText(),"— 원");
    const last = await page.locator(".row.third").boundingBox();
    assert.ok(last.y + last.height <= 2160 && last.x + last.width <= 3840);
    await button("거래 관리").click();
    await row("테스트 식비").getByText("수정").click();
    await page.getByLabel("금액 (원)").fill("11");
    await button("확인 후 저장").click();
    await row("테스트 식비").getByText("11원").waitFor();
    await button("닫기").click();
    await amounts("93원","11원","82원");
    await page.reload();
    await amounts("93원","19원","74원");
    await button("거래 관리").click();
    for (const title of ["테스트 입금","테스트 식비","테스트 과거 지출","테스트 이동"]) {
      await row(title).getByText("삭제").click();
      await row(title).waitFor({state:"detached"});
    }
    await button("닫기").click();
    await amounts("— 원","— 원","— 원");
    await page.getByText("선택 기간에 입력된 거래가 없습니다.").waitFor();
  } finally {
    await browser?.close();
    const api = "http://127.0.0.1:18080/v1/projects/demo-finanpt-test/databases/(default)/documents/users/" + localId + "/transactions";
    const headers = { Authorization: "Bearer " + idToken };
    const response = await fetch(api,{headers});
    assert.equal(response.status,200);
    for (const item of (await response.json()).documents ?? []) {
      const id = item.name.split("/").at(-1);
      assert.equal((await fetch(api + "/" + encodeURIComponent(id), {method:"DELETE", headers})).status,200);
    }
    assert.equal((await post("delete",{ idToken })).status,200);
  }
});
