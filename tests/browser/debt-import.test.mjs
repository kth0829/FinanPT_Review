import {strict as assert} from "node:assert";
import {randomUUID} from "node:crypto";
import test from "node:test";
import {chromium} from "playwright";
import {readFileSync} from "node:fs";

const sample=JSON.parse(readFileSync("FinanPT_Import_Schema.md","utf8").split("```json")[8].split("```")[0]);
test("debts through review, back, cancel, approval and repeat",async t=>{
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
    const compare=button("기존 부채와 비교"),save=button("부채 최종 승인 및 저장");
    const approved=field("부채 대응과 잔액 변경을 확인하고 승인합니다");
    await page.goto("http://127.0.0.1:13000/login");
    await field("이메일").fill(email);await field("비밀번호").fill(password);await button("로그인").click();
    async function open(d,upload=false){
      // Keep a failed subtest from leaving an open modal over the next fixture.
      if(await button("가져오기 취소").isVisible())await button("가져오기 취소").click();
      await button("자료 가져오기").click();
      await page.getByLabel("입력 방식").selectOption("external");
      await page.getByLabel("금융자료 유형").selectOption("debts");
      if(upload)await page.getByLabel("Markdown 또는 JSON 파일").setInputFiles({name:"example.md",mimeType:"text/markdown",
        buffer:Buffer.from("# 가상\n```json\n"+JSON.stringify(d)+"\n```")});
      else await page.getByLabel("외부 AI 추출 결과").fill(JSON.stringify(d));
      await button("검토 초안 열기").click();
      await compare.waitFor();
    }
    const cancel=button("가져오기 취소"), region=page.locator(".debt-workspace .draft-scroll");
    const metrics=async(stage)=>{
      const m=await region.evaluate(e=>{
        const rect=e.getBoundingClientRect(),f=e.nextElementSibling.getBoundingClientRect();
        return {height:e.clientHeight,overflow:e.scrollHeight-e.clientHeight,
          horizontal:Math.max(e.scrollWidth-e.clientWidth,...Array.from(e.querySelectorAll("table"),tbl=>tbl.scrollWidth-tbl.parentElement.clientWidth)),
          footer:f.top>=rect.bottom-1&&f.bottom<=innerHeight,
          fields:[...e.querySelectorAll("input:not([type=checkbox]),select")].every(el=>el.clientWidth>58)};
      });
      t.diagnostic(stage+" "+JSON.stringify(m));
      assert.ok(m.footer&&m.fields&&m.height>180&&m.horizontal<=2);
      return m;
    };
    for(const width of [1920,3840])await t.test(width+"px long debt review and approval, cancellation",async()=>{
      await page.setViewportSize({width,height:width*9/16});
      const items=Array.from({length:60},(_,i)=>({...sample.payload.items[0],name:"가상 채무 "+(i+1),amount:i===59?null:900}));
      await open({...sample,asOf:null,payload:{items},reviewItems:["가상 확인 사항"]},width===1920);
      await page.locator("dialog.import-dialog").evaluate(e=>{e.style.width="1190px"});
      await region.locator("summary").first().click();
      assert.ok(await compare.isDisabled());
      await button("오늘").click();
      assert.ok((await metrics("review")).overflow>0);
      await button("잔액 미확인 1건").click();
      const last=field("60행 현재 잔액");
      await last.evaluate(e=>{if(e!==document.activeElement)throw new Error("focus")});
      assert.ok((await last.boundingBox()).y+30<=(await cancel.boundingBox()).y);
      assert.ok(await region.evaluate(e=>e.scrollTop>0));
      await last.fill("2.5");
      assert.ok(await compare.isDisabled());
      await last.fill("2000");await last.blur();
      assert.equal(await last.inputValue(),"2,000");
      await compare.click();await approved.waitFor();
      assert.ok((await metrics("approval")).overflow>0);
      await approved.check();assert.ok(await save.isEnabled());
      await button("검토 및 수정으로 돌아가기").click();
      await field("1행 현재 잔액").fill("777");await compare.click();
      await approved.waitFor();assert.ok(!await approved.isChecked()&&await save.isDisabled());
      await cancel.click();assert.equal((await list("balances")).length,0);
    });
    await t.test("source totals, optional terms, approval, repeat and sparse zero correction",async()=>{
      await page.setViewportSize({width:1920,height:1080});
      await open(sample);
      await field("1행 현재 잔액").fill("777");
      assert.ok(await compare.isDisabled());
      await button("전체 목록 검산 오류 2건").click();
      await field("1행 현재 잔액").fill("900");
      await button("1행 상세").click();
      assert.equal(await field("1행 적용 금리 (%)").inputValue(),"3.25");
      await compare.click();await approved.waitFor();
      assert.match(await region.innerText(),/부채 상태 · 미확인 → 부채 기록 있음/);
      assert.equal((await list("balances")).length,0);
      await approved.check();await save.click();
      const success=page.getByText("부채 잔액과 평가 이력을 함께 저장했습니다.");
      await success.waitFor();await button("확인").click();
      assert.equal((await list("balances")).length,2);
      await open(sample);await compare.click();
      await page.getByRole("heading",{name:"변경 없음",exact:true}).waitFor();
      assert.equal(await save.count(),0);
      await cancel.click();
      const {name,category,institution}=sample.payload.items[0];
      await open({...sample,payload:{items:[{name,category,institution,amount:0}],checks:[{amount:1000,coverage:"partial"}]}});
      await page.getByText("참고 차이",{exact:true}).waitFor();
      await compare.click();await approved.waitFor();
      await page.getByText("변경 없음 및 기존 확인값 유지").click();
      assert.match(await region.innerText(),/3\.25%/);
      await approved.check();await save.click();await success.waitFor();
      const records=await list("balances");
      assert.equal(records.length,2);assert.equal((await list("valuations")).length,2);
      assert.equal(records.find(d=>d.fields.debtInfo).fields.amount.integerValue,"0");
      assert.equal((await list("transactions")).length,0);
    });
    assert.deepEqual(errors,[]);
  }finally{
    await browser?.close();assert.equal((await auth("delete",{idToken})).status,200);
  }
});
