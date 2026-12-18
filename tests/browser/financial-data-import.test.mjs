import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";

test("reviews external payroll locally, cancels, approves, replays and detects a concurrent edit",async t=>{
  const origin="http://127.0.0.1:13000";
  const email=randomUUID()+"@example.invalid",password=randomUUID();
  const signup=await fetch("http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key",{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,password,returnSecureToken:true})});
  assert.equal(signup.status,200);
  const {idToken,localId}=await signup.json();
  const list=async()=>{
    const res=await fetch("http://127.0.0.1:18080/v1/projects/demo-finanpt-test/databases/(default)/documents/users/"+localId+"/payslips",
      {headers:{Authorization:"Bearer "+idToken}});assert.equal(res.status,200);return (await res.json()).documents??[];
  };
  const browser=await chromium.launch({channel:process.platform==="win32"?"msedge":"chromium"});
  try{
    const ctx=await browser.newContext({viewport:{width:360,height:800}});
    const outbound=[];
    await ctx.route(/generativelanguage\.googleapis\.com|\/api\/agent(?:\?|$)/,async route=>{outbound.push("attempt");await route.abort();});
    const page=await ctx.newPage();
    const button=(p,name)=>p.getByRole("button",{name,exact:true});
    const open=async p=>{
      await button(p,"자료 가져오기").click();
      const d=p.getByRole("dialog",{name:"자료 가져오기"});
      await d.getByLabel("입력 방식").selectOption("external");return d;
    };
    await page.goto(origin+"/login");await page.getByLabel("이메일").fill(email);
    await page.getByLabel("비밀번호",{exact:true}).fill(password);await button(page,"로그인").click();
    let d=await open(page);
    await button(d,"외부 AI 자료 추출 지침 복사").click();
    const prompt=await d.getByLabel("외부 AI 추출 지침").inputValue();
    const doc=JSON.parse(prompt.split("가상 예시\n\n")[1]);
    doc.payload.lines[1].group="unclassified";
    const raw=JSON.stringify(doc);
    await d.getByLabel("외부 AI 출력 원본").fill("{");
    await button(d,"검토 초안 열기").click();
    await d.getByRole("alert").waitFor();assert.equal(await d.getByLabel("외부 AI 출력 원본").inputValue(),"{");
    const loadFile=async dlg=>{
      await dlg.getByLabel("Markdown 또는 JSON 파일").setInputFiles({name:"example.md",mimeType:"text/markdown",
        buffer:Buffer.from("# 급여\n\x60\x60\x60json\n"+raw+"\n\x60\x60\x60")});
      await button(dlg,"검토 초안 열기").click();
      await dlg.getByRole("heading",{name:"급여 항목",exact:true}).waitFor();
      assert.equal(await button(dlg,"기존 급여명세서와 비교").isEnabled(),false);
      await dlg.getByLabel("2번 항목 분류",{exact:true}).selectOption("earnings");
      await button(dlg,"기존 급여명세서와 비교").click();
    };
    await loadFile(d);await d.getByText("신규 등록",{exact:true}).waitFor();
    assert.ok(await d.evaluate(el=>el.scrollWidth<=el.clientWidth));
    assert.equal((await list()).length,0);
    await button(d,"가져오기 취소 및 닫기").click();assert.equal((await list()).length,0);
    d=await open(page);await loadFile(d);
    const approve=async dlg=>{
      await dlg.getByLabel("원본·경고·변경 내역을 확인했습니다").check();
      await button(dlg,"급여 변경 최종 승인 및 저장").click();
    };
    await approve(d);await d.getByRole("heading",{name:"급여명세서를 저장했습니다."}).waitFor();
    const docs=await list();assert.equal(docs.length,5);
    assert.ok(docs.some(v=>v.fields.label?.stringValue==="가상 수당"));
    assert.ok(docs.some(v=>v.fields.deposit?.nullValue!==undefined && v.fields.paidOn?.nullValue!==undefined));
    await button(d,"기존 급여명세서와 비교").click();await d.getByRole("heading",{name:"변경 없음",exact:true}).waitFor();
    const update=async(dlg,n)=>{
      const updated=structuredClone(doc);updated.payload.lines[1].group="earnings";
      updated.payload.lines[1].amount+=n;updated.payload.totals.net+=n;updated.payload.totals.earnings+=n;
      const back=button(dlg,"검토 및 수정으로 돌아가기");
      if(await back.count())await back.click();
      if(await dlg.getByText("가져온 원본 데이터 확인",{exact:true}).count()){
        await dlg.getByText("가져온 원본 데이터 확인",{exact:true}).click();
        await button(dlg,"원본 다시 입력").click();
      }
      await dlg.getByLabel("외부 AI 출력 원본").fill(JSON.stringify(updated));
      await button(dlg,"검토 초안 열기").click();await button(dlg,"기존 급여명세서와 비교").click();
      await dlg.getByLabel("수정할 급여명세서").selectOption({index:1});
      await dlg.getByText("기존 항목 수정",{exact:true}).waitFor();
    };
    await update(d,1);
    const checkApproval=d.getByLabel("원본·경고·변경 내역을 확인했습니다");
    await checkApproval.check();
    await button(d,"검토 및 수정으로 돌아가기").click();
    await d.getByLabel("2번 항목명",{exact:true}).fill("가상 수당 정정");
    assert.equal(await d.locator("[aria-current=step]").innerText().then(v=>v.includes("자료 검토 및 수정")),true);
    await button(d,"기존 급여명세서와 비교").click();
    await d.getByLabel("수정할 급여명세서").selectOption({index:1});
    await checkApproval.waitFor();assert.equal(await checkApproval.isChecked(),false);
    assert.equal(await button(d,"급여 변경 최종 승인 및 저장").isEnabled(),false);
    assert.deepEqual(await list(),docs);
    await update(d,1);
    for(const [width,height] of [[1920,1080],[3840,2160]]){
      await page.setViewportSize({width,height});
      const stage=d.getByRole("article",{name:"변경 내역 확인 및 승인"});
      assert.match(await d.locator("[aria-current=step]").innerText(),/변경 내역 확인 및 승인/);
      const changes=stage.getByRole("table");
      assert.equal(await changes.count(),1);
      assert.equal(await changes.getByRole("row").count(),2);
      assert.match(await changes.innerText(),/금액 변경/);assert.match(await changes.innerText(),/\+1원/);
      const region=await stage.boundingBox(),dialog=await d.boundingBox();
      assert.ok(region.width>dialog.width*.9);
      assert.equal(await d.getByLabel("급여 항목 편집").count(),0);
      await stage.getByText(/변경 없는 항목 ·/).click();
      assert.ok(await stage.getByRole("table").count()>1);
      await stage.getByText(/변경 없는 항목 ·/).click();
    }

    const other=await ctx.newPage();await other.setViewportSize({width:3840,height:2160});await other.goto(origin+"/dashboard");
    const d2=await open(other);await update(d2,2);await approve(d2);
    await d2.getByRole("heading",{name:"급여명세서를 저장했습니다."}).waitFor();
    await approve(d);await d.getByText(/기존 기록이 변경되었습니다/).waitFor();
    assert.ok((await list()).some(v=>v.fields.label?.stringValue==="가상 수당" && v.fields.amount.integerValue==="52"));
    const otherDate=structuredClone(doc);otherDate.payload.scheduledOn="2032-04-28";
    otherDate.payload.lines[1].group="earnings";
    await button(d,"검토 및 수정으로 돌아가기").click();
    await d.getByText("가져온 원본 데이터 확인",{exact:true}).click();await button(d,"원본 다시 입력").click();
    await d.getByLabel("외부 AI 출력 원본").fill(JSON.stringify(otherDate));
    await button(d,"검토 초안 열기").click();await button(d,"기존 급여명세서와 비교").click();
    await d.getByText(/같은 급여 대상 연월에 지급일이 다른/).waitFor();
    assert.equal(await button(d,"급여 변경 최종 승인 및 저장").count(),0);
    await button(d,"같은 달의 별도 지급 건으로 비교").click();
    await d.getByText("신규 등록",{exact:true}).waitFor();
    const final=await list();assert.equal(final.length,5);
    const header=final.find(doc=>doc.fields.recordType.stringValue==="slip").fields;
    assert.equal(header.statement.mapValue.fields.asOf.nullValue,null);
    assert.equal(header.statement.mapValue.fields.source.stringValue,"payroll_statement");
    await t.test("reviews twenty payroll rows at desktop, 4K and mobile widths with live checks",async()=>{
      await button(d,"가져오기 취소 및 닫기").click();
      await page.setViewportSize({width:1920,height:1080});
      d=await open(page);
      const sample=structuredClone(doc);
      sample.unknownItems=["실제 입금 미확인"];
      sample.payload.lines=Array.from({length:20},(_,i)=>({
        label:"가상 항목 "+(i+1),group:i===0?"earnings":"deductions",amount:i===0?2000000:1000,
      }));
      sample.payload.totals={earnings:2000000,deductions:19000,separate:0,net:1981000};
      await d.getByLabel("외부 AI 출력 원본").fill(JSON.stringify(sample));
      await button(d,"검토 초안 열기").click();
      const amount=d.getByLabel("1번 항목 금액 (원)",{exact:true});
      assert.equal(await amount.inputValue(),"2,000,000");
      assert.equal(await d.locator(".draft-notices li").filter({hasText:/실제 입금/}).count(),0);
      const compare=button(d,"기존 급여명세서와 비교");
      assert.equal(await compare.isEnabled(),true);
      for(const [width,height] of [[1920,1080],[3840,2160],[360,800]]){
        await page.setViewportSize({width,height});
        const layout=await d.evaluate(el=>{
          const sc=el.querySelector(".draft-scroll"),tr=el.querySelector("tbody tr");
          const action=el.querySelector(".draft-actions").getBoundingClientRect();
          const box=el.getBoundingClientRect();
          const sameLine=[...tr.querySelectorAll("input,select")].map(v=>v.getBoundingClientRect().top);
          sc.scrollTop=sc.scrollHeight;
          const after=el.querySelector(".draft-actions").getBoundingClientRect();
          sc.scrollTop=0;
          return {overflow:el.scrollWidth-el.clientWidth,scroll:sc.scrollHeight-sc.clientHeight,
            fixed:Math.abs(after.top-action.top)<1 && after.bottom<=box.bottom+1,
            aligned:Math.max(...sameLine)-Math.min(...sameLine)<3};
        });
        assert.equal(layout.overflow,0);
        assert.equal(layout.fixed,true);
        if(width>=1920)assert.equal(layout.aligned,true);
        if(width===3840)assert.equal(layout.scroll,0);
      }
      await amount.fill("2,100,000");await amount.press("Tab");
      assert.equal(await amount.inputValue(),"2,100,000");
      assert.match(await d.getByLabel("입력 항목 계산 합계").innerText(),/2,100,000/);
      assert.equal(await compare.isEnabled(),false);
      await amount.fill("");await amount.press("Tab");
      assert.match(await d.getByLabel("입력 항목 계산 합계").innerText(),/계산 보류/);
      await amount.fill("9007199254740993");await amount.press("Tab");
      assert.equal(await amount.inputValue(),"9,007,199,254,740,993");
      await amount.fill("2000000");await amount.press("Tab");
      assert.equal(await compare.isEnabled(),true);
      assert.equal(await d.getByLabel("가져온 원본",{exact:true}).isVisible(),false);
      await button(d,"가져오기 취소 및 닫기").click();
      assert.equal((await list()).length,final.length);
    });
    assert.deepEqual(outbound,[]);
  }finally{await browser.close();}
});
