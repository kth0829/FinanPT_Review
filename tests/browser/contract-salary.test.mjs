import {strict as assert} from "node:assert";
import {randomUUID} from "node:crypto";
import test from "node:test";
import {chromium} from "playwright";
import {readFileSync} from "node:fs";

const sample=JSON.parse(readFileSync("FinanPT_Import_Schema.md","utf8").split("```json")[10].split("```")[0]);
test("contract salary through review, back, cancel, approval and repeat",async t=>{
  const auth=(action,body)=>fetch("http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:"+action+"?key=demo-key",
    {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const email=randomUUID()+"@example.invalid",password=randomUUID();
  const created=await auth("signUp",{email,password,returnSecureToken:true});
  assert.equal(created.status,200);
  const {localId,idToken}=await created.json();
  const base="http://127.0.0.1:18080/v1/projects/demo-finanpt-test/databases/(default)/documents/users/"+localId+"/";
  const list=async name=>{
    const res=await fetch(base+name,{headers:{Authorization:"Bearer "+idToken}});
    assert.equal(res.status,200);return (await res.json()).documents??[];
  };
  let browser;
  try {
    browser=await chromium.launch({channel:process.platform==="win32"?"msedge":"chromium"});
    const page=await browser.newPage();
    const errors=[];
    page.on("pageerror",()=>errors.push("browser error"));
    page.on("request",r=>{if(r.url().includes("/api/agent")||r.url().includes("generativelanguage"))errors.push("AI call");});
    page.setDefaultTimeout(7500);
    const button=name=>page.getByRole("button",{name,exact:true}),field=name=>page.getByLabel(name,{exact:true});
    const compare=button("기존 계약연봉과 비교"),save=button("계약연봉 최종 승인 및 저장");
    const approved=field("적용 기간과 변경 내역을 확인하고 승인합니다");
    await page.goto("http://127.0.0.1:13000/login");
    await field("이메일").fill(email);await field("비밀번호").fill(password);await button("로그인").click();
    async function open(d,upload=false){
      // Keep a failed subtest from leaving an open modal over the next fixture.
      if(await button("가져오기 취소").isVisible())await button("가져오기 취소").click();
      await button("자료 가져오기").click();
      await page.getByLabel("입력 방식").selectOption("external");
      await page.getByLabel("금융자료 유형").selectOption("contractSalary");
      if(upload)await page.getByLabel("Markdown 또는 JSON 파일").setInputFiles({name:"example.md",mimeType:"text/markdown",
        buffer:Buffer.from("# 가상\n```json\n"+JSON.stringify(d)+"\n```")});
      else await page.getByLabel("외부 AI 추출 결과").fill(JSON.stringify(d));
      await button("검토 초안 열기").click();
      await compare.waitFor();
    }
    const dialog=page.locator("dialog[open]"),cancel=button("가져오기 취소");
    const check=async(stage)=>{
      const rect=await dialog.evaluate(el=>{
        const f=el.querySelector("footer"),body=el.querySelector(".salary-fields");
        return {width:el.clientWidth,overflow:Math.max(el.scrollWidth-el.clientWidth,
          body?body.scrollWidth-body.clientWidth:0),footer:!f||f.getBoundingClientRect().bottom<=innerHeight};
      });
      t.diagnostic(stage+" "+JSON.stringify(rect));
      assert.ok(rect.overflow<2&&rect.footer);
    };
    const approve=async()=>{
      assert.ok(await save.isDisabled());await approved.check();await save.click();
    };
    const direct=async()=>{
      await button("거래 관리").click();
      await button("급여 명세").click();
      await button("계약연봉 관리").click();
    };
    const leave=async()=>{
      await button("닫기").click();
      await page.getByRole("heading",{name:"거래 관리",exact:true}).waitFor();
      await button("닫기").click();
    };
    const annual=field("세전 계약연봉 (원)");
    await page.setViewportSize({width:1920,height:1080});
    await direct();
    await button("계약연봉 등록").click();
    await field("적용 시작일").fill("2025-07-01");await annual.fill("-1");
    assert.ok(await button("변경 내역 확인").isDisabled());
    await annual.fill("50000000");await annual.blur();
    assert.equal(await annual.inputValue(),"50,000,000");
    await check("direct entry");
    await button("변경 내역 확인").click();
    assert.equal((await list("salaryContracts")).length,0);
    await approve();
    await button("새 적용 기간 등록").waitFor();
    await button("수정").click();
    await field("적용 종료일 (선택)").fill("2025-06-01");
    assert.ok(await button("변경 내역 확인").isDisabled());
    await button("취소").click();
    await leave();
    for(const width of [1920,3840]){
      await page.setViewportSize({width,height:width*9/16});
      await open(sample,width===1920);
      await dialog.evaluate(e=>{e.style.width="920px"});
      await check(width+" edit");
      await annual.fill("0");assert.ok(await compare.isDisabled());
      await annual.fill("53000000");await compare.click();
      await approved.waitFor();
      await check(width+" preview");
      assert.match(await dialog.innerText(),/이전 종료일을 기록하지 않습니다/);
      await approved.check();
      await button("검토 및 수정으로 돌아가기").click();
      await compare.click();assert.ok(await save.isDisabled());
      if(width===1920){
        await cancel.click();assert.equal((await list("salaryContracts")).length,1);
      }else{
        await approve();
        await page.getByText("계약연봉을 저장했습니다.").waitFor();await button("확인").click();
      }
    }
    await open(sample);await compare.click();
    await page.getByRole("heading",{name:"변경 없음",exact:true}).waitFor();
    assert.equal(await save.count(),0);await cancel.click();
    await direct();
    await button("새 적용 기간 등록").waitFor();
    assert.match(await dialog.innerText(),/6\.00%/);
    await check("4K history");
    await button("수정").first().click();await annual.fill("51000000");
    await button("변경 내역 확인").click();
    assert.match(await dialog.innerText(),/-2,000,000원/);
    await approve();await button("새 적용 기간 등록").waitFor();
    await leave();
    await button("연간 소득 분석").click();
    await page.getByLabel("분석 연도").fill("2026");
    await dialog.getByText("51,000,000원",{exact:true}).waitFor();
    await button("닫기").click();
    await direct();await button("삭제").first().click();
    await approved.check();await button("기록 삭제 승인").click();
    await button("새 적용 기간 등록").waitFor();
    assert.equal((await list("salaryContracts")).length,1);
    assert.equal((await list("transactions")).length,0);
    assert.deepEqual(errors,[]);
  }finally{
    await browser?.close();assert.equal((await auth("delete",{idToken})).status,200);
  }
});
