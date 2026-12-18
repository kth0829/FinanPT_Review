import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {chromium} from "playwright";
import {syntheticSms as baseSms} from "../fixtures/hynix-sms.mjs";

import { novemberStatement } from "../fixtures/payroll-statement-2032.mjs";

const syntheticSms=baseSms.replace("운동복 대여비 6","운동복 대여비(이천) : 6");

test("paste a complete SMS, confirm ambiguous dates, block mismatches, approve once and replay privately",async t=>{
  const auth=(action,body)=>fetch("http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:"+action+"?key=demo-key",
    {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const email=randomUUID()+"@example.invalid",password=randomUUID();
  const signup=await auth("signUp",{email,password,returnSecureToken:true});assert.equal(signup.status,200);
  const {idToken,localId}=await signup.json();
  const browser=await chromium.launch({channel:process.platform==="win32"?"msedge":"chromium"});
  try{
    const page=await browser.newPage({viewport:{width:3840,height:2160}});
    const markers=/FIXTURE-NOT-AN-ID|000-0000-0000|가상수신표식|가상문의표식/;
    let leaks=0,agentCalls=0;
    page.on("console",msg=>{if(markers.test(msg.text()))leaks++;});
    page.on("pageerror",err=>{if(markers.test(err.message))leaks++;});
    page.on("request",r=>{
      if(markers.test(r.url()) || markers.test(r.postData()??""))leaks++;
      if(/\/api\/agent|generativelanguage\.googleapis/.test(r.url()))agentCalls++;
    });
    await page.goto("http://127.0.0.1:13000/login");await page.getByLabel("이메일").fill(email);await page.getByLabel("비밀번호",{exact:true}).fill(password);
    await page.getByRole("button",{name:"로그인",exact:true}).click();
    await page.getByRole("navigation").getByRole("button",{name:"자료 가져오기"}).click();
    const dialog=page.getByRole("dialog",{name:"자료 가져오기"});
    await dialog.getByLabel("입력 방식").selectOption("payroll");
    const input=dialog.getByLabel("급여명세서 원문"),btn=name=>dialog.getByRole("button",{name,exact:true});
    const reopen=async()=>{await dialog.getByText("가져온 원본 데이터 확인",{exact:true}).click();await btn("원본 다시 입력").click();};
    await input.fill(syntheticSms.replace("1,200","1,210"));await btn("검토 초안 열기").click();
    await dialog.getByRole("alert").filter({hasText:"차이 -10원"}).waitFor();assert.equal(await btn("기존 급여명세서와 비교").isEnabled(),false);
    await reopen();
    await input.fill(syntheticSms.replace("2032년 ",""));await btn("검토 초안 열기").click();
    await dialog.getByLabel("확인한 급여 대상 연월").fill("2032-04");await dialog.getByLabel("확인한 급여 지급일").fill("2032-04-22");
    await btn("검토 초안 열기").click();await dialog.getByLabel("급여 항목 편집").waitFor();await reopen();
    const novemberSms=syntheticSms.replaceAll("4월","11월").replace("2032년","2026년");
    await input.fill(novemberSms);await btn("검토 초안 열기").click();
    assert.match(await dialog.getByLabel("입력 항목 계산 합계").innerText(),/1,200/);
    for(const name of ["자료 기준일","실제 지급일","실제 입금액 (원)","세법상 귀속연도","명세 금액 상태"])assert.equal(await dialog.getByLabel(name,{exact:true}).count(),0);
    await btn("기존 급여명세서와 비교").click();await dialog.getByLabel("원본·경고·변경 내역을 확인했습니다").check();
    await btn("급여 변경 최종 승인 및 저장").click();await dialog.getByRole("heading",{name:"급여명세서를 저장했습니다."}).waitFor();
    await btn("기존 급여명세서와 비교").click();await dialog.getByRole("heading",{name:"변경 없음",exact:true}).waitFor();
    await t.test("November SMS detail shows all stored amounts at mobile, desktop and 4K without writes",async()=>{
      const readLedger=async()=>{
        const url="http://127.0.0.1:18080/v1/projects/demo-finanpt-test/databases/(default)/documents/users/"+localId+"/payslips";
        const response=await fetch(url,{headers:{Authorization:"Bearer "+idToken}});
        assert.equal(response.status,200);
        return (await response.json()).documents.sort((a,b)=>a.name.localeCompare(b.name));
      };
      const before=await readLedger();
      assert.equal(before.length,12);
      await dialog.getByRole("button",{name:"닫기",exact:true}).click();
      await page.getByRole("button",{name:"거래 관리",exact:true}).click();
      await page.getByRole("button",{name:"급여 명세",exact:true}).click();
      await page.getByLabel("대상 연월 조회").fill("2026-11");
      await page.getByText("급여 지급일 2026-11-22 · 실제 지급일 미확인",{exact:true}).waitFor();
      await page.getByRole("button",{name:"상세 보기"}).click();
      const detail=page.getByRole("article",{name:"급여 명세 상세"});
      const region=name=>detail.getByRole("region",{name,exact:true});
      const facts=name=>region("급여 개요").locator("div").filter({has:page.getByText(name,{exact:true})}).locator("dd").innerText();
      assert.equal(await facts("실제 지급일"),"미확인");
      assert.equal(await facts("실제 입금액"),"미확인");
      assert.equal(await facts("급여 지급일"),"2026-11-22");
      for(const [section,expected] of [
        ["지급내역",[["기본급","1,300원"],["고정시간외수당","210원"],["연금보조","90원"],["총지급액","1,600원"]]],
        ["공제내역",[["소득세","71원"],["지방소득세","7원"],["건강보험료","33원"],["국민연금","41원"],["고용보험","8원"],["공조회비","4원"],["운동복 대여비(이천)","6원"],["공제 합계","170원"]]],
        ["과세 참고 정보",[["(과표) 하이웰포인트","21원"],["(과표) 농산물 포인트","8원"]]],
      ]){
        assert.deepEqual(await region(section).locator("dl > div").evaluateAll(rows=>
          rows.map(row=>[row.querySelector("dt").textContent,row.querySelector("dd").textContent])),expected);
      }
      await region("별도 저축·상환").getByText("세부 내역 미확인",{exact:true}).waitFor();
      assert.deepEqual(await region("별도 저축·상환").locator("dd").allTextContents(),["230원","230원"]);
      await region("급여 정산 요약").getByText("1,600원 − 170원 − 230원 = 1,200원").waitFor();
      for(const [width,height] of [[1920,1080],[3840,2160],[360,640]]){
        await page.setViewportSize({width,height});
        await detail.getByText("실제 입금액 미확인",{exact:true}).scrollIntoViewIfNeeded();
        const box=await page.getByRole("dialog").evaluate(el=>({
          width:el.clientWidth,scrollWidth:el.scrollWidth,height:el.getBoundingClientRect().height
        }));
        assert.ok(box.scrollWidth<=box.width+1 && box.height<=height);
        await detail.getByRole("button",{name:"목록으로"}).scrollIntoViewIfNeeded();
      }
      await detail.getByRole("button",{name:"목록으로"}).click();
      assert.deepEqual(await readLedger(),before);
    });
    await t.test("2032 statement uses the shared review and approval at desktop and 4K",async()=>{
      await page.setViewportSize({width:1920,height:1080});
      await page.reload();
      await page.getByRole("navigation").getByRole("button",{name:"자료 가져오기"}).click();
      await dialog.getByLabel("입력 방식").selectOption("payroll");
      await input.fill(novemberStatement);
      await btn("검토 초안 열기").click();
      for(const [width,height] of [[1920,1080],[3840,2160]]){
        await page.setViewportSize({width,height});
        const totals=await dialog.getByLabel("입력 항목 계산 합계").innerText();
        for(const value of ["4,500,000","805,000","700,000","2,995,000"])assert.ok(totals.includes(value));
        assert.equal(await dialog.getByLabel("현재누계 급여 (참고 · 원)",{exact:true}).inputValue(),"49,500,000");
        const box=await dialog.getByLabel("급여 항목 편집").boundingBox();
        assert.ok(box && box.width>0 && box.x>=0 && box.x+box.width<=width);
      }
      await btn("기존 급여명세서와 비교").click();
      await dialog.getByLabel("원본·경고·변경 내역을 확인했습니다").check();
      await btn("급여 변경 최종 승인 및 저장").click();
      await dialog.getByRole("heading",{name:"급여명세서를 저장했습니다."}).waitFor();
      await btn("다른 자료 가져오기").click();
      await input.fill(novemberStatement);await btn("검토 초안 열기").click();await btn("기존 급여명세서와 비교").click();
      await dialog.getByRole("heading",{name:"변경 없음",exact:true}).waitFor();
    });
    assert.equal(leaks,0);assert.equal(agentCalls,0);
  }finally{await browser.close();assert.equal((await auth("delete",{idToken})).status,200);}
});
