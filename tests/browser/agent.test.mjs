import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

test("authenticated Agent chat opens on desktop and mobile, retries and shows tool evidence", async()=>{
  const origin="http://127.0.0.1:13000";
  const account=(action,body)=>fetch("http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:"+action+"?key=demo-key",
    {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const email=randomUUID()+"@example.invalid",password=randomUUID();
  const signup=await account("signUp",{email,password,returnSecureToken:true});
  assert.equal(signup.status,200);
  const {idToken}=await signup.json();
  const browser=await chromium.launch({channel:process.platform==="win32"?"msedge":"chromium"});
  try{
    const page=await browser.newPage({viewport:{width:3840,height:2160}});
    await page.goto(origin+"/login");
    await page.getByLabel("이메일").fill(email);
    await page.getByLabel("비밀번호",{exact:true}).fill(password);
    await page.getByRole("button",{name:"로그인",exact:true}).click();
    await page.getByRole("navigation").getByRole("button",{name:"AI Agent",exact:true}).click();
    const dialog=page.getByRole("dialog");
    await dialog.getByLabel("질문",{exact:true}).fill("순자산과 자산 구성");
    await page.route("**/api/agent",async route=>{
      if(route.request().method()==="POST") await route.fulfill({status:429,contentType:"application/json",body:JSON.stringify({error:"가상 사용량 제한",evidence:[]})});
      else await route.continue();
    });
    await dialog.getByRole("button",{name:"질문 보내기"}).click();
    await dialog.getByRole("alert").waitFor();
    await page.unroute("**/api/agent");
    await dialog.getByRole("button",{name:"다시 시도"}).click();
    await dialog.getByText(/도구 실행 기록/).click();
    await dialog.getByText("calculate_net_worth · 성공",{exact:true}).waitFor();
    assert.match(await dialog.innerText(),/62,000원/);
    await dialog.getByRole("button",{name:"대화를 선택해 종합 보고서 만들기"}).click();
    const review=page.getByRole("dialog",{name:"종합 분석 보고서"});
    await review.getByText(/대화 1 · local-mock/).click();
    const select=review.getByRole("checkbox",{name:"대화 1 포함"});
    assert.equal(await select.isChecked(),false);
    await select.check();
    const downloaded=page.waitForEvent("download");
    await review.getByRole("button",{name:"종합 분석 보고서 다운로드"}).click();
    const md=await readFile(await (await downloaded).path(),"utf8");
    const report=JSON.parse(md.split("```json\n")[1].split("\n```")[0]);
    assert.equal(report.agent.turns.length,1);
    assert.equal(report.agent.turns[0].question,"순자산과 자산 구성");
    assert.equal(report.agent.turns[0].tools[0].success,true);
    assert.equal(report.snapshot.data.balances.net,null);
    await review.getByRole("button",{name:"닫기"}).click();
    await dialog.getByRole("button",{name:"닫기"}).click();
    await page.setViewportSize({width:360,height:800});
    await page.getByRole("button",{name:"AI Agent 열기"}).click();
    await dialog.getByLabel("응답 제공자").selectOption("gemini");
    await dialog.getByLabel("질문",{exact:true}).fill("순자산");
    assert.equal(await dialog.getByRole("button",{name:"질문 보내기"}).isEnabled(),false);
    assert.equal(await dialog.getByRole("article").count(),0);
    if (process.env.FINANPT_LIVE_AGENT_UI === "1") {
      await dialog.getByRole("checkbox").check();
      await dialog.getByRole("button",{name:"질문 보내기"}).click();
      await dialog.getByText(/도구 실행 기록/).click({timeout:70000});
      await dialog.getByText("calculate_net_worth · 성공",{exact:true}).waitFor();
      assert.match(await dialog.innerText(),/62,000원/);
      assert.match(await dialog.innerText(),/gemini-/);
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  } finally {
    await browser.close();
    assert.equal((await account("delete",{idToken})).status,200);
  }
});
