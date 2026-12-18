import {randomUUID} from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import {chromium} from "playwright";

const origin="http://127.0.0.1:13000";
const auth=(action,body)=>fetch("http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:"+action+"?key=demo-key",
  {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
const button=(root,name)=>root.getByRole("button",{name,exact:true});
const dialog=p=>p.getByRole("dialog",{name:"자료 가져오기"});
const preview=d=>button(d,"변경 사항 미리보기").click();
test("imports a Markdown file and a pasted payslip only after approval, reports partial failure and safely replays at 4K and mobile",async()=>{
  const email=randomUUID()+"@example.invalid",password=randomUUID();
  const response=await auth("signUp",{email,password,returnSecureToken:true});
  assert.equal(response.status,200);
  const {idToken}=await response.json();
  const browser=await chromium.launch({channel:process.platform==="win32"?"msedge":"chromium"});
  try{
    const ctx=await browser.newContext({viewport:{width:3840,height:2160}});
    const page=await ctx.newPage();page.setDefaultTimeout(15000);
    const external=[];
    page.on("request",r=>{if(r.url().includes("/api/agent") || r.url().includes("generativelanguage.googleapis.com"))external.push(r.url());});
    await page.goto(origin+"/login");await page.getByLabel("이메일").fill(email);
    await page.getByLabel("비밀번호",{exact:true}).fill(password);await button(page,"로그인").click();
    await button(page.getByRole("navigation"),"자료 가져오기").click();
    const d=dialog(page);
    const template=await ctx.request.get(origin+"/FinanPT_Import_v1.md");assert.equal(template.status(),200);
    const md=await template.text();
    await d.getByLabel("Markdown 파일").setInputFiles({name:"FinanPT_Import_v1.md",mimeType:"text/markdown",buffer:Buffer.from(md)});
    await preview(d);
    await d.getByRole("heading",{name:"미리보기 · 6건"}).waitFor();
    assert.equal(await button(d,"선택한 0건 최종 승인 및 저장").isEnabled(),false);
    // Another window approves the first entry after this window took its preview.
    const other=await ctx.newPage();await other.goto(origin+"/dashboard");
    await button(other.getByRole("navigation"),"자료 가져오기").click();
    const d2=dialog(other);await d2.getByLabel("Markdown 내용").fill(md);await preview(d2);
    await d2.getByLabel("1번 변경 선택",{exact:true}).check();await button(d2,"선택한 1건 최종 승인 및 저장").click();
    await d2.getByText(/저장 성공 1건 · 실패 0건/).waitFor();await other.close();
    for(const n of [1,2,3,4,5,6])await d.getByLabel(n+"번 변경 선택",{exact:true}).check();
    await button(d,"선택한 6건 최종 승인 및 저장").click();
    await d.getByText(/저장 성공 4건 · 실패 2건/).waitFor();
    await preview(d);await d.getByLabel("2번 변경 선택").check();await button(d,"선택한 1건 최종 승인 및 저장").click();
    await d.getByText(/저장 성공 1건 · 실패 0건/).waitFor();await preview(d);
    await d.getByText("변경 없음",{exact:true}).nth(5).waitFor();
    await button(d,"닫기").click();await page.setViewportSize({width:360,height:800});await button(page,"자료 가져오기").click();
    await d.getByLabel("입력 방식").selectOption("payroll");
    await d.getByLabel("급여명세서 원문").fill("대상연월: 2030-04\n지급일: 2030-04-30\n기본급 160\n소득세 5\n저축 3");
    await button(d,"검토 초안 열기").click();await button(d,"기존 급여명세서와 비교").click();
    await d.getByLabel("수정할 급여명세서").selectOption({index:1});
    await d.getByText("기존 항목 수정",{exact:true}).waitFor();await d.getByText(/→ 152원/).waitFor();
    await d.getByLabel("원본·경고·변경 내역을 확인했습니다").check();await button(d,"급여 변경 최종 승인 및 저장").click();
    await d.getByRole("heading",{name:"급여명세서를 저장했습니다."}).waitFor();
    assert.equal(external.length,0);
    assert.ok(await d.evaluate(el=>el.scrollWidth<=el.clientWidth));
  }finally{await browser.close();assert.equal((await auth("delete",{idToken})).status,200);}
});
