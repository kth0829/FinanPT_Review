import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { chromium } from "playwright";

const base = "http://127.0.0.1:13000";
const accounts = "http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts";
const email = `browser-${randomUUID()}@example.invalid`;
const password = randomUUID();

test("local email session in a browser", async (t) => {
  const browser = await chromium.launch({
    channel: process.platform === "win32" ? "msedge" : "chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const created = await fetch(accounts + ":signUp?key=demo-key", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  assert.equal(created.status, 200);
  const { idToken } = await created.json();
  t.after(async () => {
    const deleted = await fetch(accounts + ":delete?key=demo-key", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken }),
    });
    assert.equal(deleted.status, 200);
  });

  const empty = page.getByText("등록된 자산이 없습니다.");
  const login = page.getByRole("button", { name: "로그인", exact: true });
  await t.test("guest is redirected from dashboard", async () => {
    await page.goto(base + "/dashboard");
    await page.waitForURL(base + "/login");
    await login.waitFor();
    assert.equal(await empty.count(), 0);
  });

  await t.test("wrong password displays authentication failure", async () => {
    await page.getByLabel("이메일").fill(email);
    await page.getByLabel("비밀번호").fill(randomUUID());
    await login.click();
    await page.getByRole("alert").filter({ hasText: "로그인에 실패" }).waitFor();
  });

  await t.test("connection errors have a distinct message", async () => {
    const endpoint = "**/accounts:signInWithPassword*";
    await page.route(endpoint, route => route.abort("connectionrefused"));
    try {
      await login.click();
      await page.getByRole("alert").filter({ hasText: "서버에 연결할 수 없습니다" }).waitFor();
    } finally {
      await page.unroute(endpoint);
    }
  });

  await t.test("email sign-in opens the empty dashboard", async () => {
    await page.getByLabel("비밀번호").fill(password);
    await login.click();
    await page.waitForURL(base + "/dashboard");
    await empty.waitFor();
  });

  for (const [width, height] of [[360, 800], [768, 1024], [1440, 900], [1920, 1080], [3840, 2160]]) {
    await t.test(`dashboard management remains reachable at ${width}px`, async () => {
      await page.setViewportSize({ width, height });
      const nav = page.getByRole("navigation", { name: "서비스 메뉴", includeHidden: true });
      assert.equal(await nav.isVisible(), width > 720);
      for (const name of ["자산·부채 관리", "거래 관리", "성과급 일정"]) {
        await page.getByRole("button", { name, exact: true }).click();
        const dialog = page.getByRole("dialog");
        await dialog.waitFor();
        if (name === "거래 관리") assert.equal(await dialog.getByRole("button", { name: "급여 명세" }).isVisible(), true);
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    });
  }

  await t.test("refresh hides protected content until the saved session is restored", async () => {
    // Pause hydration so the initial HTML can be inspected deterministically.
    let resume;
    const gate = new Promise(resolve => { resume = resolve; });
    const scripts = /\/_next\/static\/.*\.js(?:\?.*)?$/;
    await page.route(scripts, async route => { await gate; await route.continue(); });
    try {
      await page.reload({ waitUntil: "commit" });
      await page.getByRole("status").filter({ hasText: "로그인 상태" }).waitFor();
      assert.equal(await empty.count(), 0);
      assert.equal(await page.getByRole("button", { name: "로그아웃" }).count(), 0);
    } finally {
      resume();
    }
    await empty.waitFor();
    await page.unrouteAll({ behavior: "wait" });
  });

  await t.test("an invalid refresh token clears only the local session and allows the same account to sign in again",async()=>{
    const tokenRequest="**/securetoken.googleapis.com/v1/token*";
    await page.route(tokenRequest,route=>route.fulfill({status:400,contentType:"application/json",
      body:JSON.stringify({error:{code:400,message:"INVALID_REFRESH_TOKEN"}})}));
    await page.reload();
    await page.waitForURL(base+"/login");
    await page.getByText(/저장된 로그인 세션이 만료/).waitFor();
    await page.unroute(tokenRequest);
    await page.getByLabel("이메일").fill(email);
    await page.getByLabel("비밀번호",{exact:true}).fill(password);
    await login.click();await page.waitForURL(base+"/dashboard");
  });

  await t.test("sign-out revokes dashboard access on the next visit", async () => {
    await page.getByRole("button", { name: "로그아웃" }).click();
    await page.waitForURL(base + "/login");
    await page.goto(base + "/dashboard");
    await page.waitForURL(base + "/login");
    await login.waitFor();
    assert.equal(await empty.count(), 0);
  });
});
