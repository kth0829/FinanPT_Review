import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { chromium } from "playwright";

test("confirmed manual asset and debt CRUD updates dashboard and survives reload", async () => {
  const endpoint = "http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts";
  const post = (route, data) => fetch(endpoint + ":" + route + "?key=demo-key", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
  const email = randomUUID() + "@example.invalid";
  const password = randomUUID();
  const created = await post("signUp", { email, password, returnSecureToken: true });
  assert.equal(created.status, 200);
  const { idToken } = await created.json();
  const browser = await chromium.launch({ channel: process.platform === "win32" ? "msedge" : "chromium" });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    page.on("dialog", dialog => dialog.accept());
    await page.goto("http://127.0.0.1:13000/login");
    await page.getByLabel("이메일").fill(email);
    await page.getByLabel("비밀번호").fill(password);
    const button = name => page.getByRole("button", { name, exact: true });
    await button("로그인").click();
    await button("자산·부채 관리").click();
    const dialog = page.getByRole("dialog");
    const row = name => dialog.locator("li").filter({ has: page.getByText(name, { exact: true }) });
    const now = new Date();
    const formatDay = d => new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
    const latestDay = formatDay(now);
    const earlierDay = formatDay(new Date(now.getFullYear(), now.getMonth() - 5, 1));
    async function create(scope, category, name, amount, parent) {
      await button("항목 등록").click();
      await page.getByLabel("평가 구분").selectOption(scope);
      await page.getByLabel("유형", { exact: true }).selectOption(category);
      await page.getByLabel(scope === "debt" ? "부채명" : "자산명").fill(name);
      await page.getByLabel("금액 (원)").fill(amount);
      await page.getByLabel("평가 기준일").fill(latestDay);
      if (parent) await page.getByLabel("합계에 포함하는 계좌").selectOption({ index: 1 });
      await button("확인 후 저장").click();
      await row(name).waitFor();
    }
    await create("account", "예금", "테스트 합계", "7100");
    await button("부채 없음 확인").click();
    await row("테스트 합계").getByText("평가 이력").click();
    for (const amount of ["4100", "4200"]) {
      await page.getByLabel("이력 기준일").fill(earlierDay);
      await page.getByLabel("이력 금액 (원)").fill(amount);
      await button("평가 기록 저장").click();
      await dialog.getByText(earlierDay + " · " + Number(amount).toLocaleString("ko-KR") + "원", { exact: true }).waitFor();
    }
    await button("목록으로").click();
    await button("닫기").click();
    await check("7,100원", "7,100원");
    await page.locator(".asset-view select").selectOption("history");
    const table = page.getByRole("table", {name: "기준일별 총자산"});
    await table.getByText("4,200원").waitFor({ state: "attached" });
    await page.getByLabel("조회 기간").selectOption("3");
    await table.getByText(earlierDay).waitFor({ state: "detached" });
    await table.getByText(latestDay).waitFor({ state: "attached" });
    await page.getByLabel("조회 기간").selectOption("12");
    await page.locator(".asset-view select").selectOption("mix");
    await button("자산·부채 관리").click();
    await create("holding", "ETF", "테스트 종목", "2100", true);
    await create("debt", "대출", "테스트 채무", "1000");
    await button("닫기").click();
    async function check(assetAmount, netAmount) {
      await page.locator(".asset .amount").filter({ hasText: assetAmount }).waitFor();
      await page.locator(".summaries .amount").filter({ hasText: netAmount }).waitFor();
    }
    await check("7,100원", "6,100원");
    await page.getByRole("img", { name: "자산 유형별 구성 도넛 차트" }).waitFor();
    assert.equal(await page.locator(".asset-mix li").count(), 1);
    assert.match(await page.locator(".asset-mix li").innerText(), /예금.*7,100원/s);
    await page.reload();
    await check("7,100원", "6,100원");
    await button("자산·부채 관리").click();
    for (const [name, amount] of [["테스트 합계", "8100"], ["테스트 채무", "900"]]) {
      await row(name).getByText("수정").click();
      await page.getByLabel("금액 (원)").fill("-1");
      await button("확인 후 저장").click();
      await dialog.getByRole("alert").waitFor();
      await page.getByLabel("금액 (원)").fill(amount);
      await button("확인 후 저장").click();
      await row(name).waitFor();
    }
    await button("닫기").click();
    await check("8,100원", "7,200원");
    await button("자산·부채 관리").click();
    for (const name of ["테스트 합계", "테스트 종목", "테스트 채무"]) {
      await row(name).getByText("삭제").click();
      await row(name).waitFor({ state: "detached" });
    }
    await button("닫기").click();
    await check("— 원", "— 원");
  } finally {
    await browser.close();
    assert.equal((await post("delete", { idToken })).status, 200);
  }
});
